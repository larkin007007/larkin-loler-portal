import 'server-only';
import { deflateRawSync, crc32 } from 'node:zlib';
import type { ColumnDef } from './register-columns';
import type { RegisterRow } from './register-columns';

/**
 * Export the register as CSV or as an .xlsx.
 *
 * WHY NOT A LIBRARY
 * `exceljs` writes a spreadsheet nicely and pulls in 23 MB of dependencies
 * including `fast-xml-parser` at a version with a critical XML-entity advisory
 * (GHSA-m7jm-9gc2-mpf2). Adding a critical advisory to a product whose whole
 * argument is careful handling of statutory records, to write a grid of text
 * and numbers, is a bad trade. This writes the same file in ~150 lines: a
 * SpreadsheetML package is a zip of five small XML documents, and the values
 * here are strings and numbers with no styling.
 *
 * WHAT IT IS NOT
 * No formatting, no formulas, no charts. A row of headings and the rows. That
 * is what "export to Excel" means when the destination is a pivot table or an
 * accountant's inbox.
 */

/* ------------------------------------------------------------------ CSV -- */

/**
 * One CSV cell, quoted only when it has to be.
 *
 * THE TWO THINGS THAT GO WRONG
 *
 *   1. A leading `=`, `+`, `-` or `@` starts a formula in Excel and Sheets —
 *      "CSV injection". A description of `=HYPERLINK(...)` typed into an asset
 *      record would execute on the machine of whoever opened the export. This
 *      is a real attack on a register that accepts free text from a customer's
 *      staff, so a leading formula character is prefixed with an apostrophe.
 *   2. A UTF-8 BOM, added by the caller, so Excel reads `—`, `£` and any
 *      non-ASCII in a description as UTF-8 rather than as the system codepage.
 *      Without it, "£" arrives as "Â£" and looks like a data fault.
 */
export function csvCell(v: string | number | null): string {
  if (v === null || v === undefined) return '';
  let s = typeof v === 'number' ? String(v) : v;

  // A leading apostrophe is Excel's "treat this as text" marker; it is not
  // part of the value and Excel does not show it. Prefix unconditionally when
  // the character could start a formula.
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;

  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function toCsv(columns: ColumnDef[], rows: RegisterRow[]): string {
  const lines: string[] = [];
  lines.push(columns.map((c) => csvCell(c.header)).join(','));

  for (const r of rows) {
    lines.push(columns.map((c) => csvCell(c.value(r))).join(','));
  }

  // CRLF: RFC 4180, and what Excel on Windows expects.
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}

/** One row as a CSV line. Exported so the streamed writer uses the same rule. */
export function csvLine(columns: ColumnDef[], r: RegisterRow): string {
  return columns.map((c) => csvCell(c.value(r))).join(',') + '\r\n';
}

/** The heading row, with the UTF-8 BOM Excel needs to read £ and — correctly. */
export function csvHeaderLine(columns: ColumnDef[]): string {
  return '\uFEFF' + columns.map((c) => csvCell(c.header)).join(',') + '\r\n';
}

/**
 * CSV as a stream.
 *
 * WHY THIS EXISTS
 * Vercel caps a non-streamed function response at 4.5 MB. Measured on the
 * development box: 100,000 assets is 12.3 MB of CSV. Buffering it would not
 * "fail slowly", it would fail with a 500 and a confusing message — and the
 * moment it failed would be the moment somebody needed the file.
 *
 * So the CSV is written a batch at a time into a ReadableStream. There is no
 * row cap tied to the response size any more; the guard that remains is a
 * sanity limit (EXPORT_MAX_ROWS), not a byte limit.
 */
export function csvStream(
  columns: ColumnDef[],
  batches: AsyncIterable<RegisterRow[]>
): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        // BOM first, so Excel reads a £ or a — correctly. See csvCell().
        controller.enqueue(encoder.encode(csvHeaderLine(columns)));

        for await (const rows of batches) {
          let chunk = '';
          for (const r of rows) chunk += csvLine(columns, r);
          controller.enqueue(encoder.encode(chunk));
        }
        controller.close();
      } catch (err) {
        controller.error(err);
      }
    },
  });
}

/* ----------------------------------------------------------------- XLSX -- */

/** Escape text for XML. Excel is strict: a bare & is a corrupt file. */
function xml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    // Control characters are not legal in XML 1.0 at all. A tab or newline in
    // a description survives; the rest is dropped rather than producing a file
    // Excel refuses to open.
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');
}

/** A1-style column reference: 0 -> A, 25 -> Z, 26 -> AA. */
function colRef(i: number): string {
  let s = '';
  let n = i;
  while (n >= 0) {
    s = String.fromCharCode(65 + (n % 26)) + s;
    n = Math.floor(n / 26) - 1;
  }
  return s;
}

/** One worksheet cell. Numbers are numeric so Excel can sum them. */
function sheetCell(
  ref: string,
  v: string | number | null,
  styleIndex?: number
): string {
  const s = styleIndex ? ` s="${styleIndex}"` : '';
  if (v === null || v === undefined) return `<c r="${ref}"${s}/>`;
  if (typeof v === 'number' && Number.isFinite(v)) {
    return `<c r="${ref}"${s}><v>${v}</v></c>`;
  }
  // Inline string (`t="inlineStr"`) rather than a shared-strings table: one
  // fewer part, and there is no repetition to compress in a single export.
  return `<c r="${ref}" t="inlineStr"${s}><is><t xml:space="preserve">${xml(
    String(v)
  )}</t></is></c>`;
}

