import 'server-only';
import type { SheetRow } from './xlsx';
import { normaliseName } from './customer-match';

/**
 * Parsing and validating an import spreadsheet.
 *
 * The shape of the thing: a customer's spreadsheet is not a schema. It has
 * whatever headings their previous system used, dates in whatever order the
 * office writes them, and a customer name that may or may not be spelled the
 * way this register spells it. So every file goes through the same three steps
 * before a single row is written:
 *
 *   1. PARSE    — CSV or XLSX into a grid of strings and numbers.
 *   2. MAP      — headings to the columns this register has, tolerating the
 *                 usual variations ("Asset Tag", "asset_tag", "Tag").
 *   3. VALIDATE — every row, and the whole file is rejected if any row is wrong.
 *
 * WHY THE WHOLE FILE AND NOT THE GOOD ROWS
 * An import that writes the rows it liked and skips the rest leaves the person
 * holding a spreadsheet and a register that do not agree, and no way to tell
 * which is which without reading the report and re-doing the arithmetic. The
 * rule here is the same as the bulk customer move: nothing is written until
 * every row is understood, and the report says what to fix. `maxErrors` exists
 * because on a 5,000-row file the first wrong date is the useful one and the
 * other 400 are noise.
 */

/* ------------------------------------------------------------------- CSV -- */

/**
 * A CSV reader, RFC 4180 with the usual concessions.
 *
 * Handles quoted fields, doubled quotes, embedded commas and newlines, BOM, and
 * CRLF or LF line endings. Excel writes a BOM and CRLF; Google Sheets writes
 * neither. Semicolon-delimited files exist in Europe and are sniffed rather
 * than assumed.
 */
export function parseCsv(input: string): SheetRow[] {
  // Strip the BOM Excel writes, or the first heading becomes "\uFEFFCustomer"
  // and never matches.
  let text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;

  // Sniff the delimiter from the first line, outside quotes.
  const firstLine = text.slice(0, text.search(/\r?\n|$/) === -1 ? undefined : text.search(/\r?\n|$/));
  let delim = ',';
  for (const candidate of ['\t', ';', ',']) {
    const outsideQuotes = firstLine.split('"').filter((_, i) => i % 2 === 0).join('');
    if (outsideQuotes.includes(candidate)) {
      delim = candidate;
      break;
    }
  }

  const rows: SheetRow[] = [];
  let row: SheetRow = [];
  let field = '';
  let inQuotes = false;
  let fieldStarted = false;

  const pushField = () => {
    row.push(field);
    field = '';
    fieldStarted = false;
  };
  const pushRow = () => {
    // A trailing delimiter leaves an empty last field; drop a single empty
    // field so a blank line is a blank line rather than a one-cell row.
    if (row.length === 1 && row[0] === '') row = [];
    if (row.length > 0) rows.push(row);
    row = [];
  };

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"' && !fieldStarted) {
      inQuotes = true;
      fieldStarted = true;
      continue;
    }
    if (ch === delim) {
      pushField();
      continue;
    }
    if (ch === '\r') {
      if (text[i + 1] === '\n') i += 1;
      pushField();
      pushRow();
      continue;
    }
    if (ch === '\n') {
      pushField();
      pushRow();
      continue;
    }
    field += ch;
    fieldStarted = true;
  }

  // Whatever is left in the buffer is the last row, unless the file ended on a
  // newline (in which case there is nothing left and it would be a phantom row).
  if (field !== '' || row.length > 0) {
    pushField();
    pushRow();
  }

  return rows;
}

/* ----------------------------------------------------------------- dates -- */

const MONTHS: Record<string, number> = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4,
  may: 5, jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8,
  sep: 9, sept: 9, september: 9, oct: 10, october: 10,
  nov: 11, november: 11, dec: 12, december: 12,
};

