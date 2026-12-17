'use server';

import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { destroySession, getSession, stopActingAs, startActingAs } from '@/lib/auth';

export async function logoutAction() {
  await destroySession();
  redirect('/login');
}

/**
 * Stop acting as somebody else. The switch-back button on the banner.
 *
 * Always lands on /app: while acting as a customer user the page the
 * administrator was looking at is a customer page, and the administrator's own
 * account has no business there once the identity is theirs again.
 */
export async function stopActingAsAction() {
  await stopActingAs();
  revalidatePath('/', 'layout');
  redirect('/app');
}

/**
 * Start acting as another user. Called from the Users screen.
 *
 * The outcome is reported back through the query string rather than thrown,
 * because the interesting cases are all "no, and here is why": the target was
 * suspended between the page rendering and the button being pressed, or the
 * administrator's own role was changed in another tab.
 */
export async function actAsUserAction(formData: FormData) {
  const id = String(formData.get('id') ?? '');
  if (!id) return;

  const outcome = await startActingAs(id);
  if (!outcome.ok) {
    redirect(`/app/users?act=${encodeURIComponent(outcome.reason)}`);
  }

  revalidatePath('/', 'layout');
  redirect('/app');
}

/** Handy for a page that needs to know whether a switch actually happened. */
export async function actingAsName(): Promise<string | null> {
  const user = await getSession();
  return user?.actingAs ? user.name : null;
}
