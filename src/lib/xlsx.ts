import 'server-only';
import { deflateRawSync, inflateRawSync, crc32 } from 'node:zlib';

/**
 * Read and write .xlsx without a dependency.
 *
 * WHY NOT A LIBRARY
 * `exceljs` writes a spreadsheet nicely and pulls in 23 MB of dependencies
 * including `fast-xml-parser` at a version with a critical XML-entity advisory
 * (GHSA-m7jm-9gc2-mpf2). Adding a critical advisory to a product whose whole
 * argument is careful handling of statutory records, to read and write a grid
 * of text and numbers, is a bad trade.
 *
 * An .xlsx is a zip of small XML documents. The writer here has been in the
 * product since the register export (it lives in register-export.ts and this
 * file mirrors its output exactly, so the same file opens in Excel, LibreOffice
 * and openpyxl). The reader is what the import feature needed and is the reason
 * this file exists at all: `exceljs` would have been the only way to read a
 * customer's spreadsheet otherwise.
 *
 * WHAT THIS READS
 * The workbook's first worksheet, as a grid of rows of strings and numbers.
 * That is what an import is. Formulas are read as their cached value, dates as
 * the serial number Excel stores (the import treats dates as plain text and
 * tells the person so — see stampDate() in import-parse.ts). No charts, no
 * styling, no merged cells, no second worksheet.
 */

/* ==========================================================================
   READING
   ========================================================================== */

/** Decode the five XML entities plus numeric references. */
function unescapeXml(s: string): string {
  return s.replace(/&(#x?[0-9a-fA-F]+|amp|lt|gt|quot|apos);/g, (_, g: string) => {
    switch (g) {
      case 'amp':
        return '&';
      case 'lt':
        return '<';
      case 'gt':
        return '>';
      case 'quot':
        return '"';
      case 'apos':
        return "'";
      default: {
        const n = g[1] === 'x' || g[1] === 'X'
          ? parseInt(g.slice(2), 16)
          : parseInt(g.slice(1), 10);
        return Number.isFinite(n) ? String.fromCodePoint(n) : '';
      }
    }
  });
}

/**
 * Pull the entries out of a zip archive, in the order the central directory
 * lists them.
 *
 * Reads the central directory rather than walking local headers from the start:
 * the central directory is the authoritative list, and a file written by Excel
 * may carry data descriptors that make a naive forward walk wrong.
 */
function unzip(buf: Buffer): Map<string, Buffer> {
  const out = new Map<string, Buffer>();

  // End of central directory: scan backwards for the signature. 22 bytes
  // minimum, plus up to 64 kB of optional comment.
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65_536); i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('not a zip archive');

  const count = buf.readUInt16LE(eocd + 10);
  let off = buf.readUInt32LE(eocd + 16);

  for (let n = 0; n < count; n += 1) {
    if (buf.readUInt32LE(off) !== 0x02014b50) break;
    const method = buf.readUInt16LE(off + 10);
    const compSize = buf.readUInt32LE(off + 20);
    const nameLen = buf.readUInt16LE(off + 28);
    const extraLen = buf.readUInt16LE(off + 30);
    const commentLen = buf.readUInt16LE(off + 32);
    const localOff = buf.readUInt32LE(off + 42);
    const name = buf.toString('utf8', off + 46, off + 46 + nameLen);

    // The local header repeats the name and extra lengths, and its extra field
    // is a different length from the central one — so read it, do not assume.
    const lNameLen = buf.readUInt16LE(localOff + 26);
    const lExtraLen = buf.readUInt16LE(localOff + 28);
    const dataStart = localOff + 30 + lNameLen + lExtraLen;
    const raw = buf.subarray(dataStart, dataStart + compSize);

    if (method === 8) out.set(name, inflateRawSync(raw));
    else if (method === 0) out.set(name, Buffer.from(raw));
    // Any other method (bzip2, lzma) is not something Excel writes for these
    // parts; skipping keeps an unexpected entry from killing the whole read.

    off += 46 + nameLen + extraLen + commentLen;
  }

  return out;
}

