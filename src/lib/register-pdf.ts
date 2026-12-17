import 'server-only';
import type { ColumnDef, RegisterRow } from './register-columns';
import { formatDate, statusWord } from './register-columns';

/**
 * The printed register — an A4 landscape sheet of whatever is selected.
 *
 * WHY A LIST IS PRINTED AT ALL
 * Spec Ch.11 is explicit that this industry is still paper-based, and that
 * anything printed is read by "an HSE inspector who has never heard of the
 * software". A register printed for a site visit, a customer meeting or an
 * audit is a working document: it gets written on.
 *
 * So the sheet is built for a pen: landscape (twelve columns do not fit in
 * portrait), one heading row per page, and a footer on every page saying which
 * register it is, when it was printed, and "page 2 of 5". A loose sheet with no
 * page number is a sheet that gets mixed up with another one.
 *
 * Deliberately plain: Helvetica, black ink on white. Ch.11 again —
 * "never colour-dependent. Grayscale printing is the norm in this industry."
 * The status is a word, as it is everywhere else in this system.
 */

const PAGE_W = 842; // A4 landscape, in PDF points (297mm)
const PAGE_H = 595; // 210mm
const MARGIN = 28;
const FOOTER_H = 26;
const HEADER_H = 34;

/** Helvetica cannot draw these; pdf-lib throws rather than substituting. */
function pdfSafe(s: string): string {
  return s
    // A character outside Latin-1 will throw in drawText. Replace rather than
    // silently dropping the rest of the string.
    .replace(/[^\u0000-\u00FF]/g, '?')
    .replace(/[\r\n\t]+/g, ' ');
}

/** Truncate to a width in points, at a given font size, with an ellipsis. */
function fit(text: string, width: number, size: number): string {
  // Helvetica averages ~0.5em per character. A definite over-long string is
  // the real case (a 200-character description), so this is a cheap estimate
  // rather than a measurement — but it errs short, which is the safe side.
  const maxChars = Math.floor(width / (size * 0.5));
  if (text.length <= maxChars) return text;
  if (maxChars <= 1) return '';
  return text.slice(0, maxChars - 1).trimEnd() + '…';
}

export type RegisterPdfInput = {
  columns: ColumnDef[];
  rows: RegisterRow[];
  organisationName: string;
  /** the filter, in words, so a printed page says what it is a subset of */
  filterSummary: string | null;
  title: string;
};

