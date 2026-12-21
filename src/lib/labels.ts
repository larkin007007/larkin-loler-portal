import 'server-only';
import { headers } from 'next/headers';
import { withTenant, type TenantContext } from './db';

/**
 * Label rendering — the QR code and the human-readable short code.
 *
 * Spec Ch.11, the QR / NFC label:
 *   QR          the full dynamic URL, short and stable. Minimum 20mm square,
 *               error correction level M or higher so a scuffed label still
 *               scans.
 *   Short code  printed beside the QR in large monospace, formatted in groups,
 *               so it can be typed when the sticker is damaged. "This is not
 *               optional; labels fail constantly."
 *   Asset tag   the customer's own reference, prominent.
 *
 * Nothing here touches the database. It takes a token and returns pixels and
 * text, so the same code serves the on-screen sheet, a print, and (later) the
 * programmed payload for an NFC tag, which is simply the same URL.
 */

/**
 * The public status URL for a token.
 *
 * The base is passed in rather than read from the environment because the
 * correct base depends on where the label will be scanned from: the preview
 * host during testing, the live domain in production. Spec Ch.11 calls the
 * URL "the full dynamic URL, short and stable — never a file path, never a
 * sequential ID", and `/a/<token>` is exactly that.
 */
export function publicUrl(base: string, token: string): string {
  return `${base.replace(/\/+$/, '')}/a/${token}`;
}

/**
 * The human-readable short code.
 *
 * The user said "short code format anything", so this takes the first 12 hex
 * characters of the token — 48 bits, still not guessable — and groups them for
 * reading aloud: `7F3Q-9RTK-2M`. Upper-case because it is typed by a person
 * off a dirty label, and dashes every 4 because that is how people read
 * groups of characters back without losing their place.
 *
 * It is derived from the token rather than stored, so there is no second value
 * that can fall out of step, and rotating the token rotates the short code with
 * it.
 */
export function shortCode(token: string): string {
  const raw = token.replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 12);
  return raw.replace(/(.{4})(?=.)/g, '$1-');
}

/** Error correction level M — spec Ch.11's floor for a scuffed label. */
export const QR_ERROR_CORRECTION = 'M' as const;

/**
 * Render a QR code as a data URL, for an <img> in the label sheet.
 *
 * `margin: 1` gives the quiet zone the spec's 20mm minimum assumes; without it
 * a scanner held at an angle reads nothing. The module size is left to the CSS
 * so one SVG serves every label size on the sheet.
 */
export async function qrDataUrl(url: string): Promise<string> {
  const QR = await import('qrcode');
  return QR.default.toDataURL(url, {
    errorCorrectionLevel: QR_ERROR_CORRECTION,
    margin: 1,
    width: 320,
    type: 'image/png',
  });
}

/**
 * Render a QR code as SVG markup.
 *
 * SVG is preferred for print: it stays sharp at any label size, and an A4
 * sheet of 48 labels does not carry 48 raster images.
 */
export async function qrSvg(url: string): Promise<string> {
  const QR = await import('qrcode');
  return QR.default.toString(url, {
    errorCorrectionLevel: QR_ERROR_CORRECTION,
    margin: 1,
    type: 'svg',
  });
}

