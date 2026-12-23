import 'server-only';

import { makeKit, A4_W, A4_H, ukSlashDate, gbpDateTime, type Colour } from '@/lib/pdf-kit';
import {
  DECLARATION_STATEMENTS,
  declarationFor,
  type ReportType,
} from '@/lib/reports';

/**
 * THE QC-LARK REPORT FORMS.
 *
 * Larkin, 22 Dec 2026, with four Word documents attached: "New examination
 * types - select report type. We current only have LOLER report type. New ones
 * to be added I.E. FLT, Genie Hoist, TH (Telehandler) Excavator, MEWP : Samples
 * attached to copy - all to be input or tickable during examination."
 *
 * This renders those four forms. They are Larkin's own document-controlled
 * forms (QC-LARK-058 forklift, 061 MEWP, 087 excavator, 092 genie hoist) on A4
 * portrait, and they share one shape:
 *
 *   page 1  heading · client/job/examination block · Details of Equipment ·
 *           DEFECTS table · measurements and dates · DECLARATION · signature
 *   page 2+ the checklist — Ref | Section | Inspection Point | Ref | Tick |
 *           Comments — as many pages as it takes
 *
 * The statutory LOLER form is NOT drawn here: it is src/lib/certificate.ts, and
 * it is a prescribed form that does not vary by machine.
 *
 * WHAT IS DRAWN FROM THE EXAMINATION AND WHAT IS LEFT BLANK
 *
 *   Everything the portal knows goes in: client, dates, equipment, defect text,
 *   the ticks and comments from the examination, the examiner, the signature.
 *   Everything it does not know is left as the blank box the paper form has —
 *   not filled with a placeholder, because a printed form with "N/A" in a box
 *   somebody has to sign is worse than an empty box.
 */

export type CheckAnswer = { tick?: string; comment?: string };
export type ReportChecks = Record<string, CheckAnswer>;

export type ReportFieldValues = Record<string, string | null | undefined>;

export type ReportFormInput = {
  type: ReportType;
  organisationName: string;
  organisationAddress?: string | null;
  customerName: string;
  customerAddress?: string | null;
  assetTag: string;
  assetDescription: string;
  manufacturer?: string | null;
  serialNumber?: string | null;
  swlKg?: number | null;
  yearOfManufacture?: number | null;
  /** The three plant attributes held on the asset (migration 023). They fill
   *  the matching boxes on the machine-specific forms so the examiner does not
   *  retype what the register already knows; an answer typed on the day wins. */
  model?: string | null;
  mastConfiguration?: string | null;
  reachMm?: number | null;
  premisesName?: string | null;
  premisesAddress?: string | null;
  reportNumber?: string | null;
  certificateRef: string;
  examinedAt: Date;
  nextDueAt: Date;
  previousExaminedAt?: Date | null;
  intervalMonths?: number | null;
  result: 'pass' | 'pass_defects' | 'fail';
  defects?: string | null;
  repairRequired?: string | null;
  testsCarriedOut?: string | null;
  /** Answers to the report's own equipment fields, keyed by field key. */
  fields?: ReportFieldValues | null;
  /** The ticks and comments against the checklist, keyed by item reference. */
  checks?: ReportChecks | null;
  examinerName: string;
  examinerRef?: string | null;
  approvedByName: string;
  issuedAt: Date;
  signatureImage?: { bytes: Uint8Array; mime: string } | null;
  certificateLogo?: { bytes: Uint8Array; mime: string } | null;
  leeaLogo?: { bytes: Uint8Array; mime: string } | null;
};

/** The tick marks offered on the capture screen, in the order they print. */
export const TICK_VALUES = ['OK', 'DEFECT', 'N/A'] as const;

/**
 * What a tick prints as.
 *
 * The forms have a narrow Tick column, so the words are the short ones an
 * examiner writes by hand. A tick of DEFECT is deliberately the same word the
 * declaration table uses so the two cannot be read as different opinions.
 */
function tickMark(t: string | undefined): string {
  if (!t) return '';
  const up = t.toUpperCase();
  if (up === 'OK' || up === 'N/A') return up;
  if (up === 'DEFECT') return 'DEFECT';
  return t;
}

