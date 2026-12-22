'use server';

import { requireStaff } from '@/lib/auth';
import { withTenant } from '@/lib/db';
import { tenantOf } from '@/lib/auth';
import { nextReportNumber } from '@/lib/report-number';
import { z } from 'zod';
import { revalidatePath } from 'next/cache';

/**
 * The server half of offline sync.
 *
 * Spec Ch.16: "Sync starts automatically when connectivity returns, is
 * resumable, and is idempotent — a retried upload must never create a
 * duplicate examination."
 *
 * Idempotency is not implemented in this file. It is a unique index:
 *
 *     inspections_client_uuid_idx ON inspections (organisation_id, client_uuid)
 *
 * so a retry that arrives twice resolves to one row, whatever the application
 * does. That matters: the client cannot know whether its last POST landed
 * before the connection dropped, so the server must be safe to call twice.
 */

const InspectionPayload = z.object({
  clientUuid: z.string().uuid(),
  assetId: z.string().uuid(),
  examinationType: z.string().min(1).max(80),
  /** calendar months this examination's interval is, as captured (null = none) */
  intervalMonths: z.number().int().min(1).max(120).nullable().optional(),
  result: z.enum(['pass', 'pass_defects', 'fail']),
  examinedAt: z.string().min(10),
  nextDueAt: z.string().min(10),
  capturedAt: z.string().nullable().optional(),
  formData: z.record(z.unknown()).default({}),
  /**
   * "Address of premises at which the examination was made" — what the examiner
   * recorded, snapshotted onto the inspection (migration 021). Optional: an
   * examination captured before that page existed sends neither, and the
   * certificate falls back to the asset's site address.
   */
  premisesName: z.string().max(120).nullable().optional(),
  premisesAddress: z.string().max(400).nullable().optional(),
  /** "Is this the first examination after installation or assembly at a new
   *  site or location?" and the follow-up, plus the four answers the report
   *  prints about the interval and the scheme. Written to report_answers. */
  reportAnswers: z.record(z.unknown()).nullable().optional(),
  /** "Particulars of any tests carried out as part of the examination." */
  testsCarriedOut: z.string().max(400).nullable().optional(),
  /**
   * Ticks and comments against the machine-specific report's checklist,
   * keyed by the form's item reference (migration 022). Written to
   * inspections.report_checks. Absent for LOLER (no checklist).
   */
  reportChecks: z
    .record(
      z.object({
        tick: z.string().max(20).optional(),
        comment: z.string().max(2000).optional(),
      })
    )
    .nullable()
    .optional(),
  /** The report's own free-text blocks (additional_information, forks
   *  dimension/wear, other_tests). Written to inspections.report_fields. */
  reportFields: z.record(z.string().nullable()).nullable().optional(),
  /** what the device last saw, for conflict detection (Ch.16) */
  serverVersion: z.string().nullable().optional(),
});

export type SyncResult =
  | {
      ok: true;
      /** true when this call created the row, false when it was already there */
      created: boolean;
      inspectionId: string;
      /**
       * The number the portal issued for this report, e.g. LET010023/1. Always
       * the number the row carries — on a retry it is the one assigned the
       * first time, not a newly computed one.
       */
      reportNumber: string | null;
      certificateState: string;
    }
  | { ok: false; code: 'conflict' | 'error'; message: string };

