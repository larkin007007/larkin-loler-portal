'use server';

import { randomBytes } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { requireStaff, tenantOf, isAdmin, type SessionUser } from '@/lib/auth';
import { withTenant } from '@/lib/db';
import { readXlsx, type SheetRow } from '@/lib/xlsx';
import {
  normaliseName,
  parseAssetRows,
  parseCsv,
  parseCustomerRows,
  rankCustomers,
  type Pick,
  statusForDueDate,
  ukToday,
  type CustomerOption,
  type RowError,
} from '@/lib/import-parse';

/**
 * Importing customers and assets from a spreadsheet.
 *
 * TWO ROUND TRIPS, ON PURPOSE
 *
 *   preview  — read the file, validate every row, and resolve each customer
 *              name against the ones already on the register. Nothing is
 *              written. The screen then asks the question the data cannot
 *              answer: "this sheet says Larkin HIre; did you mean Larkin Hire?"
 *
 *   commit   — the same file again, plus the answers. Every row or none.
 *
 * WHY THE FILE IS UPLOADED TWICE
 * The alternative is to stash the parsed rows in memory or in a table between
 * the two steps. A serverless instance is not a place to keep state: the commit
 * can land on a different instance, and a stash is one more thing holding
 * customer data that has to be cleaned up. Re-sending the file costs a few
 * hundred kilobytes and buys a design where a failed import leaves nothing
 * behind at all.
 *
 * WHY ALL OR NOTHING
 * Same rule as the bulk customer move. A half-imported register is worse than
 * an empty one: nobody can tell which rows landed, and the sheet they hold no
 * longer matches the system. Every failure below therefore says what to fix and
 * writes nothing.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Rows per INSERT statement. 12 params a row, so 500 stays well under the 65535 limit. */
const BATCH = 500;

/** How a customer name in the sheet that matches nothing should be treated. */
export type Policy = 'refuse' | 'add';

export type ImportPreview =
  | {
      ok: false;
      error: string;
      /** headings the file is missing, when that is the problem */
      missing?: string[];
      /** row-level problems, capped */
      errors?: RowError[];
      totalErrors?: number;
      headers?: string[];
    }
  | {
      ok: true;
      fileName: string;
      rowCount: number;
      notes: string[];
      customers: PreviewCustomer[];
      /** how many distinct site names were in the file and matched nothing */
      siteMisses: string[];
    };

export type PreviewCustomer = {
  /** normalised name — the form field key */
  key: string;
  /** the name exactly as the sheet wrote it */
  text: string;
  rows: number;
  /** the register's customer, when the name matches one exactly */
  exact: { id: string; name: string } | null;
  /** nearest names, best first, for the dropdown */
  suggestions: Pick[];
};

/** Read the uploaded file into a grid, whichever format it is. */
async function readFileToGrid(file: File): Promise<{ grid: SheetRow[]; name: string }> {
  const bytes = Buffer.from(await file.arrayBuffer());
  const name = file.name || 'import';

  // Decide by content first, name second: a .csv that is really an .xlsx (or a
  // download that lost its extension) is common, and a zip tells you so on byte 0.
  const isZip = bytes.length >= 4 && bytes.readUInt32LE(0) === 0x04034b50;
  const looksCsv = /\.(csv|txt|tsv)$/i.test(name);

  if (isZip) return { grid: readXlsx(bytes).rows, name };
  if (looksCsv) return { grid: parseCsv(bytes.toString('utf8')), name };

  // Neither: try CSV and let the validation produce the message. A file that is
  // not a spreadsheet at all will fail the "no Customer column" check, which is
  // a clearer answer than "unknown format".
  return { grid: parseCsv(bytes.toString('utf8')), name };
}

async function customerList(user: SessionUser): Promise<CustomerOption[]> {
  return withTenant(tenantOf(user), async (c) => {
    const { rows } = await c.query<CustomerOption>(
      `SELECT id, name, account_ref FROM customers ORDER BY name COLLATE "C"`
    );
    return rows;
  });
}