/**
 * THE PHYSICAL LABEL — 50 × 30 mm, landscape.
 *
 * Asked for by Larkin, 18 Dec 2026: "I want each label to be on a landscape
 * 50x30mm ... QR Code, typed Weblink, Asset Tag & Description. With a quick
 * print function for each. I am using Nelko PM220 printer."
 *
 * THE DIMENSIONS ARE THE POINT
 *
 *   A printed label is not a web page. 50 × 30 mm is 5 × 3 cm of paper and the
 *   printer driver will not scale it: what is measured here is what comes out of
 *   the PM220. So every size below is in MILLIMETRES and every element is
 *   positioned, not flowed. There is no "it grows if it needs to": it cannot.
 *
 *   50 × 30 is a ratio of 5:3, so the <svg> carries a viewBox of 500 × 300 and
 *   each unit is 0.1 mm. That keeps the numbers readable (a 240-wide QR box is
 *   24 mm) while staying exact.
 *
 * WHY ONE SVG AND NOT HTML/CSS
 *
 *   Two reasons, and both are the shop-floor reason:
 *
 *     1. Browsers do not print CSS boxes at true millimetre size reliably. The
 *        page's own DPI scaling, the browser's print margins and the printer
 *        driver's own fit-to-page all intervene. An SVG with a width/height in
 *        mm at the root prints at the size it says it is.
 *     2. It is a file. `?format=png` is a server-rendered PNG of the same
 *        drawing, so a Windows user can download it and let the Nelko app print
 *        it, which is how these printers are usually driven.
 *
 * THE QR
 *
 *   Quiet zone: the spec's own rule (Ch.11) is "error correction level M or
 *   higher so a scuffed label still scans" and a minimum 20 mm square. The QR
 *   box here is 24 mm with a 1-module margin from the encoder, which is the
 *   quiet zone the scanner needs. A CN label that carries a QR with no quiet
 *   zone is the commonest reason a label "will not scan".
 *
 * THE TYPED LINK
 *
 *   Not decoration. Ch.11: "This is not optional; labels fail constantly."
 *   A 24 mm QR on a lift is going to be scraped. The URL is printed small and
 *   wrapped so a person can type it, and the short code is printed too, because
 *   nobody types a 40-character URL off a dirty sticker.
 *
 * LONG TEXT IS TRUNCATED, NOT SHRUNK
 *
 *   `description` is free text and can be 80 characters. Shrinking the type to
 *   fit would produce a 3 pt label. It is cut to a number of characters that
 *   fit the box at the chosen size and the full text is still on the asset page
 *   and readable by the QR. Two lines, ellipsis, done.
 */

/** The physical label, in millimetres. Fixed: this is the PM220's stock. */
export const LABEL_MM = { width: 50, height: 30 } as const;

/**
 * The drawing's own coordinate space. 500 × 300 units at 1 unit = 0.1 mm, so
 * the numbers below read as millimetres with one decimal place.
 */
export const LABEL_VB = { width: 500, height: 300 } as const;

/** 24 mm QR — above Ch.11's 20 mm floor with room for the quiet zone. */
export const QR_BOX = 240;

export type LabelData = {
  assetTag: string;
  description: string;
  /** the full public URL, `/a/<token>` on the current host */
  url: string;
  /** 7F3Q-9RTK-2M — the fallback that can actually be typed */
  shortCode: string;
};

