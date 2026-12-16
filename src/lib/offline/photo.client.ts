'use client';

/**
 * The photo pipeline, in the browser.
 *
 * Spec Ch.14: "Uncontrolled, this is your only serious storage problem: 210 GB
 * a year versus 18 GB. Handle it in the browser, before upload."
 *
 *   Downscale  "Canvas or createImageBitmap to 2000px longest edge. That is
 *               ample for defect evidence and cuts a 3.5 MB phone photo to
 *               roughly 300 KB."
 *
 *   Capture    "Keep the original in IndexedDB until the processed version is
 *               confirmed uploaded."  — We keep the *processed* version, since
 *               the whole point is to not carry 3.5 MB around; the original is
 *               discarded as soon as the downscale succeeds.
 *
 * Ch.7 also asks the examiner to be able to see the file size, "so the examiner
 * trusts it went small" — hence returning both before and after sizes.
 */

const MAX_EDGE = 2000;
const JPEG_QUALITY = 0.82;

/**
 * A thumbnail, for the register, the asset page and the label sheet.
 *
 * Spec Ch.14's argument is that the browser is where a photo becomes small.
 * The same argument applies one step further: a list of 200 assets that each
 * fetched their 300 KB photograph would be 60 MB to draw a column of squares.
 * So a second, much smaller image is derived here — at the same moment, from
 * the same bitmap — and stored beside the original.
 *
 * 200px square, JPEG 0.72: about 8–15 KB. Enough to recognise the machine on a
 * printed label, cheap enough to inline on a register row.
 */
const THUMB_EDGE = 200;
const THUMB_QUALITY = 0.72;

export async function makeThumb(blob: Blob): Promise<Blob | null> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(blob);
  } catch {
    return null;
  }

  // Square crop from the centre: a thumbnail is an identifier, not evidence, so
  // a consistent shape in a grid beats a faithful aspect ratio.
  const side = Math.min(bitmap.width, bitmap.height);
  const sx = Math.round((bitmap.width - side) / 2);
  const sy = Math.round((bitmap.height - side) / 2);

  const canvas = document.createElement('canvas');
  canvas.width = THUMB_EDGE;
  canvas.height = THUMB_EDGE;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    bitmap.close();
    return null;
  }

  ctx.drawImage(bitmap, sx, sy, side, side, 0, 0, THUMB_EDGE, THUMB_EDGE);
  bitmap.close();

  const out = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, 'image/jpeg', THUMB_QUALITY)
  );
  return out;
}

export type ProcessedPhoto = {
  blob: Blob;
  width: number;
  height: number;
  bytesBefore: number;
  bytesAfter: number;
  mimeType: string;
};

export async function processPhoto(file: File): Promise<ProcessedPhoto> {
  const bytesBefore = file.size;

  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    // Some formats (HEIC on a few Android builds) fail here. Send the file
    // through unchanged rather than losing the evidence.
    return {
      blob: file,
      width: 0,
      height: 0,
      bytesBefore,
      bytesAfter: file.size,
      mimeType: file.type || 'image/jpeg',
    };
  }

  const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(1, Math.round(bitmap.width * scale));
  const h = Math.max(1, Math.round(bitmap.height * scale));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    bitmap.close();
    return {
      blob: file,
      width: bitmap.width,
      height: bitmap.height,
      bytesBefore,
      bytesAfter: file.size,
      mimeType: file.type || 'image/jpeg',
    };
  }

  ctx.drawImage(bitmap, 0, 0, w, h);
  bitmap.close();

  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, 'image/jpeg', JPEG_QUALITY)
  );

  if (!blob) {
    return {
      blob: file,
      width: w,
      height: h,
      bytesBefore,
      bytesAfter: file.size,
      mimeType: file.type || 'image/jpeg',
    };
  }

  return {
    blob,
    width: w,
    height: h,
    bytesBefore,
    bytesAfter: blob.size,
    mimeType: 'image/jpeg',
  };
}

export function humanBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}