/* ------------------------------------------------------------- preview --- */

export type PreviewState = { preview?: ImportPreview; error?: string };

export async function previewAssetImport(formData: FormData): Promise<PreviewState> {
  await requireStaff();

  const file = formData.get('file');
  if (!(file instanceof File) || file.size === 0) {
    return { error: 'Choose a spreadsheet to import.' };
  }

  const user = await requireStaff();
  let grid: SheetRow[];
  try {
    grid = (await readFileToGrid(file)).grid;
  } catch (err) {
    return { error: (err as Error).message };
  }

  const parsed = parseAssetRows(grid);
  if (!parsed.ok) {
    if (parsed.kind === 'fatal') return { preview: { ok: false, error: parsed.message } };
    return {
      preview: {
        ok: false,
        error:
          parsed.missing.length > 0
            ? `The sheet is missing a required column: ${parsed.missing.join(', ')}. Download the template to see the headings this expects.`
            : `${parsed.totalErrors} row${parsed.totalErrors === 1 ? '' : 's'} need fixing before anything can be imported.`,
        missing: parsed.missing,
        errors: parsed.errors,
        totalErrors: parsed.totalErrors,
        headers: parsed.headers,
      },
    };
  }

  const existing = await customerList(user);
  const byNormalised = new Map<string, { id: string; name: string }>();
  for (const c of existing) byNormalised.set(normaliseName(c.name), { id: c.id, name: c.name });

  const customers: PreviewCustomer[] = parsed.customerNames.map((cn) => {
    const key = normaliseName(cn.text);
    return {
      key,
      text: cn.text,
      rows: cn.rows,
      exact: byNormalised.get(key) ?? null,
      suggestions: rankCustomers(cn.text, existing),
    };
  });

  // Which site names in the file match nothing for their customer. Reported,
  // not an error: a site that does not exist leaves the asset with no site,
  // which is allowed, but the person should know before they commit.
  const knownSites = await withTenant(tenantOf(user), async (c) => {
    const { rows } = await c.query<{ name: string; customer_name: string }>(
      `SELECT s.name, cu.name AS customer_name
         FROM sites s JOIN customers cu ON cu.id = s.customer_id`
    );
    return new Set(rows.map((r) => `${normaliseName(r.customer_name)}::${normaliseName(r.name)}`));
  });

  const siteMisses = new Set<string>();
  for (const r of parsed.rows) {
    if (!r.siteText) continue;
    const key = `${normaliseName(r.customerText)}::${normaliseName(r.siteText)}`;
    if (!knownSites.has(key)) siteMisses.add(r.siteText);
  }

  return {
    preview: {
      ok: true,
      fileName: file.name,
      rowCount: parsed.rows.length,
      notes: parsed.notes,
      customers,
      siteMisses: [...siteMisses],
    },
  };
}

/* -------------------------------------------------------------- commit --- */

export type CommitResult = {
  ok?: string;
  error?: string;
  /** rows written */
  count?: number;
};

/**
 * Write the assets.
 *
 * `policy` decides what happens to a customer name that matches nothing:
 *
 *   refuse  the row is rejected and the whole file is refused. Nothing is
 *           written. This is the default because creating a customer is not
 *           something an import should do by accident.
 *   add     the customer is created from the name in the sheet, and the assets
 *           go against it.
 *
 * And either way, `cu:<normalised name>` may name an existing customer instead
 * — that is the dropdown on the screen, where the person has already said
 * "this sheet's 'Larkin HIre' is our 'Larkin Hire'".
 */