/** A1-style reference -> zero-based column index. */
function colIndex(ref: string): number {
  const m = /^([A-Za-z]+)/.exec(ref);
  if (!m) return -1;
  let n = 0;
  for (const ch of m[1].toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

/** Text of the shared-strings table, or [] when the workbook has none. */
function sharedStrings(xml: string): string[] {
  const out: string[] = [];
  // Each <si> may hold one <t> or several (rich text runs). The visible value
  // is the concatenation of them.
  const siRe = /<si\b[^>]*>([\s\S]*?)<\/si>/g;
  let m: RegExpExecArray | null;
  while ((m = siRe.exec(xml))) {
    let text = '';
    const tRe = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
    let t: RegExpExecArray | null;
    while ((t = tRe.exec(m[1]))) text += unescapeXml(t[1]);
    out.push(text);
  }
  return out;
}

export type SheetRow = (string | number | null)[];

/** The first worksheet as a rectangular grid. Empty trailing cells are absent. */
function sheetToRows(xml: string, shared: string[]): SheetRow[] {
  const rows: SheetRow[] = [];

  const rowRe = /<row\b([^>]*)>([\s\S]*?)<\/row>|<row\b([^>]*)\/>/g;
  let rm: RegExpExecArray | null;
  while ((rm = rowRe.exec(xml))) {
    const body = rm[2] ?? '';
    const cells: SheetRow = [];

    const cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
    let cm: RegExpExecArray | null;
    let next = 0;
    while ((cm = cellRe.exec(body))) {
      const attrs = cm[1] ?? '';
      const inner = cm[2] ?? '';

      const refM = /\br="([^"]+)"/.exec(attrs);
      const idx = refM ? colIndex(refM[1]) : next;
      if (idx < 0) continue;
      next = idx + 1;

      const typeM = /\bt="([^"]+)"/.exec(attrs);
      const type = typeM?.[1] ?? '';

      let value: string | number | null = null;

      // The <v> element is the value; <is><t> is an inline string.
      const vM = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(inner);
      const isM = /<t\b[^>]*>([\s\S]*?)<\/t>/.exec(inner);

      if (type === 'inlineStr') {
        value = isM ? unescapeXml(isM[1]) : null;
      } else if (type === 's') {
        const i = vM ? parseInt(vM[1], 10) : -1;
        value = i >= 0 && i < shared.length ? shared[i] : null;
      } else if (type === 'str' || type === 'e') {
        // str = a formula's cached string result; e = an error value.
        value = vM ? unescapeXml(vM[1]) : null;
      } else if (type === 'b') {
        value = vM ? (vM[1] === '1' ? 'TRUE' : 'FALSE') : null;
      } else if (vM) {
        const raw = unescapeXml(vM[1]).trim();
        const num = Number(raw);
        // Keep a number as a number so "50000" in an SWL column reads back as
        // 50000, not "50000". Anything that is not a clean number stays text,
        // which is how a leading-zero asset tag survives.
        value = raw !== '' && Number.isFinite(num) && /^-?[0-9]*\.?[0-9]+(e[-+]?\d+)?$/i.test(raw)
          ? num
          : raw;
      }

      while (cells.length < idx) cells.push(null);
      cells[idx] = value;
    }

    rows.push(cells);
  }

  return rows;
}

/**
 * The first worksheet of an .xlsx, as a grid.
 *
 * Throws a readable message for the three ways this fails in practice: not a
 * zip (somebody renamed a .csv), no worksheet (a workbook with only a chart
 * sheet), and an .xls (the old binary format, which is not XML and never will
 * be) — the last one is caught by the zip signature test and told what to do.
 */
