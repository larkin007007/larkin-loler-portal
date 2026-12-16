import { NextResponse } from 'next/server';
import { getPublicAssetPhoto } from '@/lib/public';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * /a/{token}/photo — the identification photograph on the public label page.
 *
 * Spec Ch.8 is explicit that the public page has no session and must load in
 * under two seconds, so this sits inside the same /a/{token} namespace and
 * resolves by the same token. Nothing else is accepted and there is no id in
 * the URL to enumerate: the token IS the whole capability.
 *
 * WHAT THIS CANNOT SERVE:
 *   * a photograph attached to an inspection — a defect photo. The database
 *     function only looks at `owner_asset_id`; there is no code path here that
 *     could reach an inspection's documents (Ch.8 must-never-appear list).
 *   * a photograph marked `internal`. Only `public_summary` rows are returned.
 *   * anything at all once the customer's public visibility is off — the same
 *     test that hides the status page hides the picture, on the next scan.
 *
 * The token's asset may be deleted or unknown: every failure is one 404 with no
 * body, so a guess is indistinguishable from a real token whose photo is absent.
 */
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ token: string }> }
) {
  const { token } = await params;

  const photo = await getPublicAssetPhoto(token);
  if (!photo) {
    return new NextResponse(null, {
      status: 404,
      headers: { 'Cache-Control': 'private, no-store' },
    });
  }

  return new NextResponse(Buffer.from(photo.bytes), {
    status: 200,
    headers: {
      // The stored type, sniffed from the bytes on upload — not the header the
      // browser sent. With nosniff, a browser will not second-guess it.
      'Content-Type': photo.mime,
      'Content-Length': String(photo.bytes.length),
      // `inline` — this is drawn in an <img>, not downloaded.
      'Content-Disposition': 'inline',
      // Short, private cache: the liability rule says the page reflects the
      // live record. A photograph changes rarely, but a customer whose public
      // page has just been switched off must not keep being served its picture.
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
