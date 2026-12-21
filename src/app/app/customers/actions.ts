'use server';

import { revalidatePath } from 'next/cache';
import { requireStaff, requireAdmin, tenantOf } from '@/lib/auth';
import { withTenant } from '@/lib/db';

/**
 * Enable or disable public visibility for one customer.
 * Decision (sign-off): "public visibility optional but only administrator can
 * enable - disable per customer." Enforced twice: here the role is checked, and
 * the database trigger `guard_public_visibility` refuses the UPDATE for anyone
 * below admin and writes its own audit row. Hiding a control is not
 * authorisation (Ch.13).
 */
export async function setPublicVisibility(formData: FormData) {
  const customerId = String(formData.get('customerId') ?? '');
  const value = String(formData.get('value') ?? '');
  if (!customerId || !['opt_in', 'opt_out'].includes(value)) return;

  const user = await requireAdmin(); // administrators only — and the DB agrees

  await withTenant(tenantOf(user), async (c) => {
    await c.query(
      `UPDATE customers SET public_visibility_override = $1 WHERE id = $2`,
      [value, customerId]
    );
  });
  revalidatePath('/app/customers');
}

export type CustomerState = { error?: string; ok?: string };

const CUSTOMER_COLS = `organisation_id, name, trading_name, account_ref, address`;

/** Create a customer. */
export async function createCustomer(
  _prev: CustomerState,
  formData: FormData
): Promise<CustomerState> {
  const name = String(formData.get('name') ?? '').trim();
  const trading = String(formData.get('trading_name') ?? '').trim() || null;
  const ref = String(formData.get('account_ref') ?? '').trim() || null;
  // The full postal address, as it should be printed on a report of thorough
  // examination. Multi-line: the certificate keeps the line breaks instead of
  // running a three-line address into one. Asked for 21 Dec 2026 — the asset
  // record now lists "Customer Full Address", so there has to be somewhere to
  // type it or that line prints as a dash for ever.
  const address = String(formData.get('address') ?? '').trim() || null;

  if (name.length < 2) return { error: 'Enter the customer name.' };

  // Any staff role may create a customer (migration 019). The policy in the
  // database is the control; this only stops a pointless round trip.
  const user = await requireStaff();

  try {
    await withTenant(tenantOf(user), async (c) => {
      await c.query(
        `INSERT INTO customers (${CUSTOMER_COLS}) VALUES ($1, $2, $3, $4, $5)`,
        [user.organisationId, name, trading, ref, address]
      );
      await c.query(
        `INSERT INTO audit_events (organisation_id, actor_user_id, action,
                                   entity_type, detail, outcome)
         VALUES ($1, $2, 'customer.created', 'customer', $3, 'ok')`,
        [user.organisationId, user.userId, name]
      );
    });
  } catch (err) {
    const e = err as { code?: string; message?: string };
    // 23505 unique_violation on (organisation_id, account_ref)
    if (e.code === '23505') {
      return { error: `That account reference is already in use.` };
    }
    if (e.code === '42501') {
      return { error: 'Your role cannot add customers.' };
    }
    return { error: 'The customer could not be created.' };
  }

  revalidatePath('/app/customers');
  return { ok: `${name} added.` };
}

/** Add a site to a customer. */
export async function createSite(
  _prev: CustomerState,
  formData: FormData
): Promise<CustomerState> {
  const customerId = String(formData.get('customerId') ?? '');
  const name = String(formData.get('name') ?? '').trim();
  const postcode = String(formData.get('postcode') ?? '').trim() || null;
  const address = String(formData.get('address') ?? '').trim() || null;

  if (!customerId) return { error: 'Customer is required.' };
  if (name.length < 2) return { error: 'Enter a site name.' };

  const user = await requireAdmin();

  try {
    await withTenant(tenantOf(user), async (c) => {
      await c.query(
        `INSERT INTO sites (organisation_id, customer_id, name, postcode, address)
         VALUES ($1, $2, $3, $4, $5)`,
        [user.organisationId, customerId, name, postcode, address]
      );
      await c.query(
        `INSERT INTO audit_events (organisation_id, actor_user_id, action,
                                   entity_type, entity_id, outcome)
         VALUES ($1, $2, 'site.created', 'site', $3, 'ok')`,
        [user.organisationId, user.userId, customerId]
      );
    });
  } catch (err) {
    const e = err as { code?: string };
    if (e.code === '42501') return { error: 'Your role cannot add sites.' };
    return { error: 'The site could not be added.' };
  }

  revalidatePath('/app/customers');
  return { ok: `Site "${name}" added.` };
}

/**
 * Change a customer's own details — name, trading name, account ref, address.
 * Administrators only: UPDATE on customers is administrator-only in the
 * database, and an address printed on a statutory certificate is not something
 * to leave editable from the field.
 */
export async function updateCustomer(
  _prev: CustomerState,
  formData: FormData
): Promise<CustomerState> {
  const id = String(formData.get('id') ?? '');
  const name = String(formData.get('name') ?? '').trim();
  const trading = String(formData.get('trading_name') ?? '').trim() || null;
  const ref = String(formData.get('account_ref') ?? '').trim() || null;
  const address = String(formData.get('address') ?? '').trim() || null;

  if (!id) return { error: 'Customer is required.' };
  if (name.length < 2) return { error: 'Enter the customer name.' };

  const user = await requireAdmin();

  try {
    await withTenant(tenantOf(user), async (c) => {
      await c.query(
        `UPDATE customers
            SET name = $2, trading_name = $3, account_ref = $4, address = $5
          WHERE id = $1`,
        [id, name, trading, ref, address]
      );
      await c.query(
        `INSERT INTO audit_events (organisation_id, actor_user_id, action,
                                   entity_type, entity_id, detail, outcome)
         VALUES ($1, $2, 'customer.updated', 'customer', $3, $4, 'ok')`,
        [user.organisationId, user.userId, id, name]
      );
    });
  } catch (err) {
    const e = err as { code?: string };
    if (e.code === '23505') return { error: 'That account reference is already in use.' };
    if (e.code === '42501') return { error: 'Only an administrator can change a customer.' };
    return { error: 'The customer could not be saved.' };
  }

  revalidatePath('/app/customers');
  revalidatePath('/app');
  return { ok: `${name} saved.` };
}

/** Change a site's name, address or postcode. */
export async function updateSite(
  _prev: CustomerState,
  formData: FormData
): Promise<CustomerState> {
  const id = String(formData.get('id') ?? '');
  const name = String(formData.get('name') ?? '').trim();
  const postcode = String(formData.get('postcode') ?? '').trim() || null;
  const address = String(formData.get('address') ?? '').trim() || null;

  if (!id) return { error: 'Site is required.' };
  if (name.length < 2) return { error: 'Enter a site name.' };

  const user = await requireAdmin();

  try {
    await withTenant(tenantOf(user), async (c) => {
      await c.query(
        `UPDATE sites SET name = $2, postcode = $3, address = $4 WHERE id = $1`,
        [id, name, postcode, address]
      );
      await c.query(
        `INSERT INTO audit_events (organisation_id, actor_user_id, action,
                                   entity_type, entity_id, detail, outcome)
         VALUES ($1, $2, 'site.updated', 'site', $3, $4, 'ok')`,
        [user.organisationId, user.userId, id, name]
      );
    });
  } catch (err) {
    const e = err as { code?: string };
    if (e.code === '42501') return { error: 'Only an administrator can change a site.' };
    return { error: 'The site could not be saved.' };
  }

  revalidatePath('/app/customers');
  return { ok: `${name} saved.` };
}