export async function renderRegisterPdf(
  input: RegisterPdfInput
): Promise<Uint8Array> {
  const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib');

  const doc = await PDFDocument.create();
  doc.setTitle(input.title);
  doc.setAuthor(input.organisationName);
  doc.setProducer('LOLER Portal');
  doc.setCreator('LOLER Portal');
  doc.setCreationDate(new Date());

  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);

  const ink = rgb(0.09, 0.11, 0.13);
  const muted = rgb(0.42, 0.45, 0.5);
  const rule = rgb(0.78, 0.8, 0.83);

  // Which columns actually print. `photo` is skipped — a photograph in a
  // register sheet is a grey blob at this size and it is not what the sheet is
  // for. The caller passes the view, so the sheet matches the screen.
  const cols = input.columns.filter((c) => c.key !== 'photo');
  const totalWidth = cols.reduce((n, c) => n + c.pdfWidth, 0);
  const usable = PAGE_W - MARGIN * 2;
  // Scale the column widths to the page rather than overflowing: the widths in
  // register-columns.ts are proportions, not a layout.
  const scale = usable / totalWidth;

  const rowH = 15;
  const headerRowH = 18;
  const bodyTop = PAGE_H - MARGIN - HEADER_H - 20;

  const printedAt = new Date().toUTCString().replace(/ GMT$/, ' UTC');

  // Lay the rows out first, so the page count is known before anything is
  // drawn and "page 2 of 5" is right on the first page.
  const perPage: RegisterRow[][] = [];
  let current: RegisterRow[] = [];
  let used = 0;
  for (const r of input.rows) {
    if (used + rowH > bodyTop - rowH) {
      perPage.push(current);
      current = [];
      used = 0;
    }
    current.push(r);
    used += rowH;
  }
  // Always at least one page: a filter with no results still prints a sheet
  // saying so, rather than a zero-page document the reader cannot open.
  if (current.length > 0 || perPage.length === 0) perPage.push(current);

  const totalPages = perPage.length;

  perPage.forEach((pageRows, pageIndex) => {
    const page = doc.addPage([PAGE_W, PAGE_H]);
    let y = PAGE_H - MARGIN;

    // ---- page heading ----------------------------------------------------
    page.drawText(pdfSafe(input.title), {
      x: MARGIN,
      y: y - 12,
      size: 13,
      font: bold,
      color: ink,
    });
    page.drawText(
      pdfSafe(
        `${input.organisationName} — printed ${printedAt}` +
          (input.filterSummary ? ` — ${input.filterSummary}` : '')
      ),
      { x: MARGIN + 230, y: y - 11, size: 7.5, font, color: muted }
    );
    y -= HEADER_H - 4;

    // A rule under the heading. Ch.11: the sheet has to look deliberate.
    page.drawLine({
      start: { x: MARGIN, y },
      end: { x: PAGE_W - MARGIN, y },
      thickness: 0.8,
      color: rule,
    });
    y -= 6;

    // ---- column headings -------------------------------------------------
    let x = MARGIN;
    page.drawRectangle({
      x: MARGIN,
      y: y - headerRowH + 4,
      width: usable,
      height: headerRowH,
      color: rgb(0.955, 0.96, 0.97),
    });
    for (const c of cols) {
      const w = c.pdfWidth * scale;
      page.drawText(pdfSafe(fit(c.header.toUpperCase(), w - 6, 6.5)), {
        x: x + 2,
        y: y - headerRowH + 10,
        size: 6.5,
        font: bold,
        color: muted,
      });
      x += w;
    }
    y -= headerRowH;

    // ---- rows ------------------------------------------------------------
    for (const r of pageRows) {
      let cx = MARGIN;
      for (const c of cols) {
        const w = c.pdfWidth * scale;
        // Status prints as the word. Ch.11: "encode outcome in a word."
        const raw =
          c.key === 'status'
            ? statusWord(r.status)
            : c.kind === 'date'
              ? formatDate(c.value(r) as string | null)
              : (c.value(r) ?? '');
        const text = fit(String(raw === null ? '—' : raw), w - 6, 7.5);

        page.drawText(pdfSafe(text), {
          x: cx + 2,
          y: y - 11,
          size: 7.5,
          font,
          color: ink,
        });
        cx += w;
      }
      y -= rowH;
      page.drawLine({
        start: { x: MARGIN, y: y + 1.5 },
        end: { x: PAGE_W - MARGIN, y: y + 1.5 },
        thickness: 0.25,
        color: rgb(0.9, 0.91, 0.93),
      });
    }

    if (pageRows.length === 0) {
      page.drawText('No assets match this selection.', {
        x: MARGIN + 2,
        y: y - 14,
        size: 8,
        font,
        color: muted,
      });
    }

    // ---- footer ----------------------------------------------------------
    page.drawLine({
      start: { x: MARGIN, y: MARGIN + FOOTER_H - 12 },
      end: { x: PAGE_W - MARGIN, y: MARGIN + FOOTER_H - 12 },
      thickness: 0.4,
      color: rule,
    });
    page.drawText(
      pdfSafe(`${input.rows.length} asset${input.rows.length === 1 ? '' : 's'} listed`),
      { x: MARGIN, y: MARGIN, size: 7, font, color: muted }
    );
    page.drawText(`Page ${pageIndex + 1} of ${totalPages}`, {
      x: PAGE_W - MARGIN - 60,
      y: MARGIN,
      size: 7,
      font,
      color: muted,
    });
  });

  return doc.save();
}
