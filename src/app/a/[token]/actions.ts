'use server';

import { redirect } from 'next/navigation';
import { requestFullRecord } from '@/lib/public';

/**
 * The "request full record" form on the public page.
 *
 * Spec Ch.8 rank 5: "A form, not a download. Name and email, routed to the
 * owner or to Larkin." Nothing is returned to the visitor except a thank-you —
 * in particular, whether the token was real is not confirmed here either.
 */
export async function submitRecordRequest(formData: FormData) {
  const token = String(formData.get('token') ?? '');
  const name = String(formData.get('name') ?? '').trim();
  const email = String(formData.get('email') ?? '').trim();

  if (name.length < 2 || !email.includes('@') || email.length < 5) {
    redirect(`/a/${token}?sent=invalid`);
  }

  await requestFullRecord(token, name, email);

  // One answer whether or not the token resolved. An anonymous visitor must
  // not learn that a guessed token was wrong.
  redirect(`/a/${token}?sent=1`);
}