/** A calendar date as YYYY-MM-DD, or null when the text is not a date. */
export function parseDate(raw: unknown): string | null {
  if (raw === null || raw === undefined || raw === '') return null;

  // Excel stores a date as a serial number: days since 1899-12-30 (the 1900
  // leap-year bug is why it is not 1900-01-01). A cell formatted as a date is
  // read as a number by the sheet reader, so this branch is the normal one for
  // an .xlsx and never happens for a CSV.
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw < 1 || raw > 80_000) return null;
    const ms = Date.UTC(1899, 11, 30) + Math.round(raw) * 86_400_000;
    return new Date(ms).toISOString().slice(0, 10);
  }

  const s = String(raw).trim();
  if (s === '') return null;

  const iso = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(s);
  if (iso) return isoDate(+iso[1], +iso[2], +iso[3]);

  // 14/03/2027 — the UK order, and the order everything in this business is
  // written in. Deliberately NOT guessed as US when the first part is <= 12:
  // a date read as the wrong order is a wrong due date, and a wrong due date
  // is an asset that is either chased too early or not chased at all.
  const dmy = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/.exec(s);
  if (dmy) {
    const a = +dmy[1];
    const b = +dmy[2];
    let y = +dmy[3];
    if (y < 100) y += y < 70 ? 2000 : 1900;
    // If the first part cannot be a day but the second can, it was written
    // month-first; accept that rather than calling a real date invalid.
    if (a > 31 && b <= 12) return isoDate(y, a, b);
    return isoDate(y, b, a);
  }

  const dMonY = /^(\d{1,2})[\s-]([A-Za-z]{3,9})[\s-](\d{2,4})$/.exec(s);
  if (dMonY) {
    const m = MONTHS[dMonY[2].toLowerCase()];
    let y = +dMonY[3];
    if (y < 100) y += y < 70 ? 2000 : 1900;
    if (m) return isoDate(y, m, +dMonY[1]);
    return null;
  }

  const monDY = /^([A-Za-z]{3,9})[\s-](\d{1,2}),?[\s-](\d{2,4})$/.exec(s);
  if (monDY) {
    const m = MONTHS[monDY[1].toLowerCase()];
    let y = +monDY[3];
    if (y < 100) y += y < 70 ? 2000 : 1900;
    if (m) return isoDate(y, m, +monDY[2]);
    return null;
  }

  return null;
}

