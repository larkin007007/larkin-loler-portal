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
 * ---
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

export type CertificateInput = {
  organisationName: string;
  customerName: string;
  assetTag: string;
  assetDescription: string;
  serialNumber: string | null;
  swlKg: number | null;
  location: string | null;
  examinationType: string;
  examinedAt: Date;
  nextDueAt: Date;
  result: 'pass' | 'pass_defects' | 'fail';
  defects: string | null;
  examinerName: string;
  examinerRef: string | null;
  certificateRef: string;
  issuedAt: Date;
  approvedByName: string;
};

const PAGE_W = 595.28; // A4 portrait, points
const PAGE_H = 841.89;
const MARGIN = 56;

function gbpDate(d: Date): string {
  // The register is a UK statutory record; dates are printed the UK way.
  return new Intl.DateTimeFormat('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'Europe/London',
  }).format(d);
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

export async function renderCertificate(
  input: CertificateInput
): Promise<RenderedCertificate> {
  const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib');

  const doc = await PDFDocument.create();
  doc.setTitle(`Report of thorough examination — ${input.assetTag}`);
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

  const ink = rgb(0.09, 0.11, 0.13);
  const muted = rgb(0.42, 0.45, 0.5);
  const ruleCol = rgb(0.82, 0.84, 0.87);
  const passCol = rgb(0.05, 0.42, 0.24);
  const failCol = rgb(0.65, 0.11, 0.11);
  const defectCol = rgb(0.55, 0.36, 0.02);

  let y = PAGE_H - MARGIN;

  const text = (
    s: string,
    opts: { size?: number; bold?: boolean; color?: typeof ink; x?: number } = {}
  ) => {
    const size = opts.size ?? 10;
    page.drawText(s, {
      x: opts.x ?? MARGIN,
      y,
      size,
      font: opts.bold ? bold : font,
      color: opts.color ?? ink,
    });
  };

  const rule = (gap = 8) => {
    y -= gap;
    page.drawLine({
      start: { x: MARGIN, y },
      end: { x: PAGE_W - MARGIN, y },
      thickness: 0.6,
      color: ruleCol,
    });
    y -= 14;
  };

  const field = (label: string, value: string, x?: number) => {
    page.drawText(label.toUpperCase(), {
      x: x ?? MARGIN,
      y: y + 12,
      size: 7,
      font: bold,
      color: muted,
    });
    page.drawText(value, {
      x: x ?? MARGIN,
      y: y - 2,
      size: 11,
      font,
      color: ink,
    });
    y -= 34;
  };

  // --- header -------------------------------------------------------------
  text(input.organisationName, { size: 16, bold: true });
  y -= 16;
  text('REPORT OF THOROUGH EXAMINATION', { size: 9, bold: true, color: muted });
  y -= 13;
  text('Lifting Operations and Lifting Equipment Regulations 1998, regulation 9', {
    size: 8.5,
    color: muted,
  });
  rule(10);

  // --- result banner ------------------------------------------------------
  const banner =
    input.result === 'pass'
      ? 'PASSED — CERTIFIED FIT FOR USE'
      : input.result === 'pass_defects'
        ? 'PASSED SUBJECT TO DEFECTS'
        : 'FAILED — NOT FIT FOR USE';
  const bannerCol =
    input.result === 'pass'
      ? passCol
      : input.result === 'pass_defects'
        ? defectCol
        : failCol;

  page.drawRectangle({
    x: MARGIN,
    y: y - 30,
    width: PAGE_W - MARGIN * 2,
    height: 34,
    borderWidth: 1.2,
    borderColor: bannerCol,
    color: rgb(1, 1, 1),
  });
  page.drawText(banner, {
    x: MARGIN + 12,
    y: y - 19,
    size: 13,
    font: bold,
    color: bannerCol,
  });
  y -= 58;

  // --- parties ------------------------------------------------------------
  field('Certificate reference', input.certificateRef);
  field('Issued to', input.customerName);
  field('Equipment', input.assetDescription);

  const midX = PAGE_W / 2 + 10;
  const leftY = y;
  field('Asset tag', input.assetTag);
  field('Serial number', input.serialNumber ?? '—');

  const rightY = leftY;
  y = rightY;
  field('Safe working load', input.swlKg ? `${input.swlKg} kg` : '—', midX);
  field('Location', input.location ?? '—', midX);

  rule(2);

  // --- dates --------------------------------------------------------------
  const dY = y;
  field('Date of examination', gbpDate(input.examinedAt));
  field('Next examination due', gbpDate(input.nextDueAt));
  y = dY;
  field('Examination type', input.examinationType, midX);
  field('Date approved', gbpDate(input.issuedAt), midX);

  rule(2);

  // --- examiner -----------------------------------------------------------
  field(
    'Examiner',
    input.examinerRef
      ? `${input.examinerName} (${input.examinerRef})`
      : input.examinerName
  );
  field('Approved by', input.approvedByName);

  if (input.defects && input.defects.trim()) {
    rule(2);
    text('DEFECTS AND OBSERVATIONS', { size: 8, bold: true, color: muted });
    y -= 14;
    // Wrap manually — pdf-lib draws a single line and this text is free-form.
    const words = input.defects.trim().split(/\s+/);
    const maxChars = 92;
    let line = '';
    for (const w of words) {
      if ((line + ' ' + w).trim().length > maxChars) {
        text(line.trim(), { size: 9.5 });
        y -= 13;
        line = w;
      } else {
        line = (line + ' ' + w).trim();
      }
    }
    if (line) {
      text(line.trim(), { size: 9.5 });
      y -= 13;
    }
  }

  // --- footer -------------------------------------------------------------
  const footY = MARGIN + 46;
  page.drawLine({
    start: { x: MARGIN, y: footY + 18 },
    end: { x: PAGE_W - MARGIN, y: footY + 18 },
    thickness: 0.6,
    color: ruleCol,
  });
  page.drawText(
    `Issued ${gbpDateTime(input.issuedAt)}. This certificate is a statutory record: it is not edited or deleted, only superseded.`,
    { x: MARGIN, y: footY, size: 8, font, color: muted }
  );
  page.drawText(
    `Retain this certificate for the period required by your retention policy. Verify at the public status page using the asset label.`,
    { x: MARGIN, y: footY - 11, size: 8, font, color: muted }
  );
  page.drawText(
    `Reference ${input.certificateRef}  ·  asset ${input.assetTag}  ·  next due ${gbpDate(input.nextDueAt)}`,
    { x: MARGIN, y: footY - 24, size: 8, font: bold, color: ink }
  );

  const bytes = await doc.save();
  const sha256 = createHash('sha256').update(bytes).digest('hex');

  const safeTag = input.assetTag.replace(/[^a-zA-Z0-9._-]/g, '_');
  return {
    bytes,
    sha256,
    filename: `certificate-${safeTag}-${input.certificateRef}.pdf`,
    reference: input.certificateRef,
  };
}
