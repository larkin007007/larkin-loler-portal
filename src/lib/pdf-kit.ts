import 'server-only';

/**
 * THE DRAWING KIT.
 *
 * Everything the two report renderers have in common: the measured primitives
 * that put text inside a box, wrap it, shrink it when the box is too small, and
 * place a tenant's images.
 *
 * WHY THIS IS ONE FILE AND NOT TWO COPIES
 *
 *   Larkin, 22 Dec 2026: "addresses need to be wrapped to fit properly. Comma
 *   denotes new line!" — that fix is in `cell()` below. There are now two
 *   renderers (the statutory Sitecert report in certificate.ts and the four
 *   machine-specific report forms in report-form.ts) and both print addresses in
 *   a box of a fixed size. Two copies of the wrapping rule is how one form gets
 *   the fix and the other keeps the ellipsis. So the box primitive lives here
 *   once.
 *
 * EVERYTHING IS IN POINTS, MEASURED FROM THE TOP OF THE PAGE
 *
 *   pdf-lib draws upward from the bottom-left. Every number in this portal's
 *   report code is a distance from the TOP of the sheet, because that is how a
 *   form is measured off a printout. `ry()` is the only place the flip happens.
 */

export const PAGE_W = 612; // US Letter — the statutory Sitecert form's size
export const PAGE_H = 792;

/** A4 portrait — the size of Larkin's own QC-LARK report forms. */
export const A4_W = 595.28;
export const A4_H = 841.89;

/** dd/mm/yyyy — the form's own date format, and the UK statutory way. */
export function ukSlashDate(d: Date): string {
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

export function gbpDateTime(d: Date): string {
  return new Intl.DateTimeFormat('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Europe/London',
  }).format(d);
}

type Font = {
  widthOfTextAtSize(text: string, size: number): number;
};

// The kit draws on pdf-lib's PDFPage/PDFDocument. Those types are imported
// lazily inside the renderers (pdf-lib is a server-only dependency and a static
// import would pull it into every bundle), so the kit takes the handles as
// `any` and each consumer passes its real page. The surface it uses is small
// and asserted by the tests that render a certificate.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyPage = any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyDoc = any;

/**
 * A colour handle.
 *
 * pdf-lib's `rgb()` returns a framework object we only ever pass straight back
 * to drawText. Taking `unknown` here keeps pdf-lib's type graph out of the
 * consumers of this kit — the caller embeds pdf-lib, this file does not.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Colour = any;

export type Kit = {
  page: AnyPage;
  font: Font;
  bold: Font;
  ink: Colour;
  ruleCol: Colour;
  green: Colour;
  red: Colour;
  ry: (fromTop: number) => number;
  put: (
    s: string,
    x: number,
    y: number,
    size: number,
    opts?: {
      bold?: boolean;
      color?: Colour;
      align?: 'left' | 'center' | 'right';
      maxW?: number;
    }
  ) => void;
  wrap: (s: string, maxW: number, size: number, isBold?: boolean) => string[];
  hline: (x1: number, x2: number, fromTop: number, thickness?: number) => void;
  vline: (x: number, fromTop: number, toTop: number, thickness?: number) => void;
  addressLines: (s: string | null | undefined) => string[];
  /**
   * A tick, drawn as two ruled strokes.
   *
   * NOT the "✓" character: the PDF base-14 fonts are WinAnsi-encoded and have
   * no such glyph, so pdf-lib throws "WinAnsi cannot encode \u2713" and the
   * whole certificate fails to issue. Drawing it is also the more faithful
   * thing — a tick on a paper form is two pen strokes, not a typeface.
   *
   * `x`, `fromTop` are the top-left corner of a square `size` points on a side.
   */
  tick: (x: number, fromTop: number, size: number, colour?: Colour) => void;
  placeImage: (
    img: { bytes: Uint8Array; mime: string } | null | undefined,
    box: { x: number; yTop: number; w: number; h: number; valign?: 'top' | 'middle' | 'bottom' },
    altFallback: () => void
  ) => Promise<void>;
  cell: (
    x1: number,
    x2: number,
    yTop: number,
    yBot: number,
    label: string | null,
    value: string | string[] | null,
    opts?: {
      labelSize?: number;
      valueSize?: number;
      valueBold?: boolean;
      centre?: boolean;
      labelCentre?: boolean;
      pad?: number;
      wrapAtCommas?: boolean;
    }
  ) => void;
};