/**
 * Draw one of the QC-LARK forms into an open PDF document.
 *
 * The document, fonts and colour helper are handed in from the caller, which
 * owns the PDFDocument: a report is several pages and every one of them belongs
 * to the same handle, and the caller has already embedded the fonts for its own
 * use.
 */
export async function addReportFormPages(args: {
  pdfDoc: {
    addPage: (size?: [number, number]) => unknown;
    setTitle: (t: string) => void;
  };
  font: unknown;
  bold: unknown;
  rgb: (r: number, g: number, b: number) => Colour;
  input: ReportFormInput;
}): Promise<void> {
  const { pdfDoc, font, bold, rgb, input } = args;

  pdfDoc.setTitle(`${input.type.source} — ${input.type.name} — ${input.assetTag}`);

  /* ---- geometry, in points on A4 --------------------------------------- */

  const LEFT = 32;
  const RIGHT = A4_W - 32; // 563.28
  const GRID_W = RIGHT - LEFT;

  const kitFor = (page: unknown) =>
    makeKit({
      doc: pdfDoc as never,
      page: page as never,
      font: font as never,
      bold: bold as never,
      rgb,
      pageH: A4_H,
    });

  /* ====================================================================== *
   * PAGE 1 — the report itself
   * ====================================================================== */

  const page1 = pdfDoc.addPage([A4_W, A4_H]);
  const k = kitFor(page1);
  const { put, wrap, hline, vline, ry, addressLines, cell } = k;

  let y = 42; // cursor: distance from the top of the page

  // --- the two logos, if the tenant has uploaded them -------------------
  //
  // Same rule as the statutory report: the uploaded artwork is the artwork, and
  // the drawn mark is the fallback for a tenant who has not supplied one.
  await k.placeImage(
    input.leeaLogo,
    { x: LEFT, yTop: 26, w: 52, h: 34, valign: 'middle' },
    () => {
      k.page.drawRectangle({
        x: LEFT,
        y: ry(56),
        width: 44,
        height: 26,
        borderWidth: 0.8,
        borderColor: k.ruleCol,
      });
      put('LEEA', LEFT + 22, ry(48), 12, {
        bold: true,
        align: 'center',
        color: rgb(0.05, 0.16, 0.42),
      });
    }
  );

  await k.placeImage(
    input.certificateLogo,
    { x: RIGHT - 118, yTop: 24, w: 118, h: 36, valign: 'middle' },
    () => {
      k.page.drawRectangle({
        x: RIGHT - 118,
        y: ry(56),
        width: 118,
        height: 28,
        color: k.red,
      });
      put(input.organisationName.toUpperCase(), RIGHT - 59, ry(50), 9, {
        bold: true,
        align: 'center',
        color: rgb(1, 1, 1),
        maxW: 112,
      });
    }
  );

  // --- heading -----------------------------------------------------------
  //
  // The form's own sentence, verbatim. It is the sentence that says which
  // regulations the report is made under, so it is theirs not ours.
  {
    const headLines = wrap(input.type.heading, GRID_W, 12, true);
    let hy = 78;
    for (const line of headLines) {
      put(line, A4_W / 2, ry(hy), 12, { bold: true, align: 'center' });
      hy += 14;
    }
    put(
      `${input.type.source} · ${input.organisationName}`,
      A4_W / 2,
      ry(hy + 2),
      7.4,
      { align: 'center', color: rgb(0.35, 0.35, 0.35) }
    );
    y = hy + 16;
  }

  /* ---- block 1: client, job, date, reason ------------------------------
   *
   * Reproduced as the form lays it out: a narrow left column carrying "Name &
   * address of Client:" and "Location or address examined at", and a right hand
   * table of Job Number / Examination Date / Reason for Thorough Examination
   * with a Tick column. The Reason rows are the four statutory reasons; which
   * one is ticked comes from the examination's interval, the same source the
   * statutory report uses, so the two cannot disagree.
   */
  {
    const boxTop = y;
    const leftW = 200;
    const midX = LEFT + leftW; // 232
    const rightX = RIGHT;
    const rowH = 26;

    // --- left column: client and premises ---------------------------
    const clientLines = [
      ...addressLines(input.customerName),
      ...addressLines(input.customerAddress),
    ];
    const premisesRaw =
      (input.premisesAddress ?? '').trim() || '';
    const premisesLines = premisesRaw
      ? addressLines(premisesRaw)
      : addressLines(input.premisesName || '');

    const clientH = Math.max(70, 26 + clientLines.length * 9.5);
    const premisesH = Math.max(70, 26 + premisesLines.length * 9.5);

    cell(
      LEFT,
      midX,
      boxTop,
      boxTop + clientH,
      'Name & address of Client:',
      clientLines,
      { valueSize: 8.6 }
    );
    cell(
      LEFT,
      midX,
      boxTop + clientH,
      boxTop + clientH + premisesH,
      'Location or address examined at (if different):',
      premisesLines,
      { valueSize: 8.6 }
    );

    // --- right: job number, date, reason ---------------------------
    // Job number is the report number this portal generated. On the paper form
    // it is written by hand; here it is the same reference printed on the
    // statutory report, which is what makes the two findable together.
    const jobTop = boxTop;
    const jobH = 22;
    const dateTop = jobTop + jobH;
    const dateH = 22;
    const reasonTop = dateTop + dateH;

    cell(midX, rightX - 46, jobTop, jobTop + jobH, 'Job Number', input.reportNumber || input.certificateRef, {
      valueSize: 9,
      valueBold: true,
    });
    cell(
      midX,
      rightX - 46,
      dateTop,
      dateTop + dateH,
      'Examination Date:',
      ukSlashDate(input.examinedAt),
      { valueSize: 9, valueBold: true }
    );

    const a = input.intervalMonths;
    const reasons: [string, boolean][] = [
      ['After installation or assembly -', false],
      ['In service - within an interval of 6 months', a === 6],
      ['In service - within an interval of 12 months', a === 12],
      ['In accordance with an examination scheme', false],
      ['Exceptional circumstances - (e,g, accident)', a === null],
    ];
    const reasonH = 15;
    const reasonBlockH = reasonH * reasons.length;

    // "Reason for Thorough Examination | Tick" header, then one row each.
    cell(midX, rightX - 46, reasonTop, reasonTop + 18, 'Reason for Thorough Examination', null, {
      labelSize: 7.6,
    });
    cell(rightX - 46, rightX, reasonTop, reasonTop + 18, 'Tick', null, {
      labelSize: 7.6,
      labelCentre: true,
    });

    let rY = reasonTop + 18;
    for (const [label, ticked] of reasons) {
      hline(midX, rightX, rY);
      put(label, midX + 4, ry(rY + 10), 7.4, { maxW: rightX - midX - 58 });
      if (ticked) {
        // Drawn, not typed — the base-14 fonts have no tick glyph.
        k.tick(rightX - 28.6, rY + 2.2, 11);
      }
      rY += reasonH;
    }
    void reasonBlockH;

    // The box is as tall as the taller of its two halves.
    const boxBottom = Math.max(boxTop + clientH + premisesH, rY);
    // Close the right hand block with a rule at the bottom of the box.
    hline(midX, rightX, boxBottom);
    hline(LEFT, RIGHT, boxBottom);

    // Rules for the block.
    hline(LEFT, RIGHT, boxTop);
    hline(LEFT, midX, boxTop + clientH);
    hline(midX, rightX, dateTop);
    hline(midX, rightX, reasonTop);
    vline(LEFT, boxTop, boxBottom);
    vline(RIGHT, boxTop, boxBottom);
    vline(midX, boxTop, boxBottom);
    vline(rightX - 46, reasonTop, boxBottom);

    y = boxBottom + 14;
  }

  /* ---- block 2: Details of Equipment ---------------------------------- */

  put('Details of Equipment', LEFT, ry(y), 10, { bold: true });
  y += 8;

  {
    const fields = input.fields ?? {};
    const eqTop = y;

    // Two rows of labelled cells, as the form has them. The labels are the
    // form's own (QC-LARK-058 has Hours/Mast configuration/Reach, 061 has
    // Drive Unit/Platform Ht/Working Ht) and the values come from the
    // examination, falling back to what the register already knows about the
    // machine so an examiner does not type the serial number twice.
    const fallback: Record<string, string> = {
      make: input.manufacturer ?? '',
      model: input.model ?? '',
      serial: input.serialNumber ?? '',
      manuf_date: input.yearOfManufacture ? String(input.yearOfManufacture) : '',
      description: input.assetDescription,
      swl: input.swlKg ? `${input.swlKg}kg` : '',
      // The 058 form's own extra boxes, from the asset (migration 023).
      mast_config: input.mastConfiguration ?? '',
      reach: input.reachMm ? `${input.reachMm}mm` : '',
    };
    const val = (key: string): string => {
      const v = fields[key];
      if (v !== null && v !== undefined && String(v).trim() !== '') return String(v).trim();
      return fallback[key] ?? '';
    };

    const ef = input.type.equipment;
    const perRow = Math.min(5, Math.max(1, ef.length));
    const rows: (typeof ef)[] = [];
    for (let i = 0; i < ef.length; i += perRow) rows.push(ef.slice(i, i + perRow));

    const rowH = 30;
    for (let ri = 0; ri < rows.length; ri++) {
      // Each row of fields sits below the last — the second row of the form is
      // not printed over the first.
      const rowTop = eqTop + ri * rowH;
      const row = rows[ri];
      const w = GRID_W / row.length;
      for (let i = 0; i < row.length; i++) {
        const f = row[i];
        const x1 = LEFT + w * i;
        vline(x1, rowTop, rowTop + rowH);
        put(f.label, x1 + 4, ry(rowTop + 10), 7.4);
        put(val(f.key), x1 + 4, ry(rowTop + 23), 9, { bold: true, maxW: w - 8 });
      }
      hline(LEFT, RIGHT, rowTop + rowH);
    }
    hline(LEFT, RIGHT, eqTop);
    vline(LEFT, eqTop, eqTop + rows.length * rowH);
    vline(RIGHT, eqTop, eqTop + rows.length * rowH);

    y = eqTop + rows.length * rowH + 14;
  }

  /* ---- block 3: DEFECTS ------------------------------------------------ */

  {
    const dTop = y;
    const defRows = 6;
    const rowH = 18;

    // The form's own long heading, over the whole width.
    const headLines = wrap(
      'DEFECTS: Identification of any part found to have a defect which is or could become a danger to persons and a description of the defect and particulars of any repair, renewal or alteration required to remedy a defect.',
      GRID_W - 8,
      7.6,
      true
    );
    const headH = Math.max(16, headLines.length * 9 + 6);
    let hy = dTop + 10;
    for (const line of headLines) {
      put(line, LEFT + 4, ry(hy), 7.6, { bold: true });
      hy += 9;
    }
    hline(LEFT, RIGHT, dTop);

    // Column headings: Description of Defect | Timescale
    const splitX = LEFT + GRID_W * 0.72;
    const colHeadTop = dTop + headH;
    hline(LEFT, RIGHT, colHeadTop);
    put('Description of Defect', LEFT + 4, ry(colHeadTop + 12), 7.6, { bold: true });
    put('Timescale', splitX + 4, ry(colHeadTop + 12), 7.6, { bold: true });
    hline(LEFT, RIGHT, colHeadTop + 18);

    // The defect the examination recorded goes in the FIRST row — that is where
    // an examiner writes it. The remaining rows are the blank ruled lines the
    // paper form provides for a second and third defect.
    const defectText = (input.defects ?? '').trim();
    const repairText = (input.repairRequired ?? '').trim();

    let rY = colHeadTop + 18;
    const firstLines = [
      ...(defectText && defectText.toUpperCase() !== 'NONE'
        ? wrap(defectText, splitX - LEFT - 8, 8)
        : []),
      ...(repairText && repairText.toUpperCase() !== 'N/A'
        ? wrap(`Action: ${repairText}`, splitX - LEFT - 8, 8)
        : []),
    ];
    const firstH = Math.max(rowH, firstLines.length * 9.5 + 8);
    let ty = rY + 11;
    for (const line of firstLines) {
      put(line, LEFT + 4, ry(ty), 8, { maxW: splitX - LEFT - 8 });
      ty += 9.5;
    }
    if (firstLines.length === 0) {
      // Nothing recorded: print NONE, because the form says to.
      put('NONE', LEFT + 4, ry(rY + 12), 8, { bold: true });
    }
    vline(splitX, colHeadTop + 18, rY + firstH);
    hline(LEFT, RIGHT, rY + firstH);
    rY += firstH;

    for (let i = 1; i < defRows; i++) {
      hline(LEFT, RIGHT, rY + rowH);
      rY += rowH;
    }
    vline(LEFT, dTop, rY);
    vline(RIGHT, dTop, rY);
    vline(splitX, colHeadTop + 18, rY);

    y = rY + 14;
  }

  /* ---- block 4: measurements, wear, previous and next ------------------ */

  {
    const mTop = y;
    const mH = 58;
    hline(LEFT, RIGHT, mTop);
    hline(LEFT, RIGHT, mTop + mH);

    const splitX = LEFT + GRID_W * 0.55;

    // Left: the wear block. The form calls it "Forks:" on three of the four and
    // "Overall:" on the excavator; the two measurements are Dimension and Wear.
    //
    // Label above value, not beside it: the two labels and the two values are
    // four pieces of text in 200pt, and putting them on one line is what made
    // the old layout print "Dimension" through the measurement.
    const wearLabel = input.type.wearBlock === 'overall' ? 'Overall:' : 'Forks:';
    put(wearLabel, LEFT + 4, ry(mTop + 11), 8, { bold: true });
    put('Dimension', LEFT + 4, ry(mTop + 24), 7.4);
    put('Wear', LEFT + 76, ry(mTop + 24), 7.4);
    const f = input.fields ?? {};
    put(String(f.forks_dimension ?? ''), LEFT + 4, ry(mTop + 35), 8.6, {
      bold: true,
      maxW: 66,
    });
    put(String(f.forks_wear ?? ''), LEFT + 76, ry(mTop + 35), 8.6, {
      bold: true,
      maxW: 66,
    });

    // "Other tests performed/Comments:" — the third measurement box on the form.
    put('Other tests performed/Comments:', LEFT + 4, ry(mTop + 52), 7.4);
    const otherTests = String(f.other_tests ?? input.testsCarriedOut ?? '').trim();
    put(otherTests, LEFT + 140, ry(mTop + 52), 8, { bold: true, maxW: splitX - LEFT - 148 });

    // Right: previous examination and next due. Both carry the form's "or
    // hours:" alternative, which is left blank when the register works in dates.
    // The two dates are right-aligned against the right edge of the block: the
    // form's own labels are long, and a value placed at a fixed offset from the
    // label prints through it.
    const dateRight = RIGHT - 4;
    const prevStr = input.previousExaminedAt ? ukSlashDate(input.previousExaminedAt) : '—';
    put('Date of previous examination:', splitX + 4, ry(mTop + 11), 7.4);
    put(prevStr, dateRight, ry(mTop + 11), 8.4, { bold: true, align: 'right' });
    put('or hours:', splitX + 4, ry(mTop + 21), 7.4);
    put(String(f.previous_hours ?? ''), dateRight, ry(mTop + 21), 8.4, {
      bold: true,
      maxW: 60,
      align: 'right',
    });

    put('Latest date for next examination:', splitX + 4, ry(mTop + 38), 7.4);
    put(ukSlashDate(input.nextDueAt), dateRight, ry(mTop + 38), 8.4, {
      bold: true,
      align: 'right',
    });
    put('or hours:', splitX + 4, ry(mTop + 48), 7.4);
    put(String(f.next_hours ?? ''), dateRight, ry(mTop + 48), 8.4, {
      bold: true,
      maxW: 60,
      align: 'right',
    });

    vline(LEFT, mTop, mTop + mH);
    vline(RIGHT, mTop, mTop + mH);
    vline(splitX, mTop, mTop + mH);

    y = mTop + mH + 14;
  }

  /* ---- block 5: DECLARATION and SIGNATURE ------------------------------ */

  {
    const sTop = y;
    const declH = 62;
    hline(LEFT, RIGHT, sTop);
    hline(LEFT, RIGHT, sTop + declH);
    vline(LEFT, sTop, sTop + declH);
    vline(RIGHT, sTop, sTop + declH);

    put('DECLARATION BY THE COMPETENT PERSON', LEFT + 4, ry(sTop + 11), 8, { bold: true });
    put(
      'I hereby declare that the equipment described in this report was thoroughly examined in line with the above.',
      LEFT + 4,
      ry(sTop + 21),
      7.4,
      { maxW: GRID_W - 8 }
    );

    // The three statements, with the one that matches the result ticked. This
    // is the whole point of the declaration block: which of the three the
    // examiner is making must follow from the result, never be typed twice.
    const which = declarationFor(input.result);
    const startY = sTop + 32;
    const boxX = LEFT + 8;
    const BOX = 7;
    // The statement text is drawn on a baseline at `lineY`, so its glyphs
    // occupy roughly lineY-5.2 .. lineY. The box is therefore centred on that:
    // top at lineY-6.2, bottom at lineY+0.8. Previous code put the box top on
    // the baseline, which printed every box floating above its own line of
    // text — the "out of line" Larkin reported on the 058.
    const boxTop = (lineY: number) => lineY - BOX + 0.8;
    for (let i = 0; i < DECLARATION_STATEMENTS.length; i++) {
      const lineY = startY + i * 10;
      const bTop = boxTop(lineY);
      // The tick box.
      k.page.drawRectangle({
        x: boxX,
        y: ry(bTop + BOX),
        width: BOX,
        height: BOX,
        borderWidth: 0.6,
        borderColor: k.ruleCol,
      });
      if (i === which) {
        // Drawn inside the box: tick() lays its strokes from the top of the
        // square it is given, so this sits 1.1pt in and ends 5.7pt in —
        // inside the border.
        k.tick(boxX + 0.95, bTop + 1.1, 5.4);
      }
      put(DECLARATION_STATEMENTS[i], boxX + 12, ry(lineY), 7.4, {
        maxW: GRID_W - 30,
      });
    }

    y = sTop + declH + 14;

    // --- Name | Position | Signature ------------------------------------
    const sigTop = y;
    const sigH = 52;
    const c1 = LEFT + GRID_W * 0.32;
    const c2 = LEFT + GRID_W * 0.62;

    hline(LEFT, RIGHT, sigTop);
    hline(LEFT, RIGHT, sigTop + 16);
    hline(LEFT, RIGHT, sigTop + sigH);
    vline(LEFT, sigTop, sigTop + sigH);
    vline(RIGHT, sigTop, sigTop + sigH);
    vline(c1, sigTop, sigTop + sigH);
    vline(c2, sigTop, sigTop + sigH);

    put('Name', LEFT + 4, ry(sigTop + 11), 7.6);
    put('Position', c1 + 4, ry(sigTop + 11), 7.6);
    put('Signature', c2 + 4, ry(sigTop + 11), 7.6);

    put(input.examinerName, LEFT + 4, ry(sigTop + 30), 9, { bold: true, maxW: c1 - LEFT - 8 });
    put('Authorised Examiner', c1 + 4, ry(sigTop + 30), 9, {
      bold: true,
      maxW: c2 - c1 - 8,
    });

    // The signature image goes in the Signature box, or a ruled line if the
    // signer has not uploaded one — same rule as the statutory report: the only
    // mark that goes in a signature box is one its owner supplied.
    if (input.signatureImage) {
      await k.placeImage(
        input.signatureImage,
        { x: c2 + 6, yTop: sigTop + 18, w: RIGHT - c2 - 12, h: sigH - 20, valign: 'middle' },
        () => {
          k.page.drawLine({
            start: { x: c2 + 8, y: ry(sigTop + 44) },
            end: { x: RIGHT - 8, y: ry(sigTop + 44) },
            thickness: 0.6,
            color: rgb(0.75, 0.75, 0.75),
          });
        }
      );
    } else {
      k.page.drawLine({
        start: { x: c2 + 8, y: ry(sigTop + 44) },
        end: { x: RIGHT - 8, y: ry(sigTop + 44) },
        thickness: 0.6,
        color: rgb(0.75, 0.75, 0.75),
      });
    }

    y = sigTop + sigH + 12;
  }

  /* ---- block 6: MEASUREMENTS AND OTHER EXAMINATIONS -------------------- */

  put('MEASUREMENTS AND OTHER EXAMINATIONS:', LEFT, ry(y), 9, { bold: true });
  y += 8;

  {
    // This is the free-text block at the foot of the form. It carries the
    // examination's own observations and the "Additional Information:" line the
    // checklist table ends with.
    const f = input.fields ?? {};
    const notes = String(f.additional_information ?? '').trim();
    const boxTop = y;
    const lines: string[] = [];
    for (const para of (notes || '').split(/\r?\n/)) {
      if (!para.trim()) {
        lines.push('');
        continue;
      }
      for (const w of wrap(para, GRID_W - 10, 8)) lines.push(w);
    }
    const boxH = Math.max(40, 12 + lines.length * 10);
    hline(LEFT, RIGHT, boxTop);
    hline(LEFT, RIGHT, boxTop + boxH);
    vline(LEFT, boxTop, boxTop + boxH);
    vline(RIGHT, boxTop, boxTop + boxH);
    let ny = boxTop + 12;
    for (const line of lines) {
      put(line, LEFT + 5, ry(ny), 8, { maxW: GRID_W - 10 });
      ny += 10;
    }
    y = boxTop + boxH + 12;
  }

  /* ---- the machine-readable facts, under the form ---------------------- */

  put(
    `Reference ${input.certificateRef}  ·  ${input.type.source}  ·  issued ${gbpDateTime(input.issuedAt)}  ·  asset ${input.assetTag}  ·  examination ${input.assetDescription}`,
    LEFT,
    ry(A4_H - 20),
    6.6,
    { color: rgb(0.35, 0.35, 0.35) }
  );
  put(
    'This certificate is a statutory record: it is not edited or deleted, only superseded.',
    LEFT,
    ry(A4_H - 30),
    6.6,
    { color: rgb(0.35, 0.35, 0.35) }
  );

  /* ====================================================================== *
   * THE CHECKLIST — Ref | Section | Inspection Point | Ref | Tick | Comments
   * ====================================================================== */

  const rows = input.type.checklist;
  if (rows.length === 0) return;

  const checks = input.checks ?? {};

  const COLS = (() => {
    // Measured proportions straight off the Word table: the group ref and the
    // item ref are both narrow, the inspection point takes the most room, tick
    // is a square, and comments takes what is left.
    const wGroupRef = 26;
    const wItemRef = 34;
    const wTick = 42;
    const wComments = 108;
    const wSection = 92;
    const wPoint = GRID_W - wGroupRef - wSection - wItemRef - wTick - wComments;
    return [
      { key: 'groupRef', w: wGroupRef },
      { key: 'section', w: wSection },
      { key: 'point', w: wPoint },
      { key: 'itemRef', w: wItemRef },
      { key: 'tick', w: wTick },
      { key: 'comments', w: wComments },
    ] as const;
  })();

  const colX = (() => {
    const xs: number[] = [];
    let x = LEFT;
    for (const c of COLS) {
      xs.push(x);
      x += c.w;
    }
    return xs;
  })();

  const BODY = 8;
  const PAD = 3;

  let page = page1;
  let kk = k;
  let cy = 0;

  const startPage = (isFirst: boolean) => {
    if (!isFirst) {
      page = pdfDoc.addPage([A4_W, A4_H]) as never;
      kk = kitFor(page);
    }
    const kk2 = kk;
    kk2.put(`${input.type.name} — inspection checklist`, LEFT, kk2.ry(38), 10, {
      bold: true,
    });
    kk2.put(
      `${input.assetTag} · report ${input.reportNumber || input.certificateRef} · ${ukSlashDate(input.examinedAt)} · ${input.type.source}`,
      LEFT,
      kk2.ry(50),
      7.4,
      { color: rgb(0.35, 0.35, 0.35) }
    );

    // Header row.
    const headTop = 58;
    kk2.hline(LEFT, RIGHT, headTop);
    kk2.hline(LEFT, RIGHT, headTop + 15);
    for (let i = 0; i < COLS.length; i++) {
      const label =
        COLS[i].key === 'groupRef'
          ? 'Ref'
          : COLS[i].key === 'section'
            ? 'Section'
            : COLS[i].key === 'point'
              ? 'Inspection Point'
              : COLS[i].key === 'itemRef'
                ? 'Ref'
                : COLS[i].key === 'tick'
                  ? 'Tick'
                  : 'Comments';
      kk2.put(label, colX[i] + PAD, kk2.ry(headTop + 11), 7.6, { bold: true });
    }
    for (const x of colX) kk2.vline(x, headTop, headTop + 15);
    kk2.vline(RIGHT, headTop, headTop + 15);
    cy = headTop + 15;
  };

  // The checklist always opens its own page: page 1 is the signed report, and a
  // tick table printed over the client block would be unreadable.
  startPage(false);

  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const ans = checks[r.itemRef] ?? {};

    // Measure the row: the inspection point and its comment both wrap, so the
    // row is as tall as the taller of the two.
    const pointLines = wrap(r.point, COLS[2].w - PAD * 2, BODY);
    const commentLines = ans.comment
      ? wrap(ans.comment, COLS[5].w - PAD * 2, BODY - 0.6)
      : [''];
    const sectionLines = wrap(r.section, COLS[1].w - PAD * 2, BODY - 0.6);
    const maxLines = Math.max(1, pointLines.length, commentLines.length, sectionLines.length);
    const rowH = maxLines * (BODY + 1.6) + PAD * 2;

    // Page break when the row would fall off the bottom.
    if (cy + rowH > A4_H - 46) {
      // Close the table on this page.
      kk.hline(LEFT, RIGHT, cy);
      kk.vline(LEFT, cy - 0.01, cy);
      startPage(false);
    }

    kk.hline(LEFT, RIGHT, cy + rowH);

    // Text, top-aligned in the row.
    let ty = cy + PAD + BODY;
    for (const line of pointLines) {
      kk.put(line, colX[2] + PAD, kk.ry(ty), BODY, { maxW: COLS[2].w - PAD * 2 });
      ty += BODY + 1.6;
    }
    ty = cy + PAD + BODY - 0.6;
    for (const line of sectionLines) {
      kk.put(line, colX[1] + PAD, kk.ry(ty), BODY - 0.6, {
        maxW: COLS[1].w - PAD * 2,
      });
      ty += BODY + 1.6;
    }
    ty = cy + PAD + BODY - 0.6;
    for (const line of commentLines) {
      if (!line) break;
      kk.put(line, colX[5] + PAD, kk.ry(ty), BODY - 0.6, {
        maxW: COLS[5].w - PAD * 2,
      });
      ty += BODY + 1.6;
    }

    // The two reference columns and the tick.
    kk.put(r.ref, colX[0] + PAD, kk.ry(cy + PAD + BODY), BODY - 0.6);
    kk.put(r.itemRef, colX[3] + PAD, kk.ry(cy + PAD + BODY), BODY - 0.6);

    const mark = tickMark(ans.tick);
    if (mark) {
      const isDefect = mark.toUpperCase() === 'DEFECT';
      kk.put(mark, colX[4] + COLS[4].w / 2, kk.ry(cy + PAD + BODY), isDefect ? 7.4 : 7.8, {
        bold: true,
        align: 'center',
        color: isDefect ? k.red : kk.ink,
      });
    }

    // Column rules for this row.
    for (const x of colX) kk.vline(x, cy, cy + rowH);
    kk.vline(RIGHT, cy, cy + rowH);

    cy += rowH;
  }

  // Close the table.
  kk.hline(LEFT, RIGHT, cy);
  kk.vline(LEFT, 58, cy);
  kk.vline(RIGHT, 58, cy);

  // The form ends its checklist with an "Additional Information:" band. The
  // free text is printed here too, because on the paper this is where an
  // examiner writes it.
  {
    const info = String(input.fields?.additional_information ?? '').trim();
    const lines = info ? wrap(info, GRID_W - 10, BODY) : [];
    const bandH = Math.max(16, 14 + lines.length * 10);
    if (cy + bandH > A4_H - 30) {
      kk.hline(LEFT, RIGHT, cy);
      startPage(false);
    }
    kk.hline(LEFT, RIGHT, cy);
    kk.put('Additional Information:', LEFT + PAD, kk.ry(cy + 10), 7.6, { bold: true });
    let iy = cy + 20;
    for (const line of lines) {
      kk.put(line, LEFT + PAD, kk.ry(iy), BODY, { maxW: GRID_W - 10 });
      iy += 10;
    }
    kk.hline(LEFT, RIGHT, cy + bandH);
    kk.vline(LEFT, cy, cy + bandH);
    kk.vline(RIGHT, cy, cy + bandH);
    put;
  }

  void cell;
  void page;
}