/** Escape for XML text and attribute values. One function, used everywhere. */
export function xmlEscape(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Helvetica advance widths, in 1/1000 of the font size.
 *
 * WHY A TABLE AND NOT A GUESS
 *
 *   A 50 mm label has a hard right edge. Text that runs past it is not
 *   "slightly clipped" — it is lost, and the description is the thing that
 *   identifies the machine. So the layout has to know how wide a string really
 *   is before it decides what fits. A character-count guess is wrong by 40%
 *   between "iiii" and "WWWW".
 *
 *   These are the published AFM widths for Helvetica (the standard 14 font every
 *   PostScript and PDF renderer, and Chrome's fallback for `Helvetica`). The
 *   label template asks for `Helvetica, Arial, sans-serif`, so this is the font
 *   the browser will actually use. Being within a percent is enough: the margin
 *   below is 2 mm, which is 20 units of slack.
 */
const HELVETICA_WIDTHS: Record<string, number> = {
  ' ': 278, '!': 278, '"': 355, '#': 556, $: 556, '%': 889, '&': 667, "'": 191,
  '(': 333, ')': 333, '*': 389, '+': 584, ',': 278, '-': 333, '.': 278, '/': 278,
  '0': 556, '1': 556, '2': 556, '3': 556, '4': 556, '5': 556, '6': 556, '7': 556,
  '8': 556, '9': 556, ':': 278, ';': 278, '<': 584, '=': 584, '>': 584, '?': 556,
  '@': 1015, A: 667, B: 667, C: 722, D: 722, E: 667, F: 611, G: 778, H: 722,
  I: 278, J: 500, K: 667, L: 556, M: 833, N: 722, O: 778, P: 667, Q: 778, R: 722,
  S: 667, T: 611, U: 722, V: 667, W: 944, X: 667, Y: 667, Z: 611, '[': 278,
  '\\': 278, ']': 278, '^': 469, _: 556, '`': 333, a: 556, b: 556, c: 500, d: 556,
  e: 556, f: 278, g: 556, h: 556, i: 222, j: 222, k: 500, l: 222, m: 833, n: 556,
  o: 556, p: 556, q: 556, r: 333, s: 500, t: 278, u: 556, v: 500, w: 722, x: 500,
  y: 500, z: 500, '{': 334, '|': 260, '}': 334, '~': 584,
};

export type TextStyle = {
  size: number;
  bold?: boolean;
  mono?: boolean;
  /** extra tracking between characters, in the same units as `size` */
  spacing?: number;
};

/**
 * How wide a string is, in label units (1 unit = 0.1 mm, so 10 units = 1 mm).
 *
 * Bold is approximated by 6% — the published bold widths run from +2% to +12%
 * depending on the letter, and overshooting is the safe direction on a label
 * that must not run off the edge.
 */
export function textWidth(s: string, style: TextStyle): number {
  const base = style.mono ? 600 : 0; // monospace is exactly 0.6 em
  let units = 0;
  for (const ch of s) {
    units += style.mono ? base : (HELVETICA_WIDTHS[ch] ?? 556);
  }
  let w = (units / 1000) * style.size;
  if (style.bold && !style.mono) w *= 1.06;
  w += (style.spacing ?? 0) * Math.max(0, s.length - 1);
  return w;
}

/**
 * Cut a string to a character budget, with an ellipsis.
 *
 * Kept for callers that want a hard character limit; the label layout uses
 * `fitLine`, which works in real widths instead.
 */
export function clip(s: string, chars: number): string {
  const t = s.replace(/\s+/g, ' ').trim();
  if (t.length <= chars) return t;
  return `${t.slice(0, Math.max(1, chars - 1)).trimEnd()}…`;
}

/**
 * Fit a single line into a width: shrink first, then truncate.
 *
 * Shrinking has a floor. Below about 60% of the intended size the type stops
 * being readable at arm's length in a plant room, and Ch.11's whole premise is
 * that a label has to be read by somebody in gloves. So the function returns
 * the smallest allowed size with the text truncated by characters — never a
 * 3 pt label, and never text off the edge.
 */
export function fitLine(
  s: string,
  maxWidth: number,
  style: TextStyle,
  minSize = Math.round(style.size * 0.62)
): { text: string; style: TextStyle } {
  const t = s.replace(/\s+/g, ' ').trim();

  // Fast path: it fits at the size it was asked for.
  if (textWidth(t, style) <= maxWidth) return { text: t, style };

  // Try smaller sizes before cutting anything.
  for (let size = style.size - 1; size >= minSize; size--) {
    const trial: TextStyle = { ...style, size };
    if (textWidth(t, trial) <= maxWidth) return { text: t, style: trial };
  }

  // Still too wide at the smallest allowed size: truncate. Binary search keeps
  // the longest prefix that fits rather than chopping to a characters guess.
  const at: TextStyle = { ...style, size: minSize };
  let lo = 1;
  let hi = t.length;
  let best = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const candidate = `${t.slice(0, mid).trimEnd()}…`;
    if (textWidth(candidate, at) <= maxWidth) {
      best = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return { text: `${t.slice(0, Math.max(1, best)).trimEnd()}…`, style: at };
}

/** The real size this deployment serves from. */
export async function requestOrigin(): Promise<string> {
  const h = await headers();
  const host = h.get('x-forwarded-host') ?? h.get('host') ?? 'localhost:3100';
  const proto =
    h.get('x-forwarded-proto') ?? (host.startsWith('localhost') ? 'http' : 'https');
  return `${proto}://${host}`;
}

/**
 * Wrap a URL to a fixed width, breaking on `/` and `-` where possible.
 *
 * The URLs here are `/a/<22 hex>`, so there are no `/` to break on after the
 * first. A plain character split is therefore the honest thing — and the short
 * code above it is what a person will actually type.
 */
export function wrapUrl(url: string, chars: number): string[] {
  const out: string[] = [];
  let rest = url;
  while (rest.length > chars) {
    out.push(rest.slice(0, chars));
    rest = rest.slice(chars);
  }
  if (rest) out.push(rest);
  return out.slice(0, 3);
}

/**
 * The label, as SVG markup — 50 × 30 mm landscape, four things on it.
 *
 * THE LAYOUT, WORKED OUT ONCE AND WRITTEN DOWN
 *
 *   Coordinates are label units: 500 × 300, 1 unit = 0.1 mm, so 10 units is
 *   one millimetre and the numbers below read as millimetres.
 *
 *     ┌──────────────────────────────────────────────────┐  0
 *     │ ┌──────────────┐                                │
 *     │ │              │  FLT-002                       │  tag, 42u bold
 *     │ │   QR 24 mm   │  Forklift truck, 2.5t          │  desc, 23u
 *     │ │              │  ──────────────────────────    │  rule
 *     │ │              │  EC3A-7EDE-DC31                │  short code
 *     │ └──────────────┘  larkinloler.com/a/…           │  url, 2 lines, 15u mono
 *     └──────────────────────────────────────────────────┘  300
 *
 *   The QR is 240 units (24 mm) square at x 18, vertically centred — 30 units
 *   of white above and below. That is above Ch.11's 20 mm floor and leaves the
 *   quiet zone the encoder already put in the paths.
 *
 *   The text column runs from x = 18 + 240 + 16 = 274 to x = 486 (14 units of
 *   right margin). That is 212 units, or 21.2 mm, and every string is fitted to
 *   it with the real Helvetica metric — see fitLine(). Nothing is allowed to
 *   cross 486: a description that runs off a 50 mm label is not slightly clipped,
 *   it is information lost.
 *
 * WHY THE COLUMN IS THE BINDING CONSTRAINT
 *
 *   A 50 mm sticker only has 50 mm. The QR takes 24 of them and the margins take
 *   the rest, so the words get 21 mm — about 8 characters of 42-unit bold type.
 *   That is why the tag is the largest thing on the label and why the URL is
 *   small and wrapped: the tag is what a person reads, the QR is what the phone
 *   reads, and the URL is the third thing that nobody uses until both have
 *   failed.
 */
export function labelSvg(
  d: LabelData,
  qr: string,
  opts: { brand?: string; widthMm?: number; heightMm?: number } = {}
): string {
  const W = LABEL_VB.width;
  const H = LABEL_VB.height;
  const wMm = opts.widthMm ?? LABEL_MM.width;
  const hMm = opts.heightMm ?? LABEL_MM.height;
  const brand = opts.brand ?? '';

  // The QR markup from `qrcode` carries its own <svg> wrapper with a viewBox and
  // no width/height. Its inner content is lifted out and drawn inside a scaled
  // <g>. The `margin: 1` quiet zone is already in those paths.
  const inner = qr
    .replace(/^[\s\S]*?<svg[^>]*>/, '')
    .replace(/<\/svg>[\s\S]*$/, '');
  const qrViewBox = /viewBox="([^"]+)"/.exec(qr)?.[1] ?? null;
  const qrSize = qrViewBox ? Number(qrViewBox.split(/\s+/)[2]) || 0 : 0;

  /* --- geometry ---------------------------------------------------------- */
  const QR_X = 18;
  const QR_Y = (H - QR_BOX) / 2; // 30
  const TEXT_X = QR_X + QR_BOX + 16; // 274
  const RIGHT = W - 14; // 486 — the hard right edge
  const TEXT_W = RIGHT - TEXT_X; // 212

  /* --- the four things, each fitted to the column ------------------------ */

  // 1. The tag. The largest type on the label: it is what a person reads from
  //    two metres away. 42 units is 4.2 mm cap height, which is right for a
  //    label this size; it shrinks to 62% (26u) before it is ever truncated.
  const tag = fitLine(d.assetTag, TEXT_W, { size: 42, bold: true, spacing: 0.6 });

  // 2. The description. 23 units — the same size as a paragraph in a book at
  //    reading distance. One line, truncated with an ellipsis if it is long:
  //    a second line here would collide with the rule below it.
  const desc = fitLine(d.description, TEXT_W, { size: 23, spacing: 0 });

  // 3. The short code. Bold and tracked so the groups are countable by eye, and
  //    it is the thing to type when the sticker is damaged (Ch.11).
  const code = fitLine(d.shortCode, TEXT_W, { size: 26, bold: true, spacing: 1.6 });

  // 4. The URL. Monospace, small, wrapped across at most two lines. It is
  //    fitted to the column so a long domain (`larkinloler.com/a/…`) still
  //    breaks cleanly rather than running past the edge.
  const urlText = d.url.replace(/^https?:\/\//, '');
  const urlStyle: TextStyle = { size: 15, mono: true };
  const charsPerLine = Math.max(
    8,
    Math.floor(TEXT_W / textWidth('M', urlStyle))
  );
  const urlLines = wrapUrl(urlText, charsPerLine).slice(0, 2);

  /* --- the vertical rhythm ------------------------------------------------
     Baselines, from the top of a 300-unit box. The QR occupies 30–270, so the
     text column is centred against it: the block runs 62 → 268, which is 206
     units in a 240-unit window — 17 above and 17 below. */

  const yTag = 104;
  const yDesc = 138;
  const yRule = 152;
  const yCode = 188;
  const yUrl1 = 218;
  const yUrl2 = 238;

  const brandEl = brand
    ? `<text x="${RIGHT}" y="${H - 6}" text-anchor="end" font-family="Helvetica, Arial, sans-serif" font-size="12" fill="#777777">${xmlEscape(
        brand
      )}</text>`
    : '';

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${wMm}mm" height="${hMm}mm" viewBox="0 0 ${W} ${H}" role="img" aria-label="${xmlEscape(
    `Label for ${d.assetTag}`
  )}">
  <rect x="0" y="0" width="${W}" height="${H}" fill="#ffffff"/>
  <g fill="none" stroke="#000000" stroke-width="3">
    <rect x="2" y="2" width="${W - 4}" height="${H - 4}" rx="8"/>
  </g>
  <g transform="translate(${QR_X} ${QR_Y}) scale(${QR_BOX / (qrSize || QR_BOX)})">
    <g fill="#000000">${inner}</g>
  </g>
  <g font-family="Helvetica, Arial, sans-serif" fill="#000000">
    <text x="${TEXT_X}" y="${yTag}" font-size="${tag.style.size}" font-weight="700" letter-spacing="${
      tag.style.spacing ?? 0
    }">${xmlEscape(tag.text)}</text>
    <text x="${TEXT_X}" y="${yDesc}" font-size="${desc.style.size}" fill="#222222">${xmlEscape(
      desc.text
    )}</text>
    <line x1="${TEXT_X}" y1="${yRule}" x2="${RIGHT}" y2="${yRule}" stroke="#000000" stroke-width="2"/>
    <text x="${TEXT_X}" y="${yCode}" font-size="${code.style.size}" font-weight="700" letter-spacing="${
      code.style.spacing ?? 0
    }">${xmlEscape(code.text)}</text>
    <g font-family="Menlo, Consolas, 'DejaVu Sans Mono', monospace" font-size="${
      urlStyle.size
    }" fill="#333333">
      ${urlLines
        .map((l, i) => `<text x="${TEXT_X}" y="${i === 0 ? yUrl1 : yUrl2}">${xmlEscape(l)}</text>`)
        .join('\n      ')}
    </g>
  </g>
  ${brandEl}
