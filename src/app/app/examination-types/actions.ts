'use server';

import { revalidatePath } from 'next/cache';
import { requireStaff, tenantOf } from '@/lib/auth';
import { withTenant } from '@/lib/db';
import { isReportTypeId } from '@/lib/reports';

/**
 * Examination types — add, change, remove.
 *
 * Asked for by Larkin, 21 Dec 2026:
 *
 *   "need ability change test types i.e. add remove change. New screen for
 *    this area ... The three main examinations for lifting accessories will be
 *    6 monthly, 12 monthly & after Exceptional Circumstances"
 *
 * WHAT IS A "TYPE" AND WHY IT IS DATA
 *
 *   An examination type is the name of a thing this inspection body does: a
 *   6-monthly thorough examination of a lifting accessory, an annual one, an
 *   examination after an incident. The list used to be four strings in a client
 *   component. That means adding one was a code change, and every certificate
 *   already issued quoted whatever the constant said on the day the page was
 *   built. It is configuration, so it lives in a table (migration 020) and this
 *   is the screen that edits it.
 *
 * WHY `code` AND `label` ARE SEPARATE
 *
 *   `code` is what is written on the inspection. `label` is what is printed.
 *   Renaming "Thorough examination (6 monthly)" to "LOLER 6-monthly" must not
 *   orphan the two hundred inspections that already carry the old phrase, so
 *   the stable identifier and the printing phrase are two columns. The code
 *   never changes once written — the form below makes it read-only on an
 *   existing row for that reason.
 *
 * WHY REMOVING IS DEACTIVATING
 *
 *   A type that some examination quotes cannot be deleted: the trigger in
 *   migration 020 refuses, and the message says why. The screen offers
 *   "Deactivate", which hides it from the dropdown and keeps every historical
 *   report reading correctly. "Delete" is offered only for a type nothing has
 *   ever used, which is the only case where deleting loses nothing.
 */

export type TypeState = { error?: string; ok?: string };

/** Same shape as the seeded codes: uppercase, no spaces, 2–40 characters. */
function normaliseCode(input: string): string {
  const raw = input
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);
  return raw;
}

/**
 * Which report layout this type prints (migration 022).
 *
 * An unknown or missing value falls back to the statutory LOLER report rather
 * than an error: a typo in a form post must not leave a type that prints
 * nothing, and LOLER is what every type printed before the choice existed.
 */
function reportTypeFrom(formData: FormData): string {
  const v = String(formData.get('reportType') ?? '').trim();
  return isReportTypeId(v) ? v : 'LOLER';
}

/** The answers a report of this type states. Stored on the row (see 020). */
function answersFrom(formData: FormData): Record<string, string> {
  const out: Record<string, string> = {};
  for (const key of [
    'within_6_months',
    'within_12_months',
    'exam_scheme',
    'exceptional_circumstances',
  ]) {
    const v = String(formData.get(key) ?? '').toUpperCase();
    out[key] = v === 'YES' ? 'YES' : 'NO';
  }
  out['first_after_install'] = String(formData.get('first_after_install') ?? 'NO')
    .toUpperCase()
    .startsWith('Y')
    ? 'YES'
    : 'NO';
  return out;
}

/** Add a type. Every staff role may — an examiner is told to carry one out. */
export async function createExaminationType(
  _prev: TypeState,
  formData: FormData
): Promise<TypeState> {
  const label = String(formData.get('label') ?? '').trim();
  const codeIn = String(formData.get('code') ?? '').trim();
  const monthsRaw = String(formData.get('months') ?? '').trim();
  const orderRaw = String(formData.get('sortOrder') ?? '').trim();

  if (label.length < 2) return { error: 'Enter the name that will print on the certificate.' };
  if (label.length > 80) return { error: 'That name is too long (80 characters maximum).' };

  const code = normaliseCode(codeIn || label);
  if (!/^[A-Z0-9_]{2,40}$/.test(code)) {
    return {
      error:
        'The code must be 2–40 characters of letters, digits or underscores. It is what gets stored against each examination.',
    };
  }

  let months: number | null = null;
  if (monthsRaw) {
    const n = Number(monthsRaw);
    if (!Number.isInteger(n) || n < 1 || n > 120) {
      return { error: 'The interval must be a whole number of months between 1 and 120.' };
    }
    months = n;
  }

  const sortOrder = Number(orderRaw);
  const user = await requireStaff();

  try {
    await withTenant(tenantOf(user), async (c) => {
      await c.query(
        `INSERT INTO examination_types
           (organisation_id, code, label, default_interval_months, sort_order,
            answers_json, report_type)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)`,
        [
          user.organisationId,
          code,
          label,
          months,
          Number.isFinite(sortOrder) ? Math.round(sortOrder) : 100,
          JSON.stringify(answersFrom(formData)),
          reportTypeFrom(formData),
        ]
      );
      await c.query(
        `INSERT INTO audit_events (organisation_id, actor_user_id, action,
                                   entity_type, detail, outcome)
         VALUES ($1, $2, 'examination_type.created', 'examination_type', $3, 'ok')`,
        [user.organisationId, user.userId, `${code} — ${label}`]
      );
    });
  } catch (err) {
    const e = err as { code?: string };
    if (e.code === '23505') {
      return { error: `The code “${code}” is already used by another type.` };
    }
    if (e.code === '42501') {
      return { error: 'Your role cannot add examination types.' };
    }
    return { error: 'The examination type could not be added.' };
  }

  revalidatePath('/app/examination-types');
  revalidatePath('/app/examine');
  return { ok: `${label} added.` };
}

