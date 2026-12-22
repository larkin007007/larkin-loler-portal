import 'server-only';
import { createHash } from 'node:crypto';

/**
 * The report of thorough examination.
 *
 * Spec Ch.15: "A certificate is a PDF that carries the examination result, the
 * examiner, the next due date and a signature reference. It is a statutory
 * record: once issued it is never edited and never deleted, only superseded."
 *
 * Ch.14 rule 1: "Bytes never go in the database." So this renders to a
 * Uint8Array, that byte array is written to the object store, and only its
 * sha256 and byte count are recorded in `documents`.
 *
 * Ch.14 rule 6: "Version, never overwrite." The storage key contains the
 * inspection id, so a re-issued certificate is a new object.
 *
 * ---------------------------------------------------------------------------
 * THE LAYOUT IS COPIED FROM LARKIN'S OWN SITECERT FORM
 *
 * Asked for 21 Dec 2026: "the current cert for 6 and 12 monthly needs to be
 * exact to example provided", with a real issued certificate attached
 * (Cert - 2025-05-01T084946.121.pdf, Larkin Eng Services Limited, report
 * LET010023/1). This file used to render a modern A4 "certificate" of our own
 * design — a coloured result banner, a list of labelled fields, a DEFECTS block.
 * That is not what a LOLER report looks like and not what an HSE inspector, an
 * insurer or a customer's paperwork clerk is expecting to receive.
 *
 * So the geometry below is measured, not invented. The reference page was
 * rendered to a bitmap and every rule detected by pixel scan, giving the grid
 * in points on a US Letter page (612 x 792):
 *
 *   left edge   52.4    right edge  557.0    (width 504.6)
 *   horizontal rules at y = 146.0, 180.0, 259.2, 347.6, 477.8, 512.5,
 *                          536.7, 561.6, 585.8, 619.9, 706.3, 737.0
 *   vertical dividers    = 227.8, 302.4, 382.9, 437.2, 482.4, 191.8, 347.6
 *
 * Those numbers are the whole point: the form is a bordered grid of boxes, in
 * the wording of the Lifting Operations and Lifting Equipment Regulations 1998
 * and the Work at Height Regulations 2005, and the words in the boxes are the
 * regulation's words, not ours.
 *
 * One deliberate departure, instructed by Larkin: the form's "Asset ID Ref:" is
 * populated with this system's ASSET TAG. The register keys on the tag, the
 * label carries the tag, and a certificate that quoted some other identifier
 * would not match the sticker on the machine.
 *
 * ---------------------------------------------------------------------------
 * On PDF/A-2b
 *
 * Ch.15 asks for PDF/A-2b. PDF/A needs an *embedded* font so the file renders
 * identically in 2036, plus an sRGB output intent and XMP metadata declaring
 * the conformance level. This renders a plain PDF 1.7 with the standard
 * Helvetica base-14 fonts, which are not embedded, and writes no
 * `pdfaid:conformance`. A validator run against this file would therefore
 * reject it as PDF/A.
 *
 * That is a deliberate, flagged gap rather than a silent one. The record is
 * durable, self-describing and printable, but if a client's auditor demands a
 * validator pass we add a veraPDF conformance step (either generating through
 * a PDF/A profile engine, or embedding a TTF subset and attaching an sRGB
 * output intent). I would rather say so than ship a file that claims a
 * standard it does not meet.
 */

/** The four answers the form asks about the interval — migration 020's `answers_json`. */
export type ReportAnswers = {
  within_6_months?: 'YES' | 'NO';
  within_12_months?: 'YES' | 'NO';
  exam_scheme?: 'YES' | 'NO';
  exceptional_circumstances?: 'YES' | 'NO';
  first_after_install?: 'YES' | 'NO';
  installed_correctly?: 'YES' | 'NO' | 'N/A';
};