export async function commitAssetImport(
  _prev: CommitResult,
  formData: FormData
): Promise<CommitResult> {
  const user = await requireStaff();

  const file = formData.get('file');
  if (!(file instanceof File) || file.size === 0) {
    return { error: 'Choose a spreadsheet to import.' };
  }
  const policy: Policy = String(formData.get('policy') ?? 'refuse') === 'add' ? 'add' : 'refuse';
  // An examiner may import assets but cannot create customers (RLS: customers
  // INSERT is admin only). Say so here rather than letting the insert fail with
  // a row-level-security error halfway through.
  if (policy === 'add' && !isAdmin(user.role)) {
    return {
      error:
        'Only an administrator can add new customers. Pick the customer it means ' +
        'from the list, or ask an administrator to do this import.',
    };
  }

  let grid: SheetRow[];
  try {
    grid = (await readFileToGrid(file)).grid;
  } catch (err) {
    return { error: (err as Error).message };
  }

  const parsed = parseAssetRows(grid);
  if (!parsed.ok) {
    return {
      error:
        parsed.kind === 'fatal'
          ? parsed.message
          : parsed.missing.length > 0
            ? `The sheet is missing a required column: ${parsed.missing.join(', ')}.`
            : `${parsed.totalErrors} row${parsed.totalErrors === 1 ? '' : 's'} need fixing — nothing was imported.`,
    };
  }

  // The answers from the screen, keyed by the normalised name in the sheet.
  const chosen = new Map<string, string>();
  for (const [field, value] of formData.entries()) {
    if (!field.startsWith('cu:')) continue;
    const key = field.slice(3);
    const v = String(value);
    if (v === '__new__' || UUID.test(v)) chosen.set(key, v);
  }

  const today = ukToday();
  const needNew = new Set<string>();

  try {
    const result = await withTenant(tenantOf(user), async (c) => {
      const existing = await c.query<{ id: string; name: string }>(
        `SELECT id, name FROM customers`
      );
      const idByNormalised = new Map<string, string>();
      for (const row of existing.rows) idByNormalised.set(normaliseName(row.name), row.id);

      // Resolve every distinct customer name once.
      const resolved = new Map<string, string>();
      const willAdd: string[] = [];

      for (const cn of parsed.customerNames) {
        const key = normaliseName(cn.text);
        const exact = idByNormalised.get(key);
        if (exact) {
          resolved.set(key, exact);
          continue;
        }
        const answer = chosen.get(key);
        if (answer && UUID.test(answer)) {
          // Must be a customer of THIS tenant. RLS would make a foreign one
          // invisible, so an empty result means "not yours or not there".
          const ok = existing.rows.some((r) => r.id === answer);
          if (!ok) {
            return { error: `The customer chosen for “${cn.text}” could not be found.` } as const;
          }
          resolved.set(key, answer);
          continue;
        }
        if (answer === '__new__' || policy === 'add') {
          willAdd.push(cn.text);
          needNew.add(key);
          continue;
        }
        return {
          error:
            `“${cn.text}” is not a customer on this register, and nothing was imported. ` +
            `Pick the customer it means from the dropdown, choose “create a new customer”, ` +
            `or add them on the Customers screen first.`,
        } as const;
      }

      // Create the customers that are genuinely new.
      for (const name of willAdd) {
        const key = normaliseName(name);
        if (resolved.has(key)) continue;
        const ins = await c.query<{ id: string }>(
          `INSERT INTO customers (organisation_id, name)
           VALUES ($1, $2)
           ON CONFLICT DO NOTHING
           RETURNING id`,
          [user.organisationId, name]
        );
        if (ins.rows.length > 0) {
          resolved.set(key, ins.rows[0].id);
        } else {
          // ON CONFLICT DO NOTHING fired: the name exists (race, or a duplicate
          // the normalised comparison missed). Look it up rather than fail.
          const again = await c.query<{ id: string }>(
            `SELECT id FROM customers WHERE lower(name) = lower($1) LIMIT 1`,
            [name]
          );
          if (again.rows.length === 0) {
            return { error: `“${name}” could not be created as a customer.` } as const;
          }
          resolved.set(key, again.rows[0].id);
        }
      }

      // Sites, by name, within the customer that owns them.
      const siteRows = await c.query<{ id: string; name: string; customer_id: string }>(
        `SELECT id, name, customer_id FROM sites`
      );
      const siteByName = new Map<string, string>();
      for (const s of siteRows.rows) {
        siteByName.set(`${s.customer_id}::${normaliseName(s.name)}`, s.id);
      }

      // A tag that already exists for the customer will violate
      // UNIQUE (customer_id, asset_tag). Catching it here lets the message name
      // the asset and the customer instead of naming a constraint.
      const taken = await c.query<{ asset_tag: string; customer_id: string }>(
        `SELECT asset_tag, customer_id FROM assets WHERE deleted_at IS NULL`
      );
      const takenSet = new Set(
        taken.rows.map((r) => `${r.customer_id}::${r.asset_tag.toLowerCase()}`)
      );
      const clash = parsed.rows.find((r) => {
        const customerId = resolved.get(normaliseName(r.customerText));
        return customerId && takenSet.has(`${customerId}::${r.assetTag.toLowerCase()}`);
      });
      if (clash) {
        return {
          error:
            `Row ${clash.rowNumber}: “${clash.assetTag}” is already on the register for ` +
            `${clash.customerText}. Nothing was imported.`,
        } as const;
      }

      // Insert. One statement per BATCH rows.
      let written = 0;
      for (let start = 0; start < parsed.rows.length; start += BATCH) {
        const slice = parsed.rows.slice(start, start + BATCH);

        const values: string[] = [];
        const params: unknown[] = [];

        for (const r of slice) {
          const customerId = resolved.get(normaliseName(r.customerText));
          if (!customerId) {
            return {
              error: `Row ${r.rowNumber}: the customer could not be resolved. Nothing was imported.`,
            } as const;
          }
          const siteId = r.siteText
            ? siteByName.get(`${customerId}::${normaliseName(r.siteText)}`) ?? null
            : null;
          const status = statusForDueDate(r.nextDue, today);

          const p = params.length;
          values.push(
            `($${p + 1}, $${p + 2}, $${p + 3}, $${p + 4}, $${p + 5}, $${p + 6}, $${p + 7}, ` +
              `$${p + 8}, $${p + 9}, $${p + 10}, $${p + 11}, $${p + 12})`
          );
          params.push(
            user.organisationId,
            customerId,
            siteId,
            r.assetTag,
            r.serialNumber,
            r.description,
            r.category,
            r.swlKg,
            r.equipmentClass,
            randomBytes(11).toString('hex'),
            status,
            r.nextDue
          );
          // last_examined_at is set separately: it is only meaningful when the
          // sheet gave one, and putting a null date in the same tuple would
          // need a type cast for the column.
          void r.lastExamined;
        }

        const { rowCount } = await c.query(
          `INSERT INTO assets (organisation_id, customer_id, site_id, asset_tag,
                               serial_number, description, category, swl_kg,
                               equipment_class, public_token, status, next_due_at)
           VALUES ${values.join(', ')}`,
          params
        );
        written += rowCount ?? slice.length;

        // last_examined_at, for the rows that had one. Done as a second pass so
        // the bulk INSERT above stays one statement per batch.
        const dated = slice.filter((r) => r.lastExamined);
        if (dated.length > 0) {
          const ids = dated.map((r) => r.assetTag);
          // Match on the customer as well as the tag: two customers may use the
          // same tag for different machines, and UNIQUE is (customer_id,
          // asset_tag) — not (organisation_id, asset_tag) — so the tag alone is
          // not an identity.
          const custs = dated.map((r) => resolved.get(normaliseName(r.customerText)) ?? '');
          await c.query(
            `UPDATE assets a
                SET last_examined_at = v.d
               FROM (SELECT * FROM unnest($1::text[], $2::uuid[], $3::date[]) AS t(tag, cust, d)) v
              WHERE a.asset_tag = v.tag
                AND a.customer_id = v.cust
                AND a.organisation_id = $4
                AND a.last_examined_at IS NULL`,
            [ids, custs, dated.map((r) => r.lastExamined), user.organisationId]
          );
        }
      }

      await c.query(
        `INSERT INTO audit_events (organisation_id, actor_user_id, action,
                                   entity_type, detail, outcome)
         VALUES ($1, $2, 'asset.imported', 'asset', $3, 'ok')`,
        [
          user.organisationId,
          user.userId,
          `${written} assets imported from ${file.name}` +
            (willAdd.length > 0 ? `; ${willAdd.length} new customers created` : ''),
        ]
      );

      return { written, added: willAdd.length } as const;
    });

    if ('error' in result) return { error: result.error };

    revalidatePath('/app');
    revalidatePath('/app/customers');
    revalidatePath('/app/due');

    return {
      ok:
        `Imported ${result.written.toLocaleString('en-GB')} asset` +
        `${result.written === 1 ? '' : 's'} from ${file.name}.` +
        (result.added > 0
          ? ` ${result.added} new customer${result.added === 1 ? '' : 's'} created.`
          : ''),
      count: result.written,
    };
  } catch (err) {
    const e = err as { code?: string; message?: string; detail?: string };
    if (e.code === '42501') {
      return { error: 'Your role cannot add assets.' };
    }
    if (e.code === '23505') {
      return {
        error:
          'One of those asset tags is already used for its customer. Nothing was imported — ' +
          'remove the duplicate and try again.',
      };
    }
    if (e.code === '57014') {
      return { error: 'That took too long and was cancelled. Nothing was imported.' };
    }
    if (e.code === '22001') {
      return { error: 'One of the cells is longer than the column allows. Nothing was imported.' };
    }
    return { error: 'The import failed and nothing was written. ' + (e.message ?? '') };
  }
}