/**
 * Build the kit against a page.
 *
 * `rgb` is passed in rather than imported so the caller embeds pdf-lib once and
 * both pages of a multi-page report share the same document handle.
 */
export function makeKit(args: {
  doc: AnyDoc;
  page: AnyPage;
  font: Font;
  bold: Font;
  rgb: (r: number, g: number, b: number) => Colour;
  pageH: number;
}): Kit {
  const { doc, page, font, bold, rgb, pageH } = args;

  const ink = rgb(0.06, 0.06, 0.06);
  const ruleCol = rgb(0.25, 0.25, 0.25);
  const green = rgb(0.02, 0.44, 0.02);
  const red = rgb(0.82, 0.0, 0.05);

  const ry = (fromTop: number) => pageH - fromTop;

  const put: Kit['put'] = (s, x, y, size, opts = {}) => {
    const f = opts.bold ? bold : font;
    let str = s;
    if (opts.maxW) {
      // pdf-lib draws one line and clips nothing, so a long value would run out
      // of its box. Shrink, then truncate with an ellipsis — a printed value
      // must not cross a border.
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

  /** Word-wrap to a width, returning the lines. */
  const wrap: Kit['wrap'] = (s, maxW, size, isBold = false) => {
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

  const hline: Kit['hline'] = (x1, x2, fromTop, thickness = 0.8) => {
    page.drawLine({
      start: { x: x1, y: ry(fromTop) },
      end: { x: x2, y: ry(fromTop) },
      thickness,
      color: ruleCol,
    });
  };

  const vline: Kit['vline'] = (x, fromTop, toTop, thickness = 0.8) => {
    page.drawLine({
      start: { x, y: ry(fromTop) },
      end: { x, y: ry(toTop) },
      thickness,
      color: ruleCol,
    });
  };

  /**
   * "Comma denotes new line" — Larkin, 22 Dec 2026.
   *
   * An address typed into one field as "Unit 7, Dockside Estate, Park Road,
   * Barrow-in-Furness, LA14 4TL" is one long line that will not fit a column of
   * the form. The commas are where the author meant the breaks to be, so they
   * become line breaks. Existing newlines are kept as they are, so an address
   * that already has the right shape is untouched.
   *
   * A comma is only turned into a break when there is more text after it: a
   * trailing comma ("Unit 7,") is a typo, not a request for a blank line.
   */
  const addressLines: Kit['addressLines'] = (s) => {
    const raw = (s ?? '').trim();
    if (!raw) return [];
    return raw
      .split(/\r?\n/)
      .flatMap((para) =>
        para
          .split(/,\s*/)
          .map((part) => part.trim())
          .filter(Boolean)
          .map((part, i, arr) => (i < arr.length - 1 ? `${part},` : part))
      );
  };

  const tick: Kit['tick'] = (x, fromTop, size, colour) => {
    // Three points of a tick inside the square: the short down-stroke, then the
    // long up-stroke. The proportions are a hand-written tick, not a glyph.
    const pts: [number, number][] = [
      [x + size * 0.12, fromTop + size * 0.55],
      [x + size * 0.4, fromTop + size * 0.86],
      [x + size * 0.95, fromTop + size * 0.1],
    ];
    page.drawLine({
      start: { x: pts[0][0], y: ry(pts[0][1]) },
      end: { x: pts[1][0], y: ry(pts[1][1]) },
      thickness: Math.max(0.7, size * 0.135),
      color: colour ?? ink,
    });
    page.drawLine({
      start: { x: pts[1][0], y: ry(pts[1][1]) },
      end: { x: pts[2][0], y: ry(pts[2][1]) },
      thickness: Math.max(0.7, size * 0.135),
      color: colour ?? ink,
    });
  };

  /**
   * Embed one of the tenant's own images and fit it, aspect-preserved, inside a
   * box. Returns nothing; calls `altFallback` when there is nothing usable.
   *
   * Every failure here is silent on purpose: a report must still issue if the
   * tenant has not uploaded a logo, or if the file is not a format pdf-lib can
   * embed. Fitting is `contain`, never `cover` — a cropped logo loses the ends
   * of the wordmark.
   */
  const placeImage: Kit['placeImage'] = async (img, box, altFallback) => {
    if (!img || img.bytes.length === 0) {
      altFallback();
      return;
    }

    let embedded: { width: number; height: number } | null = null;
    try {
      embedded =
        img.mime === 'image/png'
          ? await doc.embedPng(img.bytes)
          : await doc.embedJpg(img.bytes);
    } catch {
      embedded = null;
    }
    if (!embedded) {
      altFallback();
      return;
    }

    const iw = embedded.width;
    const ih = embedded.height;
    if (!iw || !ih) {
      altFallback();
      return;
    }

    const scale = Math.min(box.w / iw, box.h / ih);
    const w = iw * scale;
    const h = ih * scale;
    const x = box.x + (box.w - w) / 2;
    const topFromTop =
      box.valign === 'top'
        ? box.yTop
        : box.valign === 'bottom'
          ? box.yTop + (box.h - h)
          : box.yTop + (box.h - h) / 2;

    page.drawImage(embedded, { x, y: ry(topFromTop + h), width: w, height: h });
  };

  /**
   * One box of a form: its label at the top, then the value under it.
   * `value` may be an array to force a line break (addresses, "Asset Serial No:").
   *
   * A value line that is too long for the box is WRAPPED, not shrunk-then-
   * truncated. Larkin, 22 Dec 2026: "addresses need to be wrapped to fit
   * properly. Comma denotes new line!" — an address that ends in an ellipsis is
   * a report that does not say where the machine was. If there are more wrapped
   * lines than the box can hold, the whole block shrinks (to a 60% floor) rather
   * than dropping the last line off the bottom: the box is a fixed size the text
   * has to fit inside, not the other way round.
   */
  const cell: Kit['cell'] = (x1, x2, yTop, yBot, label, value, opts = {}) => {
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
      const raw = Array.isArray(value) ? value : [value];

      const lines: string[] = [];
      for (const line of raw) {
        if (!line) {
          lines.push('');
          continue;
        }
        for (const w of wrap(line, innerW, vs, opts.valueBold ?? false)) {
          lines.push(w);
        }
      }

      const startY = Math.max(yTopCursor + 3, yTop + 18);
      const room = yBot - 2 - startY;
      const need = lines.length * (vs + 1.5) - 1.5;
      let size = vs;
      if (need > room && need > 0) {
        size = Math.max(vs * 0.6, (vs * room) / need);
      }
      const step = size + 1.5;

      let cursor = startY;
      for (const line of lines) {
        if (!line) {
          cursor += step;
          continue;
        }
        if (cursor > yBot - 2) break;
        put(line, opts.centre ? (x1 + x2) / 2 : x1 + pad, ry(cursor), size, {
          bold: opts.valueBold ?? false,
          align: opts.centre ? 'center' : 'left',
        });
        cursor += step;
      }
    }
  };

  return {
    page,
    font,
    bold,
    ink,
    ruleCol,
    green,
    red,
    ry,
    put,
    wrap,
    hline,
    vline,
    addressLines,
    tick,
    placeImage,
    cell,
  };
}