export function readXlsx(bytes: Buffer): { name: string; rows: SheetRow[] } {
  if (bytes.length < 4 || bytes.readUInt32LE(0) !== 0x04034b50) {
    // OLE2 compound file: the .xls format Excel has used since 1997.
    if (bytes.length >= 8 && bytes.readUInt32LE(0) === 0xe011cfd0) {
      throw new Error(
        'That is an old .xls workbook, not an .xlsx. Open it in Excel and use File → Save As → Excel Workbook (.xlsx), then upload it again.'
      );
    }
    throw new Error(
      'That file is not a spreadsheet this can read. Download the template and fill that in, or save your file as .xlsx or .csv.'
    );
  }

  const files = unzip(bytes);
  const shared = files.get('xl/sharedStrings.xml');
  const sharedTable = shared ? sharedStrings(shared.toString('utf8')) : [];

  // Find the first worksheet. workbook.xml lists them in order, but the part
  // names are conventionally xl/worksheets/sheet1.xml and taking the
  // alphabetically-first N is wrong once there are ten sheets — so read the
  // order from the workbook when it can be read, and fall back to sheet1.
  let sheetPath = 'xl/worksheets/sheet1.xml';
  const wb = files.get('xl/workbook.xml');
  const wbRels = files.get('xl/_rels/workbook.xml.rels');
  if (wb && wbRels) {
    const first = /<sheet\b[^>]*\br:id="([^"]+)"[^>]*>/.exec(wb.toString('utf8'));
    if (first) {
      const rel = new RegExp(
        `<Relationship\\b[^>]*\\bId="${first[1].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"[^>]*\\bTarget="([^"]+)"`
      ).exec(wbRels.toString('utf8'));
      if (rel) {
        const target = rel[1].replace(/^\/?xl\//, '').replace(/^\.\//, '');
        const candidate = `xl/${target}`;
        if (files.has(candidate)) sheetPath = candidate;
      }
    }
  }

  const sheet = files.get(sheetPath);
  if (!sheet) {
    throw new Error(
      'That workbook has no worksheet with any rows in it. The import reads the first sheet.'
    );
  }

  const nameM = wb ? /<sheet\b[^>]*\bname="([^"]+)"/.exec(wb.toString('utf8')) : null;

  return {
    name: nameM ? unescapeXml(nameM[1]) : 'Sheet1',
    rows: sheetToRows(sheet.toString('utf8'), sharedTable),
  };
}

/* ==========================================================================
   WRITING
   ========================================================================== */

function xml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    // Control characters are not legal in XML 1.0 at all.
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');
}

/** A1-style column reference: 0 -> A, 25 -> Z, 26 -> AA. */
export function colRef(i: number): string {
  let s = '';
  let n = i;
  while (n >= 0) {
    s = String.fromCharCode(65 + (n % 26)) + s;
    n = Math.floor(n / 26) - 1;
  }
  return s;
}

function sheetCell(ref: string, v: string | number | null, styleIndex?: number): string {
  const s = styleIndex ? ` s="${styleIndex}"` : '';
  if (v === null || v === undefined) return `<c r="${ref}"${s}/>`;
  if (typeof v === 'number' && Number.isFinite(v)) {
    return `<c r="${ref}"${s}><v>${v}</v></c>`;
  }
  return `<c r="${ref}" t="inlineStr"${s}><is><t xml:space="preserve">${xml(
    String(v)
  )}</t></is></c>`;
}

export type ZipEntry = { name: string; data: Buffer };

/** A zip writer, stored-or-deflated, single volume, no zip64. */
function zip(entries: ZipEntry[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;

  for (const e of entries) {
    const nameBuf = Buffer.from(e.name, 'utf8');
    const crc = crc32(e.data) >>> 0;
    const deflated = deflateRawSync(e.data);
    const useDeflate = deflated.length < e.data.length;
    const body = useDeflate ? deflated : e.data;
    const method = useDeflate ? 8 : 0;

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0x0021, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(e.data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);

    locals.push(local, nameBuf, body);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0x0021, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(e.data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);

    centrals.push(central, nameBuf);
    offset += local.length + nameBuf.length + body.length;
  }

  const centralBuf = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralBuf.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);

  return Buffer.concat([...locals, centralBuf, end]);
}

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

function escapeSheetName(name: string): string {
  // Excel forbids : \ / ? * [ ] in a sheet name and caps it at 31 characters.
  return xml(name.replace(/[:\\/?*[\]]/g, ' ').slice(0, 31) || 'Sheet1');
}

/**
 * An .xlsx from a grid.
 *
 * Row 1 is the heading row: frozen, bold, and given an autofilter, because
 * these files are always opened to be looked at and filtered. Column widths are
 * nudged from the first fifty rows.
 */
