import 'server-only';
import type { PoolClient } from 'pg';

/**
 * THE REPORT NUMBER IS THE PORTAL'S, NOT THE EXAMINER'S.
 *
 * Asked for by Larkin, 22 Dec 2026: "Q4 portal generated."
 *
 * That one line settles a design question that had been left open: the report
 * number printed in the top-right box of the form ("Report Number:
 * LET010023/1" on the issued example) is not a field an examiner types. It is
 * issued by the system, the way a certificate number is, because a number a
 * person can type is a number two people can type the same, and this one has to
 * be unique across a register that a client will quote back at us years later.
 *
 * WHERE IT IS ASSIGNED — AND WHY IT HAS TO BE AT INSERT
 *
 *   `inspections` carries `inspections_append_only` (forbid_mutation(), a
 *   BEFORE UPDATE OR DELETE trigger). Once an examination row exists nothing
 *   can change it, including its number. So the number is stamped by the INSERT
 *   that creates the examination, in the same transaction, and never touched
 *   again. A number assigned later, at approval time, would need an UPDATE that
 *   the database refuses by design.
 *
 * THE FORMAT
 *
 *   <PREFIX><six digits>/<revision>      e.g.  LET010023/1
 *
 *   The prefix is the tenant's own, set on the Branding screen
 *   (`certificate_header_json ->> 'report_prefix'`), so a white-labelled
 *   inspection body numbers its own reports and not Larkin's. With no prefix
 *   set, initials are derived from the organisation name — a default that is
 *   never blank, because a report number with no prefix is not a report number.
 *
 *   The revision is 1. A correction is modelled as a new inspection carrying
 *   `supersedes_id` (Ch.12: nothing is ever edited or deleted); when that path
 *   is built the revision is what will go up. Nothing writes /2 today, and this
 *   comment is here so that is not mistaken for an oversight.
 *
 * THE NUMBERING ITSELF IS READ FROM THE DATA, NOT FROM A COUNTER
 *
 *   There is no sequence object and no counter column: the next number is one
 *   past the highest number already issued for this organisation, with a floor
 *   the tenant can set once (`report_start`) so an inspection body that arrives
 *   from paper can carry on from where its old book stopped instead of starting
 *   again at 000001.
 *
 *   Reading the maximum is only safe if two transactions cannot read the same
 *   one. `pg_advisory_xact_lock` takes a lock for the rest of THIS transaction
 *   keyed on the organisation, so concurrent inserts for one tenant queue behind
 *   each other, and inserts for different tenants do not wait at all. The lock
 *   cannot be forgotten on a return path because it is released by COMMIT.
 */

/** Fallback prefix from the organisation's own name: initials, up to three. */
export function derivePrefix(organisationName: string): string {
  const words = organisationName
    .replace(/[^A-Za-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => /^[A-Za-z0-9]/.test(w));
  const initials = words
    .slice(0, 3)
    .map((w) => w[0].toUpperCase())
    .join('');
  if (initials.length >= 2) return initials;
  const flat = initials || organisationName.replace(/[^A-Za-z]/g, '').toUpperCase();
  return (flat.slice(0, 3) || 'RPT').toUpperCase();
}

const REVISION = 1;

/**
 * The next report number for this organisation, inside the caller's transaction.
 *
 * MUST be called with the same client that then INSERTs the row — the advisory
 * lock lives on that connection's transaction. Handing back a number and
 * committing before the insert would give the lock away.
 */
export async function nextReportNumber(
  c: PoolClient,
  organisationId: string
): Promise<string> {
  // One numbering queue per tenant. Two administrators approving at the same
  // moment, or two devices syncing a morning's work, must not be handed the
  // same number.
  await c.query('SELECT pg_advisory_xact_lock(hashtext($1), 7)', [
    `report_number:${organisationId}`,
  ]);

  const org = await c.query<{
    name: string;
    prefix: string | null;
    start: string | null;
  }>(
    `SELECT name,
            nullif(btrim(coalesce(certificate_header_json ->> 'report_prefix', '')), '') AS prefix,
            nullif(btrim(coalesce(certificate_header_json ->> 'report_start',  '')), '') AS start
       FROM organisations
      WHERE id = $1`,
    [organisationId]
  );

  const row = org.rows[0];
  const prefix = (row?.prefix ?? '').toUpperCase().replace(/[^A-Z]/g, '') ||
    derivePrefix(row?.name ?? '');

  // A floor, set once by the tenant. Parsed defensively: a bad value in a jsonb
  // column must not be able to break issuing an examination.
  const startRaw = Number.parseInt(row?.start ?? '', 10);
  const start = Number.isFinite(startRaw) && startRaw > 0 ? startRaw : 1;

  // The highest number already issued for this tenant. The six-or-more digit run
  // is the number part; the revision after the slash is ignored.
  const max = await c.query<{ max_no: number }>(
    `SELECT coalesce(max((substring(report_number from '([0-9]{6,})'))::bigint), 0)::int AS max_no
       FROM inspections
      WHERE organisation_id = $1
        AND report_number IS NOT NULL
        AND report_number ~ '[0-9]{6,}'`,
    [organisationId]
  );

  const highest = max.rows[0]?.max_no ?? 0;
  const next = Math.max(highest + 1, start);

  return `${prefix}${String(next).padStart(6, '0')}/${REVISION}`;
}