</svg>`;
}

/* ------------------------------------------------------------------------- *
 * The quick print: one asset in, one finished label out.
 * ------------------------------------------------------------------------- */

export type LabelAsset = {
  id: string;
  assetTag: string;
  description: string;
  publicToken: string;
};

/**
 * Everything one label needs, read in one query.
 *
 * `deleted_at IS NULL` and the tenant context both apply, so this cannot be used
 * to print a label for another organisation's asset or for one that has been
 * removed — RLS gives zero rows and the caller answers 404. A label pointing at
 * a retired asset is a sticker that resolves to nothing, which is worse than no
 * sticker.
 */
export async function loadLabelAssets(
  tenant: TenantContext,
  ids: string[]
): Promise<LabelAsset[]> {
  if (ids.length === 0) return [];
  return withTenant(tenant, async (c) => {
    const { rows } = await c.query(
      `SELECT id, asset_tag, description, public_token
         FROM assets
        WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL
        ORDER BY asset_tag COLLATE "C"`,
      [ids]
    );
    return (
      rows as {
        id: string;
        asset_tag: string;
        description: string;
        public_token: string;
      }[]
    ).map((r) => ({
      id: r.id,
      assetTag: r.asset_tag,
      description: r.description,
      publicToken: r.public_token,
    }));
  });
}

/**
 * One finished label as SVG markup, ready to serve or to rasterise.
 *
 * The QR is drawn at the label's own size rather than scaled from a big one:
 * `qrcode` is given the module count it needs and the wrapper <g> maps that onto
 * exactly QR_BOX units, so a scuffed-label scan does not depend on a resample.
 */
export async function buildLabelSvg(
  asset: LabelAsset,
  base: string,
  brand?: string
): Promise<{ svg: string; data: LabelData }> {
  const url = publicUrl(base, asset.publicToken);
  const data: LabelData = {
    assetTag: asset.assetTag,
    description: asset.description,
    url,
    shortCode: shortCode(asset.publicToken),
  };
  const qr = await qrSvg(url);
  return { svg: labelSvg(data, qr, { brand }), data };
}