export type CertificateInput = {
  organisationName: string;
  /** The employer's line at the foot of the form, e.g. "Larkin Eng Services Limited, Walney Road, …". */
  organisationAddress?: string | null;
  customerName: string;
  customerAddress?: string | null;
  assetTag: string;
  assetDescription: string;
  manufacturer?: string | null;
  yearOfManufacture?: number | null;
  serialNumber: string | null;
  swlKg: number | null;
  details?: string | null;
  location?: string | null;
  siteName?: string | null;
  siteAddress?: string | null;
  examinationType: string;
  examinedAt: Date;
  nextDueAt: Date;
  /** Date of the previous thorough examination, if any. */
  previousExaminedAt?: Date | null;
  /** The report's own number, e.g. LET010023/1. Falls back to the certificate reference. */
  reportNumber?: string | null;
  /** Drives which of the 6-month / 12-month boxes are ticked. */
  intervalMonths?: number | null;
  reportAnswers?: ReportAnswers | null;
  result: 'pass' | 'pass_defects' | 'fail';
  /** "Identification of any part found to have a defect…" — NONE when clean. */
  defects: string | null;
  /** "Is the above a defect which is not yet but could become a danger…" */
  defectCouldBecomeDanger?: string | null;
  /** "Particulars of any repair, renewal or alteration required…" */
  repairRequired?: string | null;
  /** "Particulars of any tests carried out as part of the examination." */
  testsCarriedOut?: string | null;
  examinerName: string;
  /** LEEA number or other qualification, printed after the name as on the form. */
  examinerRef: string | null;
  certificateRef: string;
  issuedAt: Date;
  approvedByName: string;
};

/* ------------------------------------------------------------------------- *
 * Geometry. Measured off the reference form — see the note at the top.
 * ------------------------------------------------------------------------- */

const PAGE_W = 612; // US Letter, points
const PAGE_H = 792;
const L = 52.4; // left edge of the grid
const R = 557.0; // right edge
const T = 146.0; // top rule of the grid (points from the top of the page)
const B = 737.0; // bottom rule

/** A horizontal rule's y, expressed the way pdf-lib wants it (from the bottom). */
const ry = (fromTop: number) => PAGE_H - fromTop;

/** dd/mm/yyyy — the form's own date format, and the UK statutory way. */
function ukSlashDate(d: Date): string {
  const f = new Intl.DateTimeFormat('en-GB', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    timeZone: 'Europe/London',
  });
  const parts = f.formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return `${get('day')}/${get('month')}/${get('year')}`;
}

function gbpDateTime(d: Date): string {
  return new Intl.DateTimeFormat('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Europe/London',
  }).format(d);
}

/** A stored inspection id is the certificate's identity. */
export function certificateReference(inspectionId: string): string {
  return `EC-${inspectionId.slice(0, 8).toUpperCase()}`;
}

export type RenderedCertificate = {
  bytes: Uint8Array;
  sha256: string;
  filename: string;
  reference: string;
};

type Font = Awaited<
  ReturnType<
    Awaited<ReturnType<typeof import('pdf-lib').PDFDocument.create>>['embedFont']
  >
>;

