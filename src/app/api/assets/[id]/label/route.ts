import { NextResponse } from 'next/server';
import { getSession, isStaff, tenantOf } from '@/lib/auth';
import { buildLabelSvg, loadLabelAssets, requestOrigin } from '@/lib/labels';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/assets/<id>/label            -> the 50 × 30 mm label as SVG
 * GET /api/assets/<id>/label?format=png -> the same drawing rasterised
 * GET /api/assets/<id>/label?download=1 -> as a file rather than inline
 *
 * THE QUICK PRINT, ASKED FOR 18 DEC 2026
 *
 *   "With a quick print function for each. I am using Nelko PM220 printer so
 *    ideally want this on the add asset page and inspecting asset page as well
 *    so when adding/inspecting assets can be printed quickly."
 *
 * WHY A ROUTE AND NOT A BUTTON THAT CALLS window.print()
 *
 *   Because a Windows machine cannot open a browser print dialog straight into
 *   a Nelko. The printer's own app takes a FILE, at a fixed size, and prints it
 *   on 50 × 30 stock. So this route produces that file:
 *
 *     SVG   the true size is in the markup (`width="50mm" height="30mm"`), it is
 *           a vector, and it is ~2 KB. This is what a browser prints at the right
 *           size and what any label app can import.
 *     PNG   300 dpi of the same drawing — 591 × 354 px for 50 × 30 mm. This is
 *           the format the Nelko app wants.
 *
 * NO CACHE. A label must never be served from a stale copy: the public token can
 * be rotated (assets.rotatePublicToken), and a cached label would print a QR
 * that no longer resolves. `force-dynamic` plus no-store on the response is the
 * only safe setting for something whose whole job is to point at a live URL.
 *
 * STAFF ONLY. Ch.11: a customer user never sees a token. This returns the QR for
 * one, so it is behind the same gate as the labels screen.
 */

/** The label's true size, in millimetres. Fixed stock: the Nelko PM220. */
const MM_W = 50;
const MM_H = 30;

/** 300 dpi — the resolution label printers and the Nelko app expect. */
const DPI = 300;

const UUID = /^[0-9a-f-]{36}$/i;

export async function GET(
  req: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  const user = await getSession();
  if (!user || !isStaff(user.role)) {
    return new NextResponse('Not found', { status: 404 });
  }

  const { id } = await ctx.params;
  if (!UUID.test(id)) {
    return new NextResponse('Not found', { status: 404 });
  }

  const url = new URL(req.url);
  const format = (url.searchParams.get('format') ?? 'svg').toLowerCase();
  const download = url.searchParams.get('download') === '1';

  const assets = await loadLabelAssets(tenantOf(user), [id]);
  if (assets.length === 0) {
    return new NextResponse('Not found', { status: 404 });
  }
  const asset = assets[0];

  const base = await requestOrigin();
  const { svg, data } = await buildLabelSvg(asset, base);

  // A filename a person can find again. The tag is the only thing on the label
  // that is unique and recognised, so the file is named after it.
  const safeTag = data.assetTag.replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 40);
  const stem = `label_${safeTag}`;

  if (format === 'png') {
    // Imported lazily so the SVG path never pays for it, and so a deployment
    // without the optional binary still serves the SVG.
    const sharp = (await import('sharp')).default;
    // `density` in the constructor is what makes musl/mm come out at the right
    // pixel count: 300 dpi of 50 × 30 mm is 591 × 354 px.
    const px = `${Math.round((MM_W / 25.4) * DPI)}x${Math.round((MM_H / 25.4) * DPI)}`;
    const png = await sharp(Buffer.from(svg), { density: DPI })
      .resize({
        width: Math.round((MM_W / 25.4) * DPI),
        height: Math.round((MM_H / 25.4) * DPI),
        fit: 'fill',
      })
      .png({ compressionLevel: 9 })
      .toBuffer();

    return new NextResponse(new Uint8Array(png), {
      status: 200,
      headers: {
        'Content-Type': 'image/png',
        'Content-Length': String(png.length),
        'Cache-Control': 'no-store, must-revalidate',
        'X-Label-Size': `${MM_W}x${MM_H}mm`,
        'X-Label-Pixels': px,
        'Content-Disposition': `${download ? 'attachment' : 'inline'}; filename="${stem}.png"`,
      },
    });
  }

  if (format !== 'svg') {
    return new NextResponse('Unsupported format. Use svg or png.', { status: 400 });
  }

  const body = Buffer.from(svg, 'utf8');
  return new NextResponse(new Uint8Array(body), {
    status: 200,
    headers: {
      'Content-Type': 'image/svg+xml; charset=utf-8',
      'Content-Length': String(body.length),
      'Cache-Control': 'no-store, must-revalidate',
      'X-Label-Size': `${MM_W}x${MM_H}mm`,
      'Content-Disposition': `${download ? 'attachment' : 'inline'}; filename="${stem}.svg"`,
    },
  });
}