export async function syncInspection(raw: unknown): Promise<SyncResult> {
  const user = await requireStaff();
  const parsed = InspectionPayload.safeParse(raw);

  if (!parsed.success) {
    return { ok: false, code: 'error', message: 'Malformed examination payload.' };
  }
  const p = parsed.data;

  try {
    return await withTenant(tenantOf(user), async (c) => {
      // customer_id comes from the asset, not from the client. A device that
      // has been offline for hours must not be able to name its own customer.
      const asset = await c.query<{ customer_id: string; updated_at: string }>(
        `SELECT customer_id, updated_at FROM assets WHERE id = $1 AND deleted_at IS NULL`,
        [p.assetId]
      );
      if (asset.rows.length === 0) {
        return { ok: false as const, code: 'error' as const, message: 'Asset not found.' };
      }

      // Conflict detection, per Ch.16: "Detect by version plus updated_at, then
      // present both versions to the examiner." If the asset moved on since the
      // device last saw it, we do not silently overwrite — we hand the decision
      // back to the examiner.
      const serverVersionIso = new Date(asset.rows[0].updated_at).toISOString();
      if (p.serverVersion && p.serverVersion !== serverVersionIso) {
        return {
          ok: false as const,
          code: 'conflict' as const,
          message: `This asset changed on the server while you were offline (${serverVersionIso}). Review and resubmit.`,
        };
      }

      // THE REPORT NUMBER, ISSUED HERE OR NOT AT ALL.
      //
      // Larkin, 22 Dec 2026: "Q4 portal generated." The number printed in the
      // top-right box of the report form is the portal's, not something the
      // examiner types — so it is stamped by this INSERT.
      //
      // It has to be this INSERT: inspections is append-only
      // (forbid_mutation() on UPDATE), so a number assigned at approval time
      // would need an UPDATE the database refuses. The counter is read from the
      // rows themselves and the read is serialised by an advisory lock on this
      // transaction, so two devices syncing at once cannot be handed the same
      // number. See lib/report-number.ts.
      const reportNumber = await nextReportNumber(c, user.organisationId);

      // ON CONFLICT DO NOTHING + a follow-up SELECT gives us "created" vs
      // "already there" in one round trip, without a race.
      const inserted = await c.query<{ id: string; report_number: string | null }>(
        `INSERT INTO inspections
            (organisation_id, customer_id, asset_id, examiner_id, examination_type,
             examined_at, next_due_at, result, form_data, client_uuid, origin, captured_at,
             interval_months, report_number,
             premises_name, premises_address, report_answers, tests_carried_out,
             report_checks, report_fields)
         VALUES ($1, $2, $3, $4, $5, $6::timestamptz, $7::date, $8, $9::jsonb, $10,
                 'offline_queue', $11::timestamptz, $12, $13,
                 $14, $15, $16::jsonb, $17, $18::jsonb, $19::jsonb)
         ON CONFLICT (organisation_id, client_uuid) WHERE client_uuid IS NOT NULL
         DO NOTHING
         RETURNING id, report_number`,
        [
          user.organisationId,
          asset.rows[0].customer_id,
          p.assetId,
          user.userId,
          p.examinationType,
          p.examinedAt,
          p.nextDueAt,
          p.result,
          JSON.stringify(p.formData ?? {}),
          p.clientUuid,
          p.capturedAt ?? null,
          p.intervalMonths ?? null,
          reportNumber,
          p.premisesName?.trim() || null,
          p.premisesAddress?.trim() || null,
          p.reportAnswers ? JSON.stringify(p.reportAnswers) : null,
          p.testsCarriedOut?.trim() || null,
          p.reportChecks ? JSON.stringify(p.reportChecks) : null,
          p.reportFields ? JSON.stringify(p.reportFields) : null,
        ]
      );

      const created = inserted.rows.length > 0;

      // A retry of an upload the server already has: the number it was given
      // the first time is the number it keeps. The number computed above is
      // not consumed — it was never written anywhere — so the next genuine
      // insert reads the same maximum and is handed the same value.
      const idRow = created
        ? inserted
        : await c.query<{ id: string; report_number: string | null }>(
            `SELECT id, report_number FROM inspections
              WHERE organisation_id = $1 AND client_uuid = $2`,
            [user.organisationId, p.clientUuid]
          );

      const inspectionId = (created ? inserted : idRow).rows[0].id;
      const assignedNumber = (created ? inserted : idRow).rows[0].report_number;

      // THE PREMISES ADDRESS LIST
      //
      // Larkin, 22 Dec 2026: "this would then allow typing of new address on a
      // new table with drop down of other addresses already typed for quick
      // selection. This list will expand forever but will not be massive."
      //
      // So the address the examiner typed is remembered for next time. Two
      // statements rather than one, because the point is different in each:
      //   * DO NOTHING on conflict, because the unique index on
      //     (organisation_id, md5(lower(btrim(address)))) means the same address
      //     typed twice is ONE row — including a retry of this very sync, which
      //     is why it is safe to run on a duplicate delivery.
      //   * last_used_at is bumped afterwards, so the dropdown can put the
      //     addresses actually in use at the top instead of the oldest.
      //
      // Only for a created row: a duplicate delivery has already done this, and
      // bumping the timestamp twice on a retry would make "recently used" a
      // record of retries rather than of examinations.
      if (created && p.premisesAddress?.trim()) {
        await c.query(
          `INSERT INTO premises_addresses
             (organisation_id, customer_id, name, address, created_by, last_used_at)
           VALUES ($1, $2, $3, $4, $5, now())
           ON CONFLICT DO NOTHING`,
          [
            user.organisationId,
            asset.rows[0].customer_id,
            p.premisesName?.trim() || null,
            p.premisesAddress.trim(),
            user.userId,
          ]
        );
        await c.query(
          `UPDATE premises_addresses
              SET last_used_at = now()
            WHERE organisation_id = $1
              AND md5(lower(btrim(address))) = md5(lower(btrim($2)))`,
          [user.organisationId, p.premisesAddress.trim()]
        );
      }

      // One audit row per sync, so "did this device send it" is answerable
      // without asking the examiner (Ch.16 Observability). The report number is
      // in the detail line: it is the handle the client will quote back.
      await c.query(
        `INSERT INTO sync_events (organisation_id, user_id, client_uuid, kind, outcome, detail)
         VALUES ($1, $2, $3, 'inspection', $4, $5)`,
        [
          user.organisationId,
          user.userId,
          p.clientUuid,
          created ? 'ok' : 'duplicate',
          created
            ? `created ${assignedNumber ?? '(no number)'}`
            : 'already present, no duplicate written',
        ]
      );

      // The certificate is not issued by this call. It arrives in the approval
      // queue, and the derived view says awaiting_approval until an
      // administrator decides. That is the "queued, then uploaded for approval"
      // rule, enforced by the schema rather than by this function.
      const state = await c.query<{ certificate_state: string }>(
        `SELECT certificate_state FROM inspection_certificate_state WHERE inspection_id = $1`,
        [inspectionId]
      );

      revalidatePath('/app/inspections');

      return {
        ok: true as const,
        created,
        inspectionId,
        reportNumber: assignedNumber,
        certificateState: state.rows[0]?.certificate_state ?? 'awaiting_approval',
      };
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : 'unknown error';
    return { ok: false, code: 'error', message };
  }
}

/**
 * THE WORK QUEUE, AS THE EXAMINE SCREEN SEES IT.
 *
 * Asked for by Larkin, 18 Dec 2026: "when in a queue and an examiner starts
 * testing as they proceed I want it to automatically start the next test."
 *
 * That sentence has a shape. An examiner with a morning's work in front of them
 * does not want to walk back to a list between assets: they want to finish one,
 * press save, and have the next one already open. So the capture form asks for
 * the queue, gets an ORDERED list of assets, and moves through it.
 *
 * THE ORDER IS THE WORK QUEUE'S ORDER — customer name, then asset tag — because
 * that is the order the work queue page shows. A form that walked the queue in
 * a different order from the page would send the examiner to a different asset
 * than the one they had just read on the list.
 *
 * A QUEUED ASSET THAT IS ENQUEUED TWICE IS ONE ROW: UNIQUE (organisation_id,
 * asset_id) in migration 018, so the list is a set by construction.
 *
 * WHAT IT IS NOT: it does not assign anything, and it does not mark anything
 * done. `assigned_to` is left alone — there is no scheduling feature (see
 * work-queue/page.tsx). What "done" means is on the client: a queued asset that
 * has an unsynced draft against it, or one that has been examined today, is
 * skipped. The server has no opinion on progress and the queue entry survives
 * the examination on purpose: taking an asset off the list is a separate
 * decision, made by a person, on the work queue page.
 */
export type QueuedAsset = {
  /** exam_queue.id — the queue entry, not the asset */
  queueId: string;
  assetId: string;
  assetTag: string;
  description: string;
  customerId: string;
  customerName: string;
  status: string;
  nextDueAt: string | null;
  note: string | null;
  /** already examined today — the examiner has finished with it this session */
  examinedToday: boolean;
};

export async function fetchWorkQueue(): Promise<QueuedAsset[]> {
  const user = await requireStaff();

  return withTenant(tenantOf(user), async (c) => {
    const { rows } = await c.query<{
      queue_id: string;
      asset_id: string;
      asset_tag: string;
      description: string;
      customer_id: string;
      customer_name: string;
      status: string;
      next_due_at: string | null;
      note: string | null;
      examined_today: boolean;
    }>(
      // examinedToday is read from `inspections`, not `assets.last_examined_at`,
      // because the latter is only written when an administrator APPROVES the
      // certificate (lib/issue.ts). An examiner who has just finished an asset
      // has queued it for approval and the asset row has not moved yet — the
      // date would still be last year's, and the form would hand them the same
      // asset back. The inspection exists the moment the device syncs, which is
      // seconds after Save, so that is the honest question to ask.
      //
      // Dated by examined_at in the server's own timezone rather than a
      // client-supplied date: the device's clock is not the authority on what
      // day it is, and this only decides which asset comes next, so it fails
      // safe either way.
      `SELECT q.id            AS queue_id,
              a.id            AS asset_id,
              a.asset_tag,
              a.description,
              q.customer_id,
              q.customer_name,
              a.status,
              to_char(a.next_due_at, 'YYYY-MM-DD') AS next_due_at,
              q.note,
              EXISTS (
                SELECT 1 FROM inspections i
                 WHERE i.asset_id = a.id
                   AND i.examined_at >= date_trunc('day', now())
              ) AS examined_today
         FROM exam_queue_board q
         JOIN assets a ON a.id = q.asset_id
        WHERE a.deleted_at IS NULL
        ORDER BY q.customer_name COLLATE "C", a.asset_tag COLLATE "C"`
    );
    return rows.map((r) => ({
      queueId: r.queue_id,
      assetId: r.asset_id,
      assetTag: r.asset_tag,
      description: r.description,
      customerId: r.customer_id,
      customerName: r.customer_name,
      status: r.status,
      nextDueAt: r.next_due_at,
      note: r.note,
      examinedToday: r.examined_today,
    }));
  });
}

/**
 * The register, so the examination form opens with no network at all.
 * Spec Ch.7: "The examiner experience — Offline, one-handed, gloved, in a
 * basement" and Ch.16: "a reference cache of the day's assets".
 */
export async function fetchAssetCache(): Promise<
  {
    id: string;
    assetTag: string;
    description: string;
    customerName: string;
    status: string;
    nextDueAt: string | null;
    lastExaminedAt: string | null;
    /**
     * The default for "Address of premises at which the examination was made":
     * the asset's own location with the customer's address (Larkin, 22 Dec 2026).
     * Cached beside the asset because the picker has to open already filled in,
     * with no network.
     */
    customerId: string | null;
    customerAddress: string | null;
    siteName: string | null;
    siteAddress: string | null;
    /**
     * The examination type this machine was last examined under, so the
     * capture screen can open already on it (Larkin, 22 Dec 2026: "default to
     * previous examination type for asset").
     *
     * Stored as the code when the last inspection's free-text type matches a
     * live type's code, otherwise the raw text that was recorded — the capture
     * screen compares against codes first and falls back to labels, so either
     * way the right option is selected. Null for a machine never examined.
     *
     * Read with a scalar subquery: one asset has many inspections, and a join
     * would fan the row out.
     */
    lastExaminationType: string | null;
  }[]
> {
  const user = await requireStaff();

  return withTenant(tenantOf(user), async (c) => {
    const { rows } = await c.query<{
      id: string;
      asset_tag: string;
      description: string;
      customer_name: string;
      status: string;
      next_due_at: string | null;
      last_examined_at: string | null;
      customer_id: string;
      customer_address: string | null;
      site_name: string | null;
      site_address: string | null;
      last_examination_type: string | null;
    }>(
      `SELECT a.id, a.asset_tag, a.description, cu.name AS customer_name, a.status,
              to_char(a.next_due_at,'YYYY-MM-DD') AS next_due_at,
              to_char(a.last_examined_at,'YYYY-MM-DD') AS last_examined_at,
              a.customer_id, cu.address AS customer_address,
              s.name AS site_name, s.address AS site_address,
              /* The type of the most recent examination of this machine, so
                 the capture screen opens on it. Ordered by examined_at, then
                 created_at to break a tie on two examinations recorded in the
                 same instant. */
              (SELECT i.examination_type
                 FROM inspections i
                WHERE i.asset_id = a.id
                ORDER BY i.examined_at DESC, i.created_at DESC
                LIMIT 1) AS last_examination_type
         FROM assets a
         JOIN customers cu ON cu.id = a.customer_id
         LEFT JOIN sites s ON s.id = a.site_id
        WHERE a.deleted_at IS NULL
        ORDER BY a.next_due_at NULLS LAST
        LIMIT 500`
    );
    return rows.map((r) => ({
      id: r.id,
      assetTag: r.asset_tag,
      description: r.description,
      customerName: r.customer_name,
      status: r.status,
      nextDueAt: r.next_due_at,
      lastExaminedAt: r.last_examined_at,
      customerId: r.customer_id,
      customerAddress: r.customer_address,
      siteName: r.site_name,
      siteAddress: r.site_address,
      lastExaminationType: r.last_examination_type,
    }));
  });
}

/**
 * THE EXAMINATION TYPES, AS THE CAPTURE SCREEN SEES THEM.
 *
 * Asked for by Larkin, 21 Dec 2026: "need ability change test types i.e. add
 * remove change. New screen for this area."
 *
 * WHY THIS IS FETCHED WITH THE ASSET CACHE AND NOT READ ON THE SERVER
 *
 *   The capture form is a client component whose whole point is that it does not
 *   need the network once loaded (Ch.7, Ch.16). The type list decides the next
 *   due date and the four answers printed on the report, so it has to be in
 *   IndexedDB alongside the register — a form that can open offline but cannot
 *   say when the next examination is due is not an offline form.
 *
 * FALLBACK
 *
 *   If migration 020 has not been applied yet (an older deployment, or a tenant
 *   mid-upgrade), the query fails. The caller falls back to the three seeded
 *   types compiled into lib/exam-types.ts, so the form still works: this is a
 *   list of names, and a missing migration must not stop an examination being
 *   recorded.
 */
export async function fetchExamTypes(): Promise<
  {
    code: string;
    label: string;
    defaultIntervalMonths: number | null;
    sortOrder: number;
    answers: {
      within_6_months: 'YES' | 'NO';
      within_12_months: 'YES' | 'NO';
      exam_scheme: 'YES' | 'NO';
      exceptional_circumstances: 'YES' | 'NO';
    };
    /**
     * Which report layout this type prints — 'LOLER' for the Sitecert
     * statutory form, or one of the QC-LARK machine-specific forms. The
     * capture screen needs it to know whether to show a checklist at all, and
     * which one.
     */
    reportType: string;
  }[]
> {
  const user = await requireStaff();

  return withTenant(tenantOf(user), async (c) => {
    const { rows } = await c.query<{
      code: string;
      label: string;
      default_interval_months: number | null;
      sort_order: number;
      answers_json: Record<string, string> | null;
      report_type: string;
    }>(
      `SELECT code, label, default_interval_months, sort_order, answers_json,
              report_type
         FROM examination_types_active
        ORDER BY sort_order, label COLLATE "C"`
    );

    return rows.map((r) => {
      const a = r.answers_json ?? {};
      const yn = (v: unknown): 'YES' | 'NO' => (String(v).toUpperCase() === 'YES' ? 'YES' : 'NO');
      return {
        code: r.code,
        label: r.label,
        defaultIntervalMonths: r.default_interval_months,
        sortOrder: r.sort_order,
        reportType: r.report_type,
        answers: {
          within_6_months: yn(a.within_6_months),
          within_12_months: yn(a.within_12_months),
          exam_scheme: yn(a.exam_scheme),
          exceptional_circumstances: yn(a.exceptional_circumstances),
        },
      };
    });
  });
}

/**
 * THE PREMISES ADDRESS LIST, AS THE CAPTURE SCREEN SEES IT.
 *
 * Asked for by Larkin, 22 Dec 2026: "Address of premises needs to be default to
 * location of the asset with the address of the customer and an option to change
 * this - this would then allow typing of new address on a new table with drop
 * down of other addresses already typed for quick selection. This list will
 * expand forever but will not be massive."
 *
 * WHY IT IS FETCHED WITH THE ASSET CACHE
 *
 *   The picker is on the capture form, which works with no network at all
 *   (Ch.7, Ch.16). A dropdown that only works when you have signal is a dropdown
 *   that is empty in a basement — which is exactly where the examiner is. So the
 *   list is cached in IndexedDB beside the register and the exam types.
 *
 * ORDER
 *
 *   The customer's own addresses first, then by most recently used, then by
 *   name. The addresses a person uses are the ones they used last, and the
 *   customer's own sites are the commonest answer to "where is this machine".
 *   Ordering by "lower(coalesce(name, address))" alone would bury the one
 *   address typed this morning under the alphabet.
 *
 * A BIG LIST IS NOT A PROBLEM
 *
 *   One row per distinct address per tenant — hundreds, not millions, as Larkin
 *   said. The LIMIT is there for a tenant that has been running for a decade
 *   rather than as a real ceiling; the picker is a select, and a select with two
 *   thousand options is still a select.
 */
export type PremisesAddress = {
  id: string;
  name: string | null;
  address: string;
  customerId: string | null;
  lastUsedAt: string | null;
};

export async function fetchPremisesAddresses(
  customerId?: string | null
): Promise<PremisesAddress[]> {
  const user = await requireStaff();

  return withTenant(tenantOf(user), async (c) => {
    const { rows } = await c.query<{
      id: string;
      name: string | null;
      address: string;
      customer_id: string | null;
      last_used_at: Date | null;
    }>(
      // No composite index needed: it is one tenant's list, ordered in the
      // database only by the two cheap keys. The customer-first ordering is a
      // boolean sort, not a WHERE, so the list is never truncated to one
      // customer's addresses.
      `SELECT id, name, address, customer_id, last_used_at
         FROM premises_addresses
        WHERE organisation_id = current_org()
        ORDER BY (customer_id IS NOT DISTINCT FROM $1::uuid) DESC NULLS LAST,
                 last_used_at DESC NULLS LAST,
                 lower(coalesce(name, address)) COLLATE "C"
        LIMIT 500`,
      [customerId ?? null]
    );
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      address: r.address,
      customerId: r.customer_id,
      lastUsedAt: r.last_used_at ? new Date(r.last_used_at).toISOString() : null,
    }));
  });
}
