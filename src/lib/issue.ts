import 'server-only';
import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import { withTenant, type TenantContext } from '@/lib/db';
import { objectStore, certificateStorageIsDurable } from '@/lib/storage';
import { renderCertificate, certificateReference } from '@/lib/certificate';
import { readEmbeddableImage } from '@/lib/logo-store';

/**
 * Issuing a certificate.
 *
 * This is the step that was missing: approving an examination wrote a review
 * row and stopped. The state view said `issued`, but `documents` had no
 * certificate and the asset's status and next-due date were untouched — so the
 * register still showed FLT-002 as `due_soon` while the approving examination
 * said it was good until June. A register that disagrees with its own
 * certificates is worse than no register.
 *
 * Four things must happen, and they must happen together or not at all:
 *
 *   1. inspection_reviews   — the decision (append-only)
 *   2. documents            — the certificate bytes, sha256 recorded (Ch.14 rule 1)
 *   3. assets               — status, last_examined_at, next_due_at
 *   4. audit_events         — what was issued, by whom
 *
 * The ordering is deliberate. Bytes go to the object store FIRST, outside the
 * transaction, because a transaction cannot roll back an S3 put. If the
 * database then fails, we are left with an orphan object and no row — which is
 * recoverable and inert; the reverse (a row pointing at bytes that do not
 * exist) is a broken certificate link handed to a client. Same ordering as the
 * photo path, for the same reason.
 */

export type IssueOutcome =
  | { ok: true; documentId: string; reference: string; bytes: number; status: string }
  | { ok: false; reason: string };

/**
 * Server-side note when something fails in a way the page can only summarise.
 *
 * console.error in production lands in the Vercel function log, which is the
 * only place an operator can see why. The page gets a code, never the message:
 * an S3 error names the bucket, the key and the endpoint.
 */
function debugIssue(what: string, fields: Record<string, unknown>): void {
  console.error(
    `[issue] ${what} ` +
      Object.entries(fields)
        .map(([k, v]) => `${k}=${String(v)}`)
        .join(' ')
  );
}

/** Derive the register status from a pass and a due date. */
export function statusFor(nextDueAt: Date, now = new Date()): string {
  const due = new Date(Date.UTC(
    nextDueAt.getUTCFullYear(),
    nextDueAt.getUTCMonth(),
    nextDueAt.getUTCDate()
  ));
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const days = Math.round((due.getTime() - today.getTime()) / 86_400_000);
  if (days < 0) return 'overdue';
  if (days <= 30) return 'due_soon';
  return 'in_test';
}

type InspectionRow = {
  id: string;
  organisation_id: string;
  customer_id: string;
  asset_id: string;
  examination_type: string;
  /**
   * node-postgres returns `timestamptz` as a Date object, not a string — the
   * type below was wrong, and that wrongness was a live bug: `new Date(info.
   * next_due_at + 'T00:00:00Z')` stringified a Date to "Tue Jun 15 2027
   * 00:00:00 GMT+0000..." and appended a timezone, which is `Invalid Date`,
   * and every certificate render threw RangeError: Invalid time value.
   *
   * Both are Date. `next_due_at` is a `date` column, which node-postgres also
   * parses to a Date (midnight UTC).
   */
  examined_at: Date;
  next_due_at: Date;
  result: 'pass' | 'pass_defects' | 'fail';
  form_data: Record<string, unknown> | null;
  examiner_id: string;
  asset_tag: string;
  asset_description: string;
  serial_number: string | null;
  swl_kg: number | null;
  site_name: string | null;
  customer_name: string;
  customer_trading_name: string | null;
  organisation_name: string;
  examiner_name: string;
  certificate_state: string;
  existing_document_id: string | null;
  /* --- added for the Sitecert layout, migration 020 ------------------------ */
  asset_manufacturer: string | null;
  asset_year_of_manufacture: number | null;
  asset_details: string | null;
  /* the three plant attributes (migration 023) */
  model: string | null;
  mast_configuration: string | null;
  reach_mm: number | null;
  customer_address: string | null;
  site_address: string | null;
  organisation_address: string | null;
  examiner_qualification: string | null;
  report_number: string | null;
  interval_months: number | null;
  report_answers: Record<string, unknown> | null;
  tests_carried_out: string | null;
  /* The examination this one followed, for "Date of Previous Thorough
     Examination". Read with a lateral join in the same SELECT rather than a
     round trip: the box is on the form and a gap in it looks like an omission. */
  previous_examined_at: Date | null;
  /* --- the premises the examiner recorded (migration 021) ----------------- */
  premises_name: string | null;
  premises_address: string | null;
  /* --- the two certificate logos and the approving signature ------------- */
  certificate_logo_key: string | null;
  certificate_logo_mime: string | null;
  leea_logo_key: string | null;
  leea_logo_mime: string | null;
  /* The signature of the person APPROVING this certificate, which is the
     administrator pressing Approve — not the examiner who carried out the
     examination. The form has two name boxes and they are different people:
     "Name & Qualifications of person making this report" is the examiner,
     "Name of person authenticating this report" is the approver. */
  approver_signature_key: string | null;
  approver_signature_mime: string | null;
  /* --- report type and the ticks recorded during the examination (022) ---- */
  /* Which layout this examination prints. Read off the examination type the
     inspection quoted, so an office that renames a type does not orphan the
     report it printed: matched on code OR label because
     inspections.examination_type holds whichever the capture screen sent. */
  report_type: string | null;
  report_checks: Record<string, { tick?: string; comment?: string }> | null;
  report_fields: Record<string, string | null | undefined> | null;
};

