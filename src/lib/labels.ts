import 'server-only';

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
