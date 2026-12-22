'use server';

import { revalidatePath } from 'next/cache';
import { requireAdmin, tenantOf } from '@/lib/auth';
import {
  storeCertificateLogo,
  clearCertificateLogo,
  type LogoSlot,
} from '@/lib/logo-store';

export type LogoState = { error?: string; ok?: string };

/**
 * Upload one of the two logos printed on the certificate.
 *
 *   certificate   the company mark, top right of the report
 *   leea          the LEEA membership mark, top left
 *
 * Larkin, 22 Dec 2026: "LEEA logo and Larkin Logo on certificates should be
 * uploadable somewhere as they are not as they should look. (Give the owner in
 * branding area upload section for these logos)"
 *
 * Both were being DRAWN — a red rounded rectangle with the organisation's name
 * in it, and a bordered box with the letters LEEA — because there was nothing
 * to embed. They are images, so now they are uploaded.
 *
 * Administrator only, and the database enforces it three deep: requireAdmin()
 * here, the organisations_write_admin policy, and guard_organisation_writes()
 * which re-reads the actor's role. What a statutory report looks like is the
 * organisation's decision, not an examiner's.
 */
export async function uploadCertificateLogo(
  _prev: LogoState,
  formData: FormData
): Promise<LogoState> {
  const slotRaw = String(formData.get('slot') ?? '');
  if (slotRaw !== 'certificate' && slotRaw !== 'leea') {
    return { error: 'Unknown logo slot.' };
  }
  const slot: LogoSlot = slotRaw;

  const file = formData.get('logo_file');
  if (!(file instanceof File) || file.size === 0) {
    return { error: 'Choose an image file first.' };
  }

  const user = await requireAdmin();
  const result = await storeCertificateLogo(tenantOf(user), slot, file);
  if (!result.ok) return { error: result.error };

  revalidatePath('/app/branding');
  return {
    ok:
      slot === 'certificate'
        ? 'Company logo saved. It will appear on the next certificate issued.'
        : 'LEEA logo saved. It will appear on the next certificate issued.',
  };
}

/**
 * Remove a logo. The certificate falls back to the drawn mark it used before
 * logos could be uploaded — a report must not fail to issue because an image
 * is absent.
 */
export async function removeCertificateLogo(
  _prev: LogoState,
  formData: FormData
): Promise<LogoState> {
  const slotRaw = String(formData.get('slot') ?? '');
  if (slotRaw !== 'certificate' && slotRaw !== 'leea') {
    return { error: 'Unknown logo slot.' };
  }
  const slot: LogoSlot = slotRaw;

  const user = await requireAdmin();
  try {
    await clearCertificateLogo(tenantOf(user), slot);
  } catch {
    return { error: 'The logo could not be removed.' };
  }

  revalidatePath('/app/branding');
  return { ok: 'Logo removed. Certificates will fall back to the plain mark.' };
}
