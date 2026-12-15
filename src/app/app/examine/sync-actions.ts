'use server';

import { requireStaff } from '@/lib/auth';
import { withTenant } from '@/lib/db';
import { tenantOf } from '@/lib/auth';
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
  result: z.enum(['pass', 'pass_defects', 'fail']),
  examinedAt: z.string().min(10),
  nextDueAt: z.string().min(10),
  capturedAt: z.string().nullable().optional(),
  formData: z.record(z.unknown()).default({}),
  /** what the device last saw, for conflict detection (Ch.16) */
  serverVersion: z.string().nullable().optional(),
});

export type SyncResult =
  | {
      ok: true;
      /** true when this call created the row, false when it was already there */
      created: boolean;
      inspectionId: string;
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

      // ON CONFLICT DO NOTHING + a follow-up SELECT gives us "created" vs
      // "already there" in one round trip, without a race.
      const inserted = await c.query<{ id: string }>(
        `INSERT INTO inspections
            (organisation_id, customer_id, asset_id, examiner_id, examination_type,
             examined_at, next_due_at, result, form_data, client_uuid, origin, captured_at)
         VALUES ($1, $2, $3, $4, $5, $6::timestamptz, $7::date, $8, $9::jsonb, $10,
                 'offline_queue', $11::timestamptz)
         ON CONFLICT (organisation_id, client_uuid) WHERE client_uuid IS NOT NULL
         DO NOTHING
         RETURNING id`,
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
        ]
      );

      const created = inserted.rows.length > 0;

      const idRow = created
        ? inserted
        : await c.query<{ id: string }>(
            `SELECT id FROM inspections
              WHERE organisation_id = $1 AND client_uuid = $2`,
            [user.organisationId, p.clientUuid]
          );

      const inspectionId = (created ? inserted : idRow).rows[0].id;

      // One audit row per sync, so "did this device send it" is answerable
      // without asking the examiner (Ch.16 Observability).
      await c.query(
        `INSERT INTO sync_events (organisation_id, user_id, client_uuid, kind, outcome, detail)
         VALUES ($1, $2, $3, 'inspection', $4, $5)`,
        [
          user.organisationId,
          user.userId,
          p.clientUuid,
          created ? 'ok' : 'duplicate',
          created ? 'created' : 'already present, no duplicate written',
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
        certificateState: state.rows[0]?.certificate_state ?? 'awaiting_approval',
      };
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : 'unknown error';
    return { ok: false, code: 'error', message };
  }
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
    }>(
      `SELECT a.id, a.asset_tag, a.description, cu.name AS customer_name, a.status,
              to_char(a.next_due_at,'YYYY-MM-DD') AS next_due_at,
              to_char(a.last_examined_at,'YYYY-MM-DD') AS last_examined_at
         FROM assets a
         JOIN customers cu ON cu.id = a.customer_id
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
    }));
  });
}