export async function renderCertificate(
  input: CertificateInput
): Promise<RenderedCertificate> {
  const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib');

  const doc = await PDFDocument.create();
  doc.setTitle(`Report of Thorough Examination — ${input.assetTag}`);
  doc.setAuthor(input.organisationName);
  doc.setSubject(
    `LOLER 1998 regulation 9 thorough examination — ${input.assetTag}`
  );
  doc.setProducer('LOLER Portal');
  doc.setCreator('LOLER Portal');
  doc.setCreationDate(input.issuedAt);
  doc.setModificationDate(input.issuedAt);

  const page = doc.addPage([PAGE_W, PAGE_H]);
  // StandardFonts are the PDF base-14 fonts. They are referenced, not
  // embedded — see the PDF/A note above. Every reader has them, so the layout
  // is stable in practice even though it is not archival-conformant.
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);

  const ink = rgb(0.06, 0.06, 0.06);
  const ruleCol = rgb(0.25, 0.25, 0.25);
  const green = rgb(0.02, 0.44, 0.02);
  const red = rgb(0.82, 0.0, 0.05);

  /* ---- primitives ------------------------------------------------------ */

  type Align = 'left' | 'center' | 'right';

  const put = (
    s: string,
    x: number,
    y: number,
    size: number,
    opts: { bold?: boolean; color?: typeof ink; align?: Align; maxW?: number } = {}
  ) => {
    const f: Font = opts.bold ? bold : font;
    let str = s;
    if (opts.maxW) {
      // pdf-lib draws one line and clips nothing, so a long value would run out
      // of its box. Shrink, then truncate with an ellipsis, the same way the
      // label renderer does — a printed value must not cross a border.
      const w = f.widthOfTextAtSize(str, size);
      if (w > opts.maxW) {
        const size2 = Math.max(size * 0.72, (size * opts.maxW) / w);
        if (f.widthOfTextAtSize(str, size2) <= opts.maxW) {
          size = size2;
        } else {
          let lo = 0;
          let hi = str.length;
          while (lo < hi) {
            const mid = Math.ceil((lo + hi) / 2);
            if (f.widthOfTextAtSize(str.slice(0, mid) + '…', size2) <= opts.maxW) {
              lo = mid;
            } else {
              hi = mid - 1;
            }
          }
          str = str.slice(0, lo).trimEnd() + '…';
          size = size2;
        }
      }
    }
    const w = f.widthOfTextAtSize(str, size);
    const dx = opts.align === 'center' ? -w / 2 : opts.align === 'right' ? -w : 0;
    page.drawText(str, { x: x + dx, y, size, font: f, color: opts.color ?? ink });
  };

  /** Word-wrap to a width, returning the lines. Used for the long question labels. */
  const wrap = (s: string, maxW: number, size: number, isBold = false): string[] => {
    const f = isBold ? bold : font;
    const out: string[] = [];
    for (const para of s.split('\n')) {
      const words = para.split(/\s+/).filter(Boolean);
      let line = '';
      for (const w of words) {
        const attempt = line ? `${line} ${w}` : w;
        if (f.widthOfTextAtSize(attempt, size) > maxW && line) {
          out.push(line);
          line = w;
        } else {
          line = attempt;
        }
      }
      out.push(line);
    }
    return out;
  };

  const hline = (x1: number, x2: number, fromTop: number) => {
    page.drawLine({
      start: { x: x1, y: ry(fromTop) },
      end: { x: x2, y: ry(fromTop) },
      thickness: 0.8,
      color: ruleCol,
    });
  };

  const vline = (x: number, fromTop: number, toTop: number) => {
    page.drawLine({
      start: { x, y: ry(fromTop) },
      end: { x, y: ry(toTop) },
      thickness: 0.8,
      color: ruleCol,
    });
  };

  /**
   * One box of the form: its label at the top, then the value under it.
   * `value` may be an array to force a line break (addresses, "Asset Serial No:").
   */
  const cell = (
    x1: number,
    x2: number,
    yTop: number,
    yBot: number,
    label: string | null,
    value: string | string[] | null,
    opts: {
      labelSize?: number;
      valueSize?: number;
      valueBold?: boolean;
      centre?: boolean;
      labelCentre?: boolean;
      pad?: number;
    } = {}
  ) => {
    const pad = opts.pad ?? 4;
    const ls = opts.labelSize ?? 7.6;
    const vs = opts.valueSize ?? 9.4;
    const innerW = x2 - x1 - pad * 2;
    let yTopCursor = yTop + 10;

    if (label) {
      for (const line of wrap(label, innerW, ls)) {
        put(line, opts.labelCentre ? (x1 + x2) / 2 : x1 + pad, ry(yTopCursor), ls, {
          align: opts.labelCentre ? 'center' : 'left',
          color: ink,
        });
        yTopCursor += ls + 1.6;
      }
    }

    if (value) {
      const lines = Array.isArray(value) ? value : [value];
      let cursor = Math.max(yTopCursor + 3, yTop + 18);
      for (const line of lines) {
        if (!line) {
          cursor += vs + 1.5;
          continue;
        }
        if (cursor > yBot - 2) break;
        put(line, opts.centre ? (x1 + x2) / 2 : x1 + pad, ry(cursor), vs, {
          bold: opts.valueBold ?? false,
          align: opts.centre ? 'center' : 'left',
          maxW: innerW,
        });
        cursor += vs + 1.5;
      }
    }
  };

  /* ---- header ---------------------------------------------------------- */

  // Left: the LEEA Full Member mark. Drawn rather than embedded — a logo asset
  // is a per-tenant thing and this must not fail to render if it is missing.
  page.drawRectangle({
    x: 60,
    y: ry(66),
    width: 56,
    height: 32,
    borderWidth: 0.8,
    borderColor: ruleCol,
  });
  put('LEEA', 88, ry(56), 15, { bold: true, align: 'center', color: rgb(0.05, 0.16, 0.42) });
  put('Full Member', 88, ry(74), 6.4, { align: 'center' });

  // Right: the brand pill, the strapline and the telephone number. On the
  // reference these are a red lozenge containing the company name; here the
  // tenant's own name goes in the pill so a white-label install reads right.
  //
  // The name is fitted to the lozenge rather than clipped: the reference says
  // "LARKIN" because that is the short trading name, and our organisation name
  // is "Larkin Eng Services Limited" — 25 characters. Longest name that still
  // fits gets two lines and the largest size that works, stepping down until it
  // does. A truncated company name on the face of a statutory report reads as a
  // system fault, not as a long name.
  page.drawRectangle({ x: 447, y: ry(42), width: 130, height: 30, color: red });
  const pillW = 122;
  const orgUpper = input.organisationName.toUpperCase();
  let pillSize = 10.5;
  let pillLines = wrap(orgUpper, pillW, pillSize, true);
  while (pillLines.length > 2 && pillSize > 6.5) {
    pillSize -= 0.5;
    pillLines = wrap(orgUpper, pillW, pillSize, true);
  }
  if (pillLines.length > 2) pillLines = [orgUpper];
  {
    // Vertically centre the one or two lines inside the 30pt lozenge.
    const lineH = pillSize + 2;
    const blockH = pillLines.length * lineH;
    let py = ry(27) + blockH / 2 - lineH + pillSize * 0.82;
    for (const line of pillLines) {
      put(line, 512, py, pillSize, {
        bold: true,
        align: 'center',
        color: rgb(1, 1, 1),
        maxW: pillW,
      });
      py -= lineH;
    }
  }
  put('ENGINEERED SOLUTIONS PARTNER', 577, ry(52), 6.4, { align: 'right' });

  // Title and the regulation reference, centred.
  put('Report of Thorough Examination', PAGE_W / 2, ry(102), 20, {
    bold: true,
    align: 'center',
  });
  // The compliance sentence is 165 characters: at 9pt bold it is wider than the
  // page, so it wraps and both lines are centred. Left to itself it runs off the
  // edge and the last words are lost — which on a statutory form is the clause
  // that says which regulations the report is made under.
  {
    const compLines = wrap(
      'This report complies with the requirements of the Lifting Operations and Lifting Equipment Regulations 1998 and the Work at Height Regulations 2005',
      R - L,
      9,
      true
    );
    let cy = 118;
    for (const line of compLines) {
      put(line, PAGE_W / 2, ry(cy), 9, { bold: true, align: 'center' });
      cy += 11;
    }
  }

  /* ---- the grid -------------------------------------------------------- */
  //
  // Horizontal rules, straight off the pixel scan. 146/180 is the date row;
  // 180/259.2 the parties; 259.2/347.6 the equipment; 347.6/477.8 the two
  // question blocks; 477.8..585.8 the four defect-and-test rows; 585.8/619.9
  // the big "IS THIS EQUIPMENT SAFE TO OPERATE?" band; 619.9/706.3 the three
  // signature boxes; 706.3/737 the employer's line.
  for (const y of [T, 180, 259.2, 347.6, 477.8, 512.5, 536.7, 561.6, 585.8, 619.9, 706.3, B]) {
    hline(L, R, y);
  }
  vline(L, T, B);
  vline(R, T, B);

  // vertical dividers, each over the rows it actually spans
  vline(227.8, T, 347.6); // date row, parties, equipment
  vline(382.9, T, 180); // third date box
  vline(302.4, 259.2, 347.6); // SWL | Date of Manufacture
  vline(437.2, 259.2, 347.6); // Date of Manufacture | Previous
  vline(227.8, 347.6, 477.8); // questions | intervals
  // The four defect-and-test rows are THREE columns on the reference form:
  // the question (52.4-321.4), the answer (321.4-482.4) and an empty column
  // (482.4-557) — on the paper form that last column is where a second
  // examiner countersigns a defect. Measured, not guessed: a scan of the
  // reference page finds verticals at exactly 321.4 and 482.4 across
  // 477.8-585.8, and neither of them anywhere else.
  vline(321.4, 477.8, 585.8);
  vline(482.4, 477.8, 619.9);
  vline(191.8, 619.9, 706.3); // name | authenticating
  vline(347.6, 619.9, 706.3); // authenticating | next date

  /* ---- row 1: dates and report number ---------------------------------- */

  const examStr = ukSlashDate(input.examinedAt);

  cell(L, 227.8, T, 180, 'Date of Thorough Examination:', null, { centre: true });
  put(examStr, (L + 227.8) / 2, ry(168), 9.6, { bold: true, align: 'center' });

  // The reference form carries the examined date twice — once as the date of
  // the examination and once as the date of this report. Reproduced as-is:
  // "exact to example provided" means the boxes are where the example has them.
  cell(227.8, 382.9, T, 180, 'Date of Thorough Examination:', null, { centre: true });
  put(examStr, (227.8 + 382.9) / 2, ry(168), 9.6, { bold: true, align: 'center' });

  cell(382.9, R, T, 180, 'Report Number:', null, { centre: true });
  put(input.reportNumber || input.certificateRef, (382.9 + R) / 2, ry(168), 9.6, {
    bold: true,
    align: 'center',
  });

  /* ---- row 2: parties -------------------------------------------------- */

  cell(
    L,
    227.8,
    180,
    259.2,
    'Name and Address of Employer for whom the thorough examination was made:',
    [
      input.customerName,
      ...(input.customerAddress ? input.customerAddress.split('\n') : []),
    ],
    { valueSize: 8.8 }
  );

  const premises =
    input.siteAddress && input.siteAddress.trim()
      ? input.siteAddress.split('\n')
      : [input.siteName || input.location || ''];

  cell(
    227.8,
    R,
    180,
    259.2,
    'Address of premises at which the examination was made:',
    [premises[0] ?? '', ...premises.slice(1)],
    { valueSize: 8.8 }
  );

  /* ---- row 3: the equipment -------------------------------------------- */

  // THE EQUIPMENT BOX — built by hand, not with cell(), because it carries a
  // variable number of lines: the description, the manufacturer, a free-text
  // "details" line, and then the two identification fields. On the reference
  // form the ID fields sit at a fixed height because that asset had a one-line
  // description; a register with a long description, a manufacturer and a
  // details block would print three lines of text on top of them.
  //
  // So the box is laid out as a list of rows, measured, and scaled as ONE BLOCK
  // to fit the height available. That is the only way this stays right for an
  // asset with a two-line description and an asset with none: the rows are
  // stacked from the top of the box, the two ID fields are stacked under them,
  // and if the total is taller than the box the whole thing shrinks.
  {
    const innerW = 227.8 - L - 8;
    const BOX_TOP = 259.2;
    const BOX_BOT = 347.6 - 5;

    put('Description and Identification of the equipment:', L + 4, ry(BOX_TOP + 10), 7.6, {
      maxW: innerW,
    });

    // --- what goes in the box, in order --------------------------------
    type Row = { text: string; size: number; bold: boolean; lh: number };
    const rows: Row[] = [];

    for (const w of wrap(input.assetDescription, innerW, 9.2, true).slice(0, 2)) {
      rows.push({ text: w, size: 9.2, bold: true, lh: 11 });
    }
    if (input.manufacturer?.trim()) {
      for (const w of wrap(input.manufacturer.trim(), innerW, 9.2, true).slice(0, 1)) {
        rows.push({ text: w, size: 9.2, bold: true, lh: 11 });
      }
    }
    if (input.details?.trim()) {
      for (const w of wrap(input.details.trim(), innerW, 8, false).slice(0, 3)) {
        rows.push({ text: w, size: 8, bold: false, lh: 9.5 });
      }
    }

    // --- the two identification fields, always last ---------------------
    rows.push({ text: 'Asset ID Ref:', size: 7.6, bold: false, lh: 11 });
    rows.push({ text: '__TAG__', size: 9.4, bold: true, lh: 11 });
    rows.push({ text: 'Asset Serial No:', size: 7.6, bold: false, lh: 11 });
    rows.push({ text: '__SERIAL__', size: 9.4, bold: true, lh: 11 });

    // --- measure, then scale to fit -------------------------------------
    const wantH = rows.reduce((a, r) => a + r.lh, 0);
    const availH = BOX_BOT - (BOX_TOP + 14);
    const k = wantH > availH ? Math.max(0.66, availH / wantH) : 1;

    let cursor = BOX_TOP + 14 + 8.4 * k; // first baseline
    for (const r of rows) {
      if (cursor - r.size * k > BOX_BOT + 2) break; // never spill past the box
      if (r.text === '__TAG__') {
        // The tag prints beside its label, on the same line as the label was
        // just drawn: the label is the previous row, so reach forward on that
        // baseline rather than starting a new one.
        put(input.assetTag, L + 52, ry(cursor - 11 * k), 9.4 * k, {
          bold: true,
          maxW: innerW - 48,
        });
        continue;
      }
      if (r.text === '__SERIAL__') {
        put(input.serialNumber || '', L + 56, ry(cursor - 11 * k), 9.4 * k, {
          bold: true,
          maxW: innerW - 52,
        });
        continue;
      }
      put(r.text, L + 4, ry(cursor), r.size * k, { bold: r.bold, maxW: innerW });
      cursor += r.lh * k;
    }
  }

  cell(
    227.8,
    302.4,
    259.2,
    347.6,
    'Safe Working Load (Kg):',
    input.swlKg ? `${input.swlKg}kg` : '',
    { centre: true, valueSize: 9.6, valueBold: true }
  );

  cell(
    302.4,
    437.2,
    259.2,
    347.6,
    'Date of Manufacture:',
    input.yearOfManufacture ? String(input.yearOfManufacture) : '',
    { centre: true, labelCentre: true, valueBold: true }
  );

  cell(
    437.2,
    R,
    259.2,
    347.6,
    'Date of Previous Thorough Examination:',
    input.previousExaminedAt ? ukSlashDate(input.previousExaminedAt) : '',
    { centre: true, labelCentre: true, valueBold: true }
  );

  /* ---- row 4: the two question blocks ---------------------------------- */

  // Left: the first-examination questions. These are the form's fixed wording;
  // the answers come from the report itself (report_answers) and default to the
  // ordinary case for a scheduled examination — not the first after install.
  const a = input.reportAnswers ?? {};
  const firstAfter = a.first_after_install ?? 'NO';
  const installed = a.installed_correctly ?? (firstAfter === 'YES' ? 'YES' : 'N/A');

  let qY = 347.6 + 12;
  for (const line of wrap(
    '• Is this the first examination after installation or assembly at a new site or location?',
    165,
    7.6
  )) {
    put(line, L + 4, ry(qY), 7.6);
    qY += 8;
  }
  put(firstAfter, 190, ry(qY + 2), 9.4, { bold: true, align: 'right' });
  qY += 16;
  for (const line of wrap(
    '• If the answer to the above is YES has the equipment been installed correctly?',
    165,
    7.6
  )) {
    put(line, L + 4, ry(qY), 7.6);
    qY += 8;
  }
  put(installed, 190, ry(qY + 2), 9.4, { bold: true, align: 'right' });

  // Right: which interval the examination was carried out within. The typed
  // answer is derived from `interval_months` (THOROUGH_6M = 6, THOROUGH_12M =
  // 12) so the box that is ticked cannot disagree with the next-due date
  // printed at the foot of the same page.
  const within6 = a.within_6_months ?? (input.intervalMonths === 6 ? 'YES' : 'NO');
  const within12 = a.within_12_months ?? (input.intervalMonths === 12 ? 'YES' : 'NO');
  const scheme = a.exam_scheme ?? 'NO';
  const exceptional = a.exceptional_circumstances ?? 'NO';

  put('Was the examination carried out:', 231.8, ry(347.6 + 12), 7.8, { bold: true });
  const intervalRows: [string, 'YES' | 'NO'][] = [
    ['• Within an interval of 6 months?', within6],
    ['• Within an interval of 12 months?', within12],
    ['• In accordance with an examination scheme?', scheme],
    ['• After the occurrence of exceptional circumstances?', exceptional],
  ];
  let iY = 347.6 + 30;
  for (const [q, v] of intervalRows) {
    put(q, 231.8, ry(iY), 7.6, { maxW: 250 });
    put(v, 500, ry(iY), 9.4, { bold: true });
    iY += 20;
  }

  /* ---- rows 5-8: defect, danger, repair, tests -------------------------- */

  const defectRows: [number, number, string, string][] = [
    [
      477.8,
      512.5,
      'Identification of any part found to have a defect which is or could become a danger to persons and a description of the defect: (if none state NONE)',
      input.defects && input.defects.trim() ? input.defects.trim() : 'NONE',
    ],
    [
      512.5,
      536.7,
      'Is the above a defect which is not yet but could become a danger to persons: (If YES state the date by when)',
      input.defectCouldBecomeDanger?.trim() || 'N/A',
    ],
    [
      536.7,
      561.6,
      'Particulars of any repair, renewal or alteration required to remedy the defect identified above:',
      input.repairRequired?.trim() || 'N/A',
    ],
    [
      561.6,
      585.8,
      'Particulars of any tests carried out as part of the examination. (If None, state NONE)',
      input.testsCarriedOut?.trim() || 'NONE',
    ],
  ];

  for (const [yTop, yBot, label, value] of defectRows) {
    const labelW = 321.4 - L - 8;
    const valueW = 482.4 - 321.4 - 8;
    const lines = wrap(label, labelW, 7.4);
    // Vertically centre a multi-line label in its box.
    const blockH = lines.length * 8.2;
    let ty = yTop + (yBot - yTop - blockH) / 2 + 7;
    for (const line of lines) {
      put(line, L + 4, ry(ty), 7.4, { maxW: labelW });
      ty += 8.2;
    }
    // The value can be free text several lines long; wrap it into the value box.
    const vlines = wrap(value, valueW, 8.6, true);
    let vy = yTop + (yBot - yTop - vlines.length * 9.6) / 2 + 7;
    for (const line of vlines) {
      put(line, 325.4, ry(vy), 8.6, { bold: true, maxW: valueW });
      vy += 9.6;
    }
  }

  /* ---- row 9: safe to operate? ----------------------------------------- */

  put('IS THIS EQUIPMENT SAFE TO OPERATE?', L + 6, ry(607), 13, { bold: true });

  // A pass with defects is still "YES" on this form — the defects are recorded
  // above and the question is whether the equipment may be operated. Only a
  // fail is a NO.
  const safe = input.result === 'fail' ? 'NO' : 'YES';
  page.drawRectangle({
    x: 357.4,
    y: ry(619.9),
    width: R - 357.4,
    height: 619.9 - 585.8,
    color: safe === 'YES' ? green : rgb(0.7, 0.05, 0.05),
  });
  put(safe, (357.4 + R) / 2, ry(609), 14, { bold: true, align: 'center' });

  /* ---- row 10: the three signature boxes -------------------------------- */

  cell(
    L,
    191.8,
    619.9,
    706.3,
    'Name & Qualifications of person making this report:',
    [`${input.examinerName}${input.examinerRef ? `-${input.examinerRef}` : ''}`],
    { centre: true, valueSize: 9.4, valueBold: true }
  );

  const auth = 'Name of person authenticating this report:';
  cell(191.8, 347.6, 619.9, 706.3, auth, null, { labelSize: 7.2 });
  // The authenticating box is divided again: name above, signature below.
  hline(191.8, 347.6, 671.6);
  put(input.approvedByName, 196, ry(619.9 + 26), 9.4, { bold: true, maxW: 148 });
  put('Signature:', 196, ry(671.6 + 12), 7.6);
  // The signature itself is the approving administrator's act, recorded in
  // inspection_reviews and the audit trail. This box is left for the wet
  // signature on the printed copy — drawing a script mark here would be
  // asserting someone signed something they did not.
  page.drawLine({
    start: { x: 240, y: ry(700) },
    end: { x: 342, y: ry(700) },
    thickness: 0.6,
    color: rgb(0.75, 0.75, 0.75),
  });

  cell(
    347.6,
    R,
    619.9,
    706.3,
    'Latest date by which next thorough examination must be carried out:',
    ukSlashDate(input.nextDueAt),
    { centre: true, valueSize: 10, valueBold: true }
  );

  /* ---- row 11: the employer's line -------------------------------------- */

  put(
    'Name and address of employer or persons making and authenticating this report:',
    L + 4,
    ry(706.3 + 10),
    7.4
  );

  // Assembled from the organisation's registered address, with the tenant able
  // to set their own line in organisations.certificate_footer_json.
  const footer =
    input.organisationAddress?.trim() ||
    `${input.organisationName}, United Kingdom`;
  put(footer, L + 4, ry(706.3 + 23), 9.4, { bold: true, maxW: R - L - 8 });

  /* ---- the machine-readable facts, below the form ----------------------- */

  // The form itself carries no reference, no issue time and no way to tell a
  // superseded copy from the live one. That line goes under the grid, small,
  // where it cannot be mistaken for part of the statutory return.
  put(
    `Reference ${input.certificateRef}  ·  issued ${gbpDateTime(input.issuedAt)}  ·  asset ${input.assetTag}  ·  examination ${input.examinationType}`,
    L,
    ry(752),
    7,
    { color: rgb(0.35, 0.35, 0.35) }
  );
  put(
    'This certificate is a statutory record: it is not edited or deleted, only superseded.',
    L,
    ry(762),
    7,
    { color: rgb(0.35, 0.35, 0.35) }
  );

  const bytes = await doc.save();
  const sha256 = createHash('sha256').update(bytes).digest('hex');

  const safeTag = input.assetTag.replace(/[^a-zA-Z0-9._-]/g, '_');
  const ref = (input.reportNumber || input.certificateRef).replace(/[^a-zA-Z0-9._-]/g, '_');
  return {
    bytes,
    sha256,
    filename: `certificate-${safeTag}-${ref}.pdf`,
    reference: input.certificateRef,
  };
}