/**
 * Change a type.
 *
 * The LABEL, the INTERVAL, the ORDER and the ANSWERS are editable. The CODE is
 * not: it is written on every inspection that has used this type, and rewriting
 * it would leave those rows quoting a phrase that no longer exists.
 */
export async function updateExaminationType(
  _prev: TypeState,
  formData: FormData
): Promise<TypeState> {
  const id = String(formData.get('id') ?? '');
  const label = String(formData.get('label') ?? '').trim();
  const monthsRaw = String(formData.get('months') ?? '').trim();
  const orderRaw = String(formData.get('sortOrder') ?? '').trim();
  const active = String(formData.get('isActive') ?? '') === 'on';

  if (!/^[0-9a-f-]{36}$/i.test(id)) return { error: 'Missing examination type.' };
  if (label.length < 2) return { error: 'Enter the name that will print on the certificate.' };

  let months: number | null = null;
  if (monthsRaw) {
    const n = Number(monthsRaw);
    if (!Number.isInteger(n) || n < 1 || n > 120) {
      return { error: 'The interval must be a whole number of months between 1 and 120.' };
    }
    months = n;
  }

  const sortOrder = Number(orderRaw);
  const user = await requireStaff();

  try {
    await withTenant(tenantOf(user), async (c) => {
      const { rowCount } = await c.query(
        `UPDATE examination_types
            SET label = $2,
                default_interval_months = $3,
                sort_order = $4,
                is_active = $5,
                answers_json = $6::jsonb,
                report_type = $7
          WHERE id = $1`,
        [
          id,
          label,
          months,
          Number.isFinite(sortOrder) ? Math.round(sortOrder) : 100,
          active,
          JSON.stringify(answersFrom(formData)),
          reportTypeFrom(formData),
        ]
      );
      if (rowCount === 0) throw Object.assign(new Error('not found'), { code: 'NF' });
      await c.query(
        `INSERT INTO audit_events (organisation_id, actor_user_id, action,
                                   entity_type, entity_id, detail, outcome)
         VALUES ($1, $2, 'examination_type.updated', 'examination_type', $3, $4, 'ok')`,
        [
          user.organisationId,
          user.userId,
          id,
          `${label} · interval ${months === null ? 'unset' : `${months}m`} · report ${reportTypeFrom(formData)} · ${active ? 'active' : 'inactive'}`,
        ]
      );
    });
  } catch (err) {
    const e = err as { code?: string };
    if (e.code === 'NF') return { error: 'That examination type could not be found.' };
    if (e.code === '42501') {
      return {
        error: 'Only an administrator can change an examination type — it is printed on issued certificates.',
      };
    }
    return { error: 'The examination type could not be saved.' };
  }

  revalidatePath('/app/examination-types');
  revalidatePath('/app/examine');
  return { ok: `${label} saved.` };
}

/**
 * Delete a type that nothing has ever used.
 *
 * The database refuses when inspections quote it (migration 020's trigger), and
 * that refusal is the design: the screen tells the person to deactivate instead.
 * A type with no history is genuinely just configuration and can go.
 */
export async function deleteExaminationType(
  _prev: TypeState,
  formData: FormData
): Promise<TypeState> {
  const id = String(formData.get('id') ?? '');
  if (!/^[0-9a-f-]{36}$/i.test(id)) return { error: 'Missing examination type.' };

  const user = await requireStaff();

  try {
    await withTenant(tenantOf(user), async (c) => {
      const { rowCount } = await c.query(
        `DELETE FROM examination_types WHERE id = $1`,
        [id]
      );
      if (rowCount === 0) throw Object.assign(new Error('not found'), { code: 'NF' });
    });
  } catch (err) {
    const e = err as { code?: string; message?: string };
    if (e.code === 'NF') return { error: 'That examination type could not be found.' };
    if (e.code === '42501') {
      return { error: 'Only an administrator can remove an examination type.' };
    }
    // The guard trigger raises with a sentence that is written for a person to
    // read — pass it through rather than replacing it with "something failed".
    if (e.message && e.message.includes('examination_types:')) {
      return {
        error:
          'That type has examinations recorded against it, so it cannot be deleted. Deactivate it instead — it stops being offered and every existing report still reads correctly.',
      };
    }
    return { error: 'The examination type could not be removed.' };
  }

  revalidatePath('/app/examination-types');
  revalidatePath('/app/examine');
  return { ok: 'Examination type removed.' };
}