export function toXlsxTable(
  sheetName: string,
  headers: string[],
  rows: (string | number | null)[][]
): Buffer {
  const all = [headers, ...rows];
  const width = Math.max(1, headers.length);

  const widths = headers
    .map(
      (h, i) =>
        `<col min="${i + 1}" max="${i + 1}" width="${Math.min(
          52,
          Math.max(
            10,
            h.length + 2,
            ...rows.slice(0, 50).map((r) => String(r[i] ?? '').length + 2)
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

  const lastCol = colRef(width - 1);
  const sheet =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    `<sheetViews><sheetView workbookViewId="0">` +
    `<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>` +
    `</sheetView></sheetViews>` +
    `<cols>${widths}</cols>` +
    `<sheetData>${body}</sheetData>` +
    `<autoFilter ref="A1:${lastCol}${all.length}"/>` +
    `</worksheet>`;

  const contentTypes =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="xml" ContentType="application/xml"/>` +
    `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
    `<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>` +
    `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
    `</Types>`;

  const rootRels =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
    `</Relationships>`;

  const workbook =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ` +
    `xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
    `<sheets><sheet name="${escapeSheetName(sheetName)}" sheetId="1" r:id="rId1"/></sheets>` +
    `</workbook>`;

  const workbookRels =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>` +
    `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
    `</Relationships>`;

  return zip([
    { name: '[Content_Types].xml', data: Buffer.from(contentTypes, 'utf8') },
    { name: '_rels/.rels', data: Buffer.from(rootRels, 'utf8') },
    { name: 'xl/workbook.xml', data: Buffer.from(workbook, 'utf8') },
    { name: 'xl/_rels/workbook.xml.rels', data: Buffer.from(workbookRels, 'utf8') },
    { name: 'xl/styles.xml', data: Buffer.from(STYLES, 'utf8') },
    { name: 'xl/worksheets/sheet1.xml', data: Buffer.from(sheet, 'utf8') },
  ]);
}

/* ------------------------------------------------------- more than one sheet */

export type SheetSpec = {
  name: string;
  headers: string[];
  rows: (string | number | null)[][];
};

/** Sheet XML for one sheet: frozen heading, autofilter, nudged widths. */
function oneSheetXml(headers: string[], rows: (string | number | null)[][]): string {
  const all = [headers, ...rows];
  const width = Math.max(1, headers.length);

  const widths = headers
    .map(
      (h, i) =>
        `<col min="${i + 1}" max="${i + 1}" width="${Math.min(
          52,
          Math.max(
            10,
            h.length + 2,
            ...rows.slice(0, 50).map((r) => String(r[i] ?? '').length + 2)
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

  const lastCol = colRef(width - 1);
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    `<sheetViews><sheetView workbookViewId="0">` +
    // Only the first sheet gets a frozen pane; a reference list does not need one.
    (all.length > 0
      ? `<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>`
      : '') +
    `</sheetView></sheetViews>` +
    `<cols>${widths}</cols>` +
    `<sheetData>${body}</sheetData>` +
    `<autoFilter ref="A1:${lastCol}${Math.max(1, all.length)}"/>` +
    `</worksheet>`
  );
}

/**
 * A workbook of several sheets.
 *
 * The import template needs two: the sheet you fill in, and a reference list of
 * the customers already on the register (so nobody has to guess a spelling).
 * One sheet could have been done by toXlsxTable(); two needs the same package
 * with an extra worksheet part, an extra content-type override and an extra
 * relationship — about thirty lines, and less than generalising for one caller
 * in a way that makes the single-sheet writer harder to read.
 */
export function toXlsxMulti(sheets: SheetSpec[]): Buffer {
  if (sheets.length === 0) throw new Error('a workbook needs at least one sheet');
  const list = sheets.slice(0, 20);

  const contentTypes =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="xml" ContentType="application/xml"/>` +
    `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
    `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
    list
      .map(
        (_, i) =>
          `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`
      )
      .join('') +
    `</Types>`;

  const rootRels =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
    `</Relationships>`;

  const workbook =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ` +
    `xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
    `<sheets>` +
    list
      .map(
        (sh, i) =>
          `<sheet name="${escapeSheetName(sh.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`
      )
      .join('') +
    `</sheets></workbook>`;

  const workbookRels =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    list
      .map(
        (_, i) =>
          `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`
      )
      .join('') +
    `<Relationship Id="rId${list.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
    `</Relationships>`;

  return zip([
    { name: '[Content_Types].xml', data: Buffer.from(contentTypes, 'utf8') },
    { name: '_rels/.rels', data: Buffer.from(rootRels, 'utf8') },
    { name: 'xl/workbook.xml', data: Buffer.from(workbook, 'utf8') },
    { name: 'xl/_rels/workbook.xml.rels', data: Buffer.from(workbookRels, 'utf8') },
    { name: 'xl/styles.xml', data: Buffer.from(STYLES, 'utf8') },
    ...list.map((sh, i) => ({
      name: `xl/worksheets/sheet${i + 1}.xml`,
      data: Buffer.from(oneSheetXml(sh.headers, sh.rows), 'utf8'),
    })),
  ]);
}