/* ------------------------------------------------------- customers import -- */

export type CustomerPreview =
  | { ok: false; error: string; missing?: string[]; errors?: RowError[]; totalErrors?: number }
  | { ok: true; rowCount: number; names: string[]; duplicates: string[] };

export type CustomerPreviewState = { preview?: CustomerPreview; error?: string };

export async function previewCustomerImport(formData: FormData): Promise<CustomerPreviewState> {
  const user = await requireStaff();
  if (!isAdmin(user.role)) {
    return { error: 'Only an administrator can add customers.' };
  }

  const file = formData.get('file');
  if (!(file instanceof File) || file.size === 0) {
    return { error: 'Choose a spreadsheet to import.' };
  }

  let grid: SheetRow[];
  try {
    grid = (await readFileToGrid(file)).grid;
  } catch (err) {
    return { error: (err as Error).message };
  }

  const parsed = parseCustomerRows(grid);
  if (!parsed.ok) {
    if (parsed.kind === 'fatal') return { preview: { ok: false, error: parsed.message } };
    return {
      preview: {
        ok: false,
        error:
          parsed.missing.length > 0
            ? `The sheet is missing a required column: ${parsed.missing.join(', ')}.`
            : `${parsed.totalErrors} row${parsed.totalErrors === 1 ? '' : 's'} need fixing.`,
        missing: parsed.missing,
        errors: parsed.errors,
        totalErrors: parsed.totalErrors,
      },
    };
  }

  const existing = await customerList(user);
  const names = new Set(existing.map((c) => normaliseName(c.name)));
  const refs = new Set(existing.map((c) => (c.account_ref ?? '').toLowerCase()).filter(Boolean));

  // A name or ref that is already on the register would violate a unique
  // constraint at insert time; reported now, with the count.
  const duplicates: string[] = [];
  for (const r of parsed.rows) {
    if (names.has(normaliseName(r.name))) duplicates.push(r.name);
    else if (r.accountRef && refs.has(r.accountRef.toLowerCase())) {
      duplicates.push(`${r.name} (account ref ${r.accountRef})`);
    }
  }

  return {
    preview: {
      ok: true,
      rowCount: parsed.rows.length,
      names: parsed.rows.map((r) => r.name).slice(0, 100),
      duplicates: duplicates.slice(0, 50),
    },
  };
}