function sheetXml(columns: ColumnDef[], rows: RegisterRow[]): string {
  const all: (string | number | null)[][] = [
    columns.map((c) => c.header),
    ...rows.map((r) => columns.map((c) => c.value(r))),
  ];

  const widths = columns
    .map(
      (c, i) =>
        // Excel caps a column at 255 characters; this is a nudge for
        // readability, not a measurement.
        `<col min="${i + 1}" max="${i + 1}" width="${Math.min(
          46,
          Math.max(
            10,
            c.header.length + 2,
            ...rows
              .slice(0, 50)
              .map((r) => String(c.value(r) ?? '').length + 2)
          )
        )}" customWidth="1"/>`
    )
    .join('');

  const body = all
    .map((row, r) => {
      const cells = row
        .map((v, i) => sheetCell(`${colRef(i)}${r + 1}`, v, r === 0 ? 1 : 0))
        .join('');
      return `<row r="${r + 1}">${cells}</row>`;
    })
    .join('');

  // A frozen heading row and an autofilter: the two things anyone opening a
  // 200-row sheet reaches for in the first five seconds.
  const lastCol = colRef(Math.max(0, columns.length - 1));
  const lastRow = all.length;
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    `<sheetViews><sheetView workbookViewId="0">` +
    `<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>` +
    `</sheetView></sheetViews>` +
    `<cols>${widths}</cols>` +
    `<sheetData>${body}</sheetData>` +
    `<autoFilter ref="A1:${lastCol}${lastRow}"/>` +
    `</worksheet>`
  );
}

const CONTENT_TYPES =
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
  `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
  `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
  `<Default Extension="xml" ContentType="application/xml"/>` +
  `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
  `<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>` +
  `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
  `</Types>`;

const ROOT_RELS =
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
  `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
  `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
  `</Relationships>`;

const WORKBOOK =
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
  `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ` +
  `xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
  `<sheets><sheet name="Register" sheetId="1" r:id="rId1"/></sheets>` +
  `</workbook>`;

const WORKBOOK_RELS =
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
  `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
  `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>` +
  `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
  `</Relationships>`;

/** Two styles: 0 = normal, 1 = the bold heading row. */
const STYLES =
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
  `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
  `<fonts count="2">` +
  `<font><sz val="11"/><name val="Calibri"/></font>` +
  `<font><b/><sz val="11"/><name val="Calibri"/></font>` +
  `</fonts>` +
  `<fills count="2"><fill><patternFill patternType="none"/></fill>` +
  `<fill><patternFill patternType="gray125"/></fill></fills>` +
  `<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>` +
  `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
  `<cellXfs count="2">` +
  `<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>` +
  `<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>` +
  `</cellXfs>` +
  `<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>` +
  `</styleSheet>`;

/* --------------------------------------------------------------- minimal zip */

/**
 * A zip writer, stored-or-deflated, single volume, no zip64.
 *
 * `.xlsx` is a zip. Writing the container by hand avoids a dependency for the
 * sake of six small entries. Deflate is used where it helps (the sheet XML)
 * and stored where it does not, decided by whichever is smaller — exactly what
 * a normal zip tool does.
 */
type ZipEntry = { name: string; data: Buffer };

function zip(entries: ZipEntry[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;

  for (const e of entries) {
    const nameBuf = Buffer.from(e.name, 'utf8');
    const crc = crc32(e.data) >>> 0;

    const deflated = deflateRawSync(e.data);
    // Stored when compression does not pay — a tiny XML part can grow.
    const useDeflate = deflated.length < e.data.length;
    const body = useDeflate ? deflated : e.data;
    const method = useDeflate ? 8 : 0;

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); // local file header
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(0x0800, 6); // flag: UTF-8 names
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(0, 10); // time — fixed, so the same data makes the same bytes
    local.writeUInt16LE(0x0021, 12); // date — 1980-01-01, the zip epoch
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(e.data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28); // extra length

    locals.push(local, nameBuf, body);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); // central directory header
    central.writeUInt16LE(20, 4); // version made by
    central.writeUInt16LE(20, 6); // version needed
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0x0021, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(e.data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30); // extra
    central.writeUInt16LE(0, 32); // comment
    central.writeUInt16LE(0, 34); // disk number
    central.writeUInt16LE(0, 36); // internal attributes
    central.writeUInt32LE(0, 38); // external attributes
    central.writeUInt32LE(offset, 42); // relative offset of local header

    centrals.push(central, nameBuf);
    offset += local.length + nameBuf.length + body.length;
  }

  const centralBuf = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); // end of central directory
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralBuf.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20); // comment length

  return Buffer.concat([...locals, centralBuf, end]);
}

/** Build the workbook. */
export function toXlsx(columns: ColumnDef[], rows: RegisterRow[]): Buffer {
  return zip([
    { name: '[Content_Types].xml', data: Buffer.from(CONTENT_TYPES, 'utf8') },
    { name: '_rels/.rels', data: Buffer.from(ROOT_RELS, 'utf8') },
    { name: 'xl/workbook.xml', data: Buffer.from(WORKBOOK, 'utf8') },
    { name: 'xl/_rels/workbook.xml.rels', data: Buffer.from(WORKBOOK_RELS, 'utf8') },
    { name: 'xl/styles.xml', data: Buffer.from(STYLES, 'utf8') },
    {
      name: 'xl/worksheets/sheet1.xml',
      data: Buffer.from(sheetXml(columns, rows), 'utf8'),
    },
  ]);
}

/** A filename that survives every filesystem and cannot escape a directory. */
export function exportFilename(
  ext: 'csv' | 'xlsx',
  part?: string | null
): string {
  const stamp = new Date().toISOString().slice(0, 10);
  const safe = (part ?? '')
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return `asset-register${safe ? '-' + safe : ''}-${stamp}.${ext}`;
}