export async function issueCertificate(
  ctx: TenantContext,
  inspectionId: string,
  approvedByName: string
): Promise<IssueOutcome> {
  // ------------------------------------------------- refuse to issue blind ---
  //
  // A certificate is a statutory record whose bytes are the point. If the
  // object store is the local driver on an ephemeral filesystem, those bytes
  // are written to /tmp and are gone at the next deploy — leaving a `documents`
  // row that points at nothing and a client holding a certificate the portal
  // cannot produce.
  //
  // Issuing is irreversible (Ch.10: "treat it as a statutory act"), so this
  // refuses BEFORE anything is written: no review row, no document row, no
  // asset status change. The examination simply stays in the approval queue
  // until storage is configured, which is a state it can be recovered from.
  if (!certificateStorageIsDurable()) {
    return { ok: false, reason: 'storage_not_persistent' };
  }

  // ---------------------------------------------------------------- read ---
  const info = await withTenant(ctx, async (c) => {
    const { rows } = await c.query<InspectionRow>(
      `SELECT i.id, i.organisation_id, i.customer_id, i.asset_id,
              i.examination_type, i.examined_at, i.next_due_at, i.result,
              i.form_data, i.examiner_id,
              i.report_number, i.interval_months, i.report_answers,
              i.tests_carried_out,
              i.report_checks, i.report_fields,
              /* Which report layout this examination prints. inspections.
                 examination_type is free text holding whichever the capture
                 screen sent — the code or the label — so both are matched. A
                 scalar subquery, not a join: labels are not unique per
                 organisation, and a join on one would silently duplicate this
                 row and issue the certificate twice. */
              (SELECT t.report_type FROM examination_types t
                WHERE t.organisation_id = i.organisation_id
                  AND (t.code = i.examination_type
                       OR t.label = i.examination_type)
                ORDER BY (t.code = i.examination_type) DESC
                LIMIT 1) AS report_type,
              a.asset_tag, a.description AS asset_description,
              a.serial_number, a.swl_kg,
              a.manufacturer AS asset_manufacturer,
              a.year_of_manufacture AS asset_year_of_manufacture,
              a.details AS asset_details,
              a.model, a.mast_configuration, a.reach_mm,
              s.name AS site_name, s.address AS site_address,
              cu.name AS customer_name, cu.trading_name AS customer_trading_name,
              cu.address AS customer_address,
              o.name AS organisation_name,
              o.certificate_footer_json ->> 'address' AS organisation_address,
              o.certificate_logo_key, o.certificate_logo_mime,
              o.leea_logo_key, o.leea_logo_mime,
              sig.signature_key  AS approver_signature_key,
              sig.signature_mime AS approver_signature_mime,
              i.premises_name, i.premises_address,
              u.name AS examiner_name, u.qualification AS examiner_qualification,
              cs.certificate_state,
              prev.examined_at AS previous_examined_at,
              (SELECT d.id FROM documents d
                WHERE d.owner_inspection_id = i.id
                  AND d.document_type = 'certificate'
                  AND d.deleted_at IS NULL
                LIMIT 1) AS existing_document_id
         FROM inspections i
         JOIN assets a      ON a.id = i.asset_id
         JOIN customers cu  ON cu.id = i.customer_id
         JOIN organisations o ON o.id = i.organisation_id
         JOIN users u       ON u.id = i.examiner_id
         LEFT JOIN sites s  ON s.id = a.site_id
         JOIN inspection_certificate_state cs ON cs.inspection_id = i.id
         /* The approver's signature, keyed on the acting user rather than on
            the examiner — see the note on approver_signature_key. */
         LEFT JOIN users sig ON sig.id = $2
         /* The previous examination of this asset: the one dated before this
            one, if any. LATERAL so it is one pass, and no composite index —
            the comparison is on dates already stored on the same asset. */
         LEFT JOIN LATERAL (
           SELECT p.examined_at
             FROM inspections p
            WHERE p.asset_id = i.asset_id
              AND p.id <> i.id
              AND p.examined_at < i.examined_at
            ORDER BY p.examined_at DESC
            LIMIT 1
         ) prev ON true
        WHERE i.id = $1`,
      [inspectionId, ctx.userId]
    );
    return rows[0] ?? null;
  });

  if (!info) return { ok: false, reason: 'inspection_not_found' };

  // Already has a certificate: issuing again would create a second statutory
  // document for one examination. Idempotent, not an error to shout about.
  if (info.existing_document_id) {
    return {
      ok: false,
      reason: `already_issued:${info.existing_document_id}`,
    };
  }

  const nextDue = info.next_due_at instanceof Date
    ? info.next_due_at
    : new Date(`${info.next_due_at}T00:00:00Z`);
  const examinedAt = info.examined_at instanceof Date
    ? info.examined_at
    : new Date(info.examined_at);

  if (Number.isNaN(nextDue.getTime()) || Number.isNaN(examinedAt.getTime())) {
    // Rather than render a certificate with no next-due date — which is a
    // statutory record with a hole in it — refuse.
    return { ok: false, reason: 'invalid_dates' };
  }

  // ------------------------------------------------------ render + store ---
  //
  // The three images are read BEFORE the render, and each one is allowed to be
  // absent. readEmbeddableImage() swallows every failure — a missing object, a
  // store that is not configured, a key whose bytes no longer sniff as an
  // image — and returns null, which makes the renderer draw the mark it drew
  // before logos existed. A statutory report must not fail to issue because an
  // image is missing; that is the whole reason the fallbacks are there.
  const [certificateLogo, leeaLogo, signatureImage] = await Promise.all([
    readEmbeddableImage(info.certificate_logo_key, info.certificate_logo_mime),
    readEmbeddableImage(info.leea_logo_key, info.leea_logo_mime),
    readEmbeddableImage(info.approver_signature_key, info.approver_signature_mime),
  ]);

  const reference = certificateReference(info.id);
  const issuedAt = new Date();

  const rendered = await renderCertificate({
    organisationName: info.organisation_name,
    organisationAddress: info.organisation_address,
    customerName: info.customer_trading_name || info.customer_name,
    customerAddress: info.customer_address,
    assetTag: info.asset_tag,
    assetDescription: info.asset_description,
    manufacturer: info.asset_manufacturer,
    yearOfManufacture: info.asset_year_of_manufacture,
    model: info.model,
    mastConfiguration: info.mast_configuration,
    reachMm: info.reach_mm,
    serialNumber: info.serial_number,
    swlKg: info.swl_kg,
    details: info.asset_details,
    location: info.site_name,
    siteName: info.site_name,
    siteAddress: info.site_address,
    /* "Address of premises at which the examination was made" — what the
       examiner recorded on the day, snapshotted onto the inspection. When it
       is absent (every examination captured before migration 021) the renderer
       falls back to the asset's site address, which is what it printed
       before. */
    premisesName: info.premises_name,
    premisesAddress: info.premises_address,
    certificateLogo,
    leeaLogo,
    signatureImage,
    examinationType: info.examination_type,
    examinedAt,
    nextDueAt: nextDue,
    previousExaminedAt:
      info.previous_examined_at instanceof Date
        ? info.previous_examined_at
        : info.previous_examined_at
          ? new Date(info.previous_examined_at)
          : null,
    reportNumber: info.report_number,
    intervalMonths: info.interval_months,
    /* Which of the five layouts to print, and the answers recorded against
       its checklist. Both null on every examination captured before migration
       022 — reportType() then falls back to the statutory LOLER form, which is
       what those examinations were held against anyway. */
    reportTypeId: info.report_type,
    reportFields: info.report_fields,
    reportChecks: info.report_checks,
    reportAnswers: (info.report_answers ?? null) as
      | import('@/lib/certificate').ReportAnswers
      | null,
    result: info.result,
    defects:
      typeof info.form_data?.defects === 'string'
        ? (info.form_data.defects as string)
        : null,
    defectCouldBecomeDanger:
      typeof info.form_data?.defectCouldBecomeDanger === 'string'
        ? (info.form_data.defectCouldBecomeDanger as string)
        : null,
    repairRequired:
      typeof info.form_data?.repairRequired === 'string'
        ? (info.form_data.repairRequired as string)
        : null,
    testsCarriedOut: info.tests_carried_out,
    examinerName: info.examiner_name,
    examinerRef: info.examiner_qualification,
    certificateRef: reference,
    issuedAt,
    approvedByName,
  });

  // Ch.14 rule 5: namespaced keys. Ch.14 rule 6: version, never overwrite —
  // the inspection id is in the key, so a differing byte array here would be a
  // different object rather than a silent replacement of an issued record.
  const storageKey = `${info.organisation_id}/${info.customer_id}/certificate-${info.id}.pdf`;
  const store = objectStore();

  // Bytes first, row second (Ch.14 rule 7). If the put fails there is nothing
  // to roll back — but it must not escape as an unhandled throw, because that
  // shows the examiner a bare "This page couldn't load" with no idea whether
  // anything was recorded. Nothing was: say so, and leave the examination in
  // the queue where it can be recovered.
  try {
    await store.finalise(storageKey, rendered.bytes);
  } catch (err) {
    // Classify only. The raw S3 message can name the bucket, the key and the
    // account endpoint; it belongs in the server log, not on a page.
    const e = err as { name?: string; Code?: string; $metadata?: { httpStatusCode?: number } };
    const code = e?.Code ?? e?.name ?? 'unknown';
    const status = e?.$metadata?.httpStatusCode;
    debugIssue('storage_put_failed', { code, status });
    return {
      ok: false,
      reason: `storage_unavailable:${code}${status ? `:${status}` : ''}`,
    };
  }

  // ------------------------------------------------------------ the rows ---
  try {
    const outcome = await withTenant(ctx, async (c: PoolClient) => {
      // Claim the issue atomically. If two administrators press Approve at the
      // same moment, one wins; the loser sees no row and stops before it can
      // write a second review or a second certificate.
      const review = await c.query<{ id: string }>(
        `INSERT INTO inspection_reviews (organisation_id, inspection_id, reviewer_id, decision)
         SELECT $1, $2, $3, 'approved'
          WHERE NOT EXISTS (
            SELECT 1 FROM documents
             WHERE owner_inspection_id = $2
               AND document_type = 'certificate'
               AND deleted_at IS NULL)
         RETURNING id`,
        [ctx.organisationId, inspectionId, ctx.userId]
      );
      if (review.rowCount === 0) {
        return { ok: false as const, reason: 'lost_the_race' };
      }

      const doc = await c.query<{ id: string }>(
        `INSERT INTO documents (
           organisation_id, customer_id, document_type,
           owner_inspection_id, storage_key, filename, mime_type,
           bytes, sha256, visibility, uploaded_by)
         VALUES ($1, $2, 'certificate', $3, $4, $5, 'application/pdf', $6, $7,
                 'customer', $8)
         RETURNING id`,
        [
          info.organisation_id,
          info.customer_id,
          inspectionId,
          storageKey,
          rendered.filename,
          rendered.bytes.length,
          rendered.sha256,
          ctx.userId,
        ]
      );

      // A failed examination must not extend the asset's life. Only a pass
      // (with or without defects) moves the register forward.
      let newStatus: string;
      if (info.result === 'fail') {
        newStatus = 'out_of_service';
        await c.query(
          `UPDATE assets
              SET status = 'out_of_service',
                  out_of_service_at = coalesce(out_of_service_at, now()),
                  last_examined_at = $2,
                  updated_at = now()
            WHERE id = $1`,
          [info.asset_id, examinedAt]
        );
      } else {
        newStatus = statusFor(nextDue, issuedAt);
        await c.query(
          `UPDATE assets
              SET status = $2,
                  last_examined_at = $3,
                  next_due_at = $4,
                  out_of_service_at = NULL,
                  updated_at = now()
            WHERE id = $1`,
          [info.asset_id, newStatus, examinedAt, info.next_due_at]
        );
      }

      await c.query(
        `INSERT INTO audit_events (organisation_id, actor_user_id, action,
                                   entity_type, entity_id, detail)
         VALUES ($1, $2, 'certificate.issued', 'document', $3, $4)`,
        [
          info.organisation_id,
          ctx.userId,
          doc.rows[0].id,
          `${reference} for ${info.asset_tag} · sha256 ${rendered.sha256.slice(0, 16)}… · status ${newStatus}`,
        ]
      );

      return { ok: true as const, documentId: doc.rows[0].id, status: newStatus };
    });

    if (!outcome.ok) {
      // The claim failed, so nothing references these bytes. Clean up rather
      // than leaving an orphan.
      await store.discard(storageKey).catch(() => {});
      return { ok: false, reason: outcome.reason };
    }

    return {
      ok: true,
      documentId: outcome.documentId,
      reference,
      bytes: rendered.bytes.length,
      status: outcome.status,
    };
  } catch (err) {
    // DB write failed after the object landed. Deleting it keeps the bucket
    // tidy; if the delete also fails the object is inert and unreferenced.
    await store.discard(storageKey).catch(() => {});
    throw err;
  }
}

/** SHA-256 of the certificate currently on file, for the verify line. */
export function shortHash(sha256: string): string {
  return sha256.slice(0, 16);
}

export function hashBytes(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}
