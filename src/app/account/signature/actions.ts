'use server';

import { revalidatePath } from 'next/cache';
import { requireUser, tenantOf } from '@/lib/auth';
import { storeUserSignature, clearUserSignature } from '@/lib/logo-store';

export type SignatureState = { error?: string; ok?: string };

/**
 * Save the signed-in user's own signature.
 *
 * The image arrives one of two ways and the action cannot tell which, nor does
 * it need to: the browser turns a drawn signature into the same PNG File object
 * a picked file would be, and both land in `signature_file`. That is the whole
 * point of drawing to a canvas rather than inventing a second storage path — a
 * drawn signature and an uploaded one are the same kind of thing once they are
 * bytes, and the certificate embeds both the same way.
 *
 * Self-service and structurally so: the UPDATE names `current_actor()`, and the
 * `users_guard_signature` trigger refuses a signature change that is not the
 * acting user's own — for every role, administrators included. A signature is
 * the act of a named person; an administrator who could set a colleague's
 * signature could sign in their name.
 */
export async function saveSignature(
  _prev: SignatureState,
  formData: FormData
): Promise<SignatureState> {
  const file = formData.get('signature_file');

  if (!(file instanceof File) || file.size === 0) {
    return { error: 'Draw your signature or choose an image first.' };
  }

  const user = await requireUser();
  const result = await storeUserSignature(tenantOf(user), file);

  if (!result.ok) return { error: result.error };

  // The signature is embedded at issue time, not at page load, so nothing is
  // cached that needs busting — but the account page shows it, and the menu
  // shows whether it is set.
  revalidatePath('/account/signature');
  return { ok: 'Signature saved. It will be used when you approve certificates.' };
}

/**
 * Remove the signed-in user's signature.
 *
 * The bytes stay in the object store, unreferenced. That is deliberate
 * (Ch.14 rule 6): a certificate already issued embeds the bytes it was issued
 * with, and deleting the object would not change that PDF — but it would make
 * the audit trail lie about what was on file when the report was signed.
 */
export async function removeSignature(
  _prev: SignatureState,
  _formData: FormData
): Promise<SignatureState> {
  const user = await requireUser();
  try {
    await clearUserSignature(tenantOf(user));
  } catch {
    return { error: 'The signature could not be removed.' };
  }
  revalidatePath('/account/signature');
  return { ok: 'Signature removed.' };
}