export async function commitCustomerImport(
  _prev: CommitResult,
  formData: FormData
): Promise<CommitResult> {
  const user = await requireStaff();
  if (!isAdmin(user.role)) {
    return { error: 'Only an administrator can add customers.' };
  }

  const file = formData.get('file');
  if (!(file instanceof File) || file.size === 0) {
    return { error: 'Choose a spreadsheet to import.' };
  }

  let grid: SheetRow[];
  try {
    grid = (await readFileToGrid(file)).grid;
  } catch (err) {
    return { error: (err as Error).message };
  }

  const parsed = parseCustomerRows(grid);
  if (!parsed.ok) {
    return {
      error:
        parsed.kind === 'fatal'
          ? parsed.message
          : parsed.missing.length > 0
            ? `The sheet is missing a required column: ${parsed.missing.join(', ')}.`
            : `${parsed.totalErrors} row${parsed.totalErrors === 1 ? '' : 's'} need fixing — nothing was imported.`,
    };
  }

  try {
    const result = await withTenant(tenantOf(user), async (c) => {
      const existing = await c.query<{ name: string; account_ref: string | null }>(
        `SELECT name, account_ref FROM customers`
      );
      const names = new Set(existing.rows.map((r) => normaliseName(r.name)));
      const refs = new Set(
        existing.rows.map((r) => (r.account_ref ?? '').toLowerCase()).filter(Boolean)
      );

      const clash = parsed.rows.find(
        (r) =>
          names.has(normaliseName(r.name)) ||
          (r.accountRef && refs.has(r.accountRef.toLowerCase()))
      );
      if (clash) {
        return {
          error:
            `Row ${clash.rowNumber}: “${clash.name}” is already a customer on the register. ` +
            `Nothing was imported.`,
        } as const;
      }

      let written = 0;
      for (let start = 0; start < parsed.rows.length; start += BATCH) {
        const slice = parsed.rows.slice(start, start + BATCH);
        const values: string[] = [];
        const params: unknown[] = [];
        for (const r of slice) {
          const p = params.length;
          values.push(`($${p + 1}, $${p + 2}, $${p + 3}, $${p + 4})`);
          params.push(user.organisationId, r.name, r.tradingName, r.accountRef);
        }
        const { rowCount } = await c.query(
          `INSERT INTO customers (organisation_id, name, trading_name, account_ref)
           VALUES ${values.join(', ')}`,
          params
        );
        written += rowCount ?? slice.length;
      }

      await c.query(
        `INSERT INTO audit_events (organisation_id, actor_user_id, action,
                                   entity_type, detail, outcome)
         VALUES ($1, $2, 'customer.imported', 'customer', $3, 'ok')`,
        [user.organisationId, user.userId, `${written} customers imported from ${file.name}`]
      );

      return { written } as const;
    });

    if ('error' in result) return { error: result.error };

    revalidatePath('/app/customers');
    revalidatePath('/app');

    return {
      ok: `Imported ${result.written.toLocaleString('en-GB')} customer${result.written === 1 ? '' : 's'} from ${file.name}.`,
      count: result.written,
    };
  } catch (err) {
    const e = err as { code?: string; message?: string };
    if (e.code === '42501') return { error: 'Your role cannot add customers.' };
    if (e.code === '23505') {
      return { error: 'One of those customers is already on the register. Nothing was imported.' };
    }
    return { error: 'The import failed and nothing was written. ' + (e.message ?? '') };
  }
}