function isoDate(y: number, m: number, d: number): string | null {
  if (y < 1900 || y > 2200 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  // Catches 31 February and friends.
  if (dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return dt.toISOString().slice(0, 10);
}

/** Today's date in the UK, so "overdue" means what the office means by it. */
export function ukToday(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/London',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

/**
 * The status an asset with this due date should carry.
 *
 * The same rule as statusFor() in issue.ts, which is what a certificate does
 * to an asset: overdue, due soon inside 30 days, in test beyond that. No due
 * date at all is `never_tested` — not `in_test` — because nothing on record
 * says this equipment has ever been examined (migration 014).
 */
export function statusForDueDate(nextDue: string | null, today: string): string {
  if (!nextDue) return 'never_tested';
  const due = Date.parse(`${nextDue}T00:00:00Z`);
  const now = Date.parse(`${today}T00:00:00Z`);
  if (!Number.isFinite(due) || !Number.isFinite(now)) return 'never_tested';
  const days = Math.round((due - now) / 86_400_000);
  if (days < 0) return 'overdue';
  if (days <= 30) return 'due_soon';
  return 'in_test';
}

/* --------------------------------------------------------------- headings -- */

/** lowercase, letters and digits only — "Asset Tag" and "asset_tag" both become "assettag". */
function slug(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function cellText(row: SheetRow, i: number): string {
  if (i < 0) return '';
  const v = row[i];
  if (v === null || v === undefined) return '';
  return String(v).trim();
}

/** Find a column by any of its accepted headings. -1 when the file has none. */
function findCol(header: string[], aliases: string[]): number {
  const want = new Set(aliases.map(slug));
  for (let i = 0; i < header.length; i += 1) {
    if (want.has(slug(header[i]))) return i;
  }
  return -1;
}

export type AssetColumnMap = {
  customer: number;
  tag: number;
  description: number;
  site: number;
  serial: number;
  category: number;
  equipmentClass: number;
  swl: number;
  lastExamined: number;
  nextDue: number;
};

export const ASSET_HEADINGS: { label: string; aliases: string[]; hint: string }[] = [
  {
    label: 'Customer',
    aliases: ['customer', 'customer name', 'client', 'client name', 'company', 'account'],
    hint: 'Must match a customer already on the system, or be resolved on the next step.',
  },
  {
    label: 'Asset tag',
    aliases: ['asset tag', 'asset ref', 'tag', 'asset number', 'asset no', 'asset id', 'reference', 'plant number', 'plant ref', 'id'],
    hint: 'The customer’s own reference — the thing written on the machine. Unique per customer.',
  },
  {
    label: 'Description',
    aliases: ['description', 'item', 'item description', 'equipment', 'equipment description', 'plant', 'what'],
    hint: 'e.g. Forklift truck, 2.5t',
  },
  {
    label: 'Site',
    aliases: ['site', 'location', 'site name', 'depot', 'yard'],
    hint: 'Optional. Matched against this customer’s existing sites; left blank if not found.',
  },
  {
    label: 'Serial number',
    aliases: ['serial number', 'serial', 'serial no', 'manufacturer serial', 's/n', 'sn'],
    hint: 'Optional.',
  },
  {
    label: 'Category',
    aliases: ['category', 'type', 'asset type', 'equipment type', 'group'],
    hint: 'Optional.',
  },
  {
    label: 'Equipment class',
    aliases: ['equipment class', 'class', 'equipment category'],
    hint: 'Optional. e.g. FLT',
  },
  {
    label: 'SWL (kg)',
    aliases: ['swl', 'swl kg', 'swl (kg)', 'safe working load', 'safe working load kg', 'swlkg', 'capacity', 'capacity kg'],
    hint: 'Optional. Whole kilograms.',
  },
  {
    label: 'Last examined',
    aliases: ['last examined', 'last examination', 'last examined date', 'last test', 'last inspected', 'date examined'],
    hint: 'Optional. A date you are asserting from your existing records — no certificate is created.',
  },
  {
    label: 'Next due',
    aliases: ['next due', 'next due date', 'next examination', 'next exam', 'due date', 'due', 'next test due'],
    hint: 'Optional. Drives the asset’s status and the Due & overdue board.',
  },
];

export function mapAssetColumns(header: SheetRow): AssetColumnMap {
  const h = header.map((c) => (c === null ? '' : String(c)));
  return {
    customer: findCol(h, ASSET_HEADINGS[0].aliases),
    tag: findCol(h, ASSET_HEADINGS[1].aliases),
    description: findCol(h, ASSET_HEADINGS[2].aliases),
    site: findCol(h, ASSET_HEADINGS[3].aliases),
    serial: findCol(h, ASSET_HEADINGS[4].aliases),
    category: findCol(h, ASSET_HEADINGS[5].aliases),
    equipmentClass: findCol(h, ASSET_HEADINGS[6].aliases),
    swl: findCol(h, ASSET_HEADINGS[7].aliases),
    lastExamined: findCol(h, ASSET_HEADINGS[8].aliases),
    nextDue: findCol(h, ASSET_HEADINGS[9].aliases),
  };
}

export type CustomerColumnMap = { name: number; trading: number; ref: number };

export const CUSTOMER_HEADINGS: { label: string; aliases: string[]; hint: string }[] = [
  {
    label: 'Name',
    aliases: ['name', 'customer', 'customer name', 'client', 'client name', 'company', 'company name', 'account name'],
    hint: 'Required. This is the name the register will use.',
  },
  {
    label: 'Trading name',
    aliases: ['trading name', 'trading as', 't/a', 'trades as'],
    hint: 'Optional.',
  },
  {
    label: 'Account ref',
    aliases: ['account ref', 'account reference', 'account number', 'account no', 'account', 'ref', 'reference', 'customer ref'],
    hint: 'Optional, and must be unique if given.',
  },
];

export function mapCustomerColumns(header: SheetRow): CustomerColumnMap {
  const h = header.map((c) => (c === null ? '' : String(c)));
  return {
    name: findCol(h, CUSTOMER_HEADINGS[0].aliases),
    trading: findCol(h, CUSTOMER_HEADINGS[1].aliases),
    ref: findCol(h, CUSTOMER_HEADINGS[2].aliases),
  };
}

/* -------------------------------------------------------- nearest customer -- */

// Matching lives in ./customer-match so the browser can re-rank its dropdown by
// the same rule the server used to build it. Re-exported here for the callers
// that already read these names from this module.
export {
  similarity,
  normaliseName,
  rankCustomers,
  pickList,
  type CustomerOption,
  type Pick,
} from './customer-match';

/* ------------------------------------------------------------- validation -- */

export type ParsedAssetRow = {
  rowNumber: number;
  customerText: string;
  assetTag: string;
  description: string;
  siteText: string;
  serialNumber: string | null;
  category: string | null;
  equipmentClass: string | null;
  swlKg: number | null;
  lastExamined: string | null;
  nextDue: string | null;
};

export type RowError = { rowNumber: number; column: string; message: string };

export const MAX_IMPORT_ROWS = 100_000;
const MAX_REPORTED_ERRORS = 40;

export type AssetParseResult =
  | { ok: false; kind: 'fatal'; message: string }
  | {
      ok: false;
      kind: 'errors';
      errors: RowError[];
      totalErrors: number;
      headers: string[];
      missing: string[];
    }
  | {
      ok: true;
      rows: ParsedAssetRow[];
      headers: string[];
      /** distinct customer names in the file, in the order first seen */
      customerNames: { text: string; rows: number }[];
      notes: string[];
      duplicateTags: number;
    };

export function parseAssetRows(grid: SheetRow[]): AssetParseResult {
  if (grid.length === 0) {
    return { ok: false, kind: 'fatal', message: 'That file is empty.' };
  }

  const header = grid[0];
  const headers = header.map((c) => (c === null ? '' : String(c)));
  const map = mapAssetColumns(header);

  const missing: string[] = [];
  if (map.customer < 0) missing.push('Customer');
  if (map.tag < 0) missing.push('Asset tag');
  if (map.description < 0) missing.push('Description');
  if (missing.length > 0) {
    return {
      ok: false,
      kind: 'errors',
      errors: [],
      totalErrors: 0,
      headers,
      missing,
    };
  }

  const body = grid.slice(1).filter((r) => r.some((c) => String(c ?? '').trim() !== ''));
  if (body.length === 0) {
    return {
      ok: false,
      kind: 'fatal',
      message: 'That file has a heading row but no rows under it.',
    };
  }
  if (body.length > MAX_IMPORT_ROWS) {
    return {
      ok: false,
      kind: 'fatal',
      message:
        `That file has ${body.length.toLocaleString('en-GB')} rows. The most this will take in one ` +
        `import is ${MAX_IMPORT_ROWS.toLocaleString('en-GB')} — split the sheet and import it in parts.`,
    };
  }

  const errors: RowError[] = [];
  const rows: ParsedAssetRow[] = [];
  const seenTags = new Map<string, number>();
  let duplicateTags = 0;
  const notes: string[] = [];

  body.forEach((r, i) => {
    const rowNumber = i + 2; // +1 for the heading row, +1 because people count from 1
    const at = (idx: number) => cellText(r, idx);

    const customerText = at(map.customer);
    const assetTag = at(map.tag);
    const description = at(map.description);

    if (!customerText) {
      errors.push({ rowNumber, column: 'Customer', message: 'No customer named on this row.' });
    }
    if (!assetTag) {
      errors.push({ rowNumber, column: 'Asset tag', message: 'No asset tag on this row.' });
    } else if (assetTag.length > 64) {
      errors.push({
        rowNumber,
        column: 'Asset tag',
        message: `That asset tag is ${assetTag.length} characters — the most a tag can be is 64.`,
      });
    }
    if (!description) {
      errors.push({ rowNumber, column: 'Description', message: 'No description on this row.' });
    }

    // SWL: whole kilograms, or empty.
    let swlKg: number | null = null;
    const swlRaw = at(map.swl);
    if (swlRaw !== '') {
      const n = Number(swlRaw.replace(/[, ]/g, ''));
      if (!Number.isFinite(n) || n <= 0) {
        errors.push({
          rowNumber,
          column: 'SWL (kg)',
          message: `“${swlRaw}” is not a positive number of kilograms.`,
        });
      } else if (n > 10_000_000) {
        errors.push({
          rowNumber,
          column: 'SWL (kg)',
          message: `${swlRaw} kg is not a plausible safe working load. Check the units — this column is kilograms.`,
        });
      } else {
        swlKg = Math.round(n);
      }
    }

    const lastRaw = map.lastExamined >= 0 ? r[map.lastExamined] : null;
    const nextRaw = map.nextDue >= 0 ? r[map.nextDue] : null;
    const lastExamined = parseDate(lastRaw);
    const nextDue = parseDate(nextRaw);

    if (lastRaw !== null && lastRaw !== '' && lastExamined === null) {
      errors.push({
        rowNumber,
        column: 'Last examined',
        message: `“${String(lastRaw)}” is not a date this can read. Use 2026-12-17 or 17/12/2026.`,
      });
    }
    if (nextRaw !== null && nextRaw !== '' && nextDue === null) {
      errors.push({
        rowNumber,
        column: 'Next due',
        message: `“${String(nextRaw)}” is not a date this can read. Use 2026-12-17 or 17/12/2026.`,
      });
    }

    // Duplicate tag within the file, for the same customer. Caught here rather
    // than at the insert, so the message can name both rows.
    if (assetTag) {
      const key = `${normaliseName(customerText)}::${assetTag.toLowerCase()}`;
      const first = seenTags.get(key);
      if (first !== undefined) {
        duplicateTags += 1;
        errors.push({
          rowNumber,
          column: 'Asset tag',
          message: `“${assetTag}” is already on row ${first} of this file for ${customerText}. A tag must be unique per customer.`,
        });
      } else {
        seenTags.set(key, rowNumber);
      }
    }

    rows.push({
      rowNumber,
      customerText,
      assetTag,
      description,
      siteText: at(map.site),
      serialNumber: at(map.serial) || null,
      category: at(map.category) || null,
      equipmentClass: at(map.equipmentClass) || null,
      swlKg,
      lastExamined,
      nextDue,
    });
  });

  if (errors.length > 0) {
    errors.sort((a, b) => a.rowNumber - b.rowNumber);
    return {
      ok: false,
      kind: 'errors',
      errors: errors.slice(0, MAX_REPORTED_ERRORS),
      totalErrors: errors.length,
      headers,
      missing: [],
    };
  }

  // Distinct customers, in file order.
  const byCustomer = new Map<string, { text: string; rows: number }>();
  for (const r of rows) {
    const key = normaliseName(r.customerText);
    const hit = byCustomer.get(key);
    if (hit) hit.rows += 1;
    else byCustomer.set(key, { text: r.customerText, rows: 1 });
  }

  if (rows.some((r) => r.nextDue && r.lastExamined && r.nextDue < r.lastExamined)) {
    notes.push(
      'At least one row has a “Next due” date before its “Last examined” date. That is allowed, but check it is not the wrong way round.'
    );
  }
  if (rows.some((r) => r.nextDue === null)) {
    notes.push(
      'Rows with no “Next due” date will be recorded as never tested — because nothing on record says they have been examined.'
    );
  }
  if (duplicateTags > 0) notes.push(`${duplicateTags} duplicate asset tags were corrected before import.`);

  return {
    ok: true,
    rows,
    headers,
    customerNames: [...byCustomer.values()],
    notes,
    duplicateTags,
  };
}

/* --------------------------------------------------- customers: validation -- */

export type ParsedCustomerRow = {
  rowNumber: number;
  name: string;
  tradingName: string | null;
  accountRef: string | null;
};

export type CustomerParseResult =
  | { ok: false; kind: 'fatal'; message: string }
  | { ok: false; kind: 'errors'; errors: RowError[]; totalErrors: number; headers: string[]; missing: string[] }
  | { ok: true; rows: ParsedCustomerRow[]; headers: string[]; notes: string[] };

export function parseCustomerRows(grid: SheetRow[]): CustomerParseResult {
  if (grid.length === 0) {
    return { ok: false, kind: 'fatal', message: 'That file is empty.' };
  }

  const headers = grid[0].map((c) => (c === null ? '' : String(c)));
  const map = mapCustomerColumns(grid[0]);

  if (map.name < 0) {
    return {
      ok: false,
      kind: 'errors',
      errors: [],
      totalErrors: 0,
      headers,
      missing: ['Name'],
    };
  }

  const body = grid.slice(1).filter((r) => r.some((c) => String(c ?? '').trim() !== ''));
  if (body.length === 0) {
    return { ok: false, kind: 'fatal', message: 'That file has a heading row but no rows under it.' };
  }
  if (body.length > MAX_IMPORT_ROWS) {
    return {
      ok: false,
      kind: 'fatal',
      message: `That file has ${body.length.toLocaleString('en-GB')} rows — the most this takes in one import is ${MAX_IMPORT_ROWS.toLocaleString('en-GB')}.`,
    };
  }

  const errors: RowError[] = [];
  const rows: ParsedCustomerRow[] = [];
  const seenNames = new Map<string, number>();
  const seenRefs = new Map<string, number>();

  body.forEach((r, i) => {
    const rowNumber = i + 2;
    const name = cellText(r, map.name);
    const trading = cellText(r, map.trading) || null;
    const ref = cellText(r, map.ref) || null;

    if (name.length < 2) {
      errors.push({ rowNumber, column: 'Name', message: 'No customer name on this row.' });
    }

    if (name) {
      const key = normaliseName(name);
      const first = seenNames.get(key);
      if (first !== undefined) {
        errors.push({
          rowNumber,
          column: 'Name',
          message: `“${name}” is already on row ${first} of this file.`,
        });
      } else {
        seenNames.set(key, rowNumber);
      }
    }

    if (ref) {
      const first = seenRefs.get(ref.toLowerCase());
      if (first !== undefined) {
        errors.push({
          rowNumber,
          column: 'Account ref',
          message: `Account ref “${ref}” is already on row ${first} of this file. It has to be unique — leave it blank if the customers share one.`,
        });
      } else {
        seenRefs.set(ref.toLowerCase(), rowNumber);
      }
    }

    rows.push({ rowNumber, name, tradingName: trading, accountRef: ref });
  });

  if (errors.length > 0) {
    errors.sort((a, b) => a.rowNumber - b.rowNumber);
    return {
      ok: false,
      kind: 'errors',
      errors: errors.slice(0, MAX_REPORTED_ERRORS),
      totalErrors: errors.length,
      headers,
      missing: [],
    };
  }

  return { ok: true, rows, headers, notes: [] };
}
