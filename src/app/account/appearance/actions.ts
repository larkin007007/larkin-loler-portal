'use server';

import { revalidatePath } from 'next/cache';
import { requireUser, tenantOf } from '@/lib/auth';
import { withTenant } from '@/lib/db';

export type AppearanceState = { error?: string; ok?: string };

const THEMES = ['paper', 'workshop', 'hivis'] as const;
const DENSITIES = ['comfortable', 'compact'] as const;

/**
 * Save the signed-in user's own display preferences.
 *
 * Two knobs, both from the design export:
 *
 *   theme     paper | workshop | hivis — the three shipped palettes. An
 *             examiner starts in hivis (migration 013) because that is where
 *             the work is; they may pick another. Three values, not a colour
 *             field: a user picks a palette, they do not author one, and the
 *             CHECK on users.theme refuses a fourth.
 *   density   comfortable | compact — the same table at 56px or 36px rows.
 *
 * Self-service, and structurally so: the UPDATE names `current_actor()` and the
 * guard trigger from 012 refuses a preference change that is not the acting
 * user's own — for every role, administrators included. Nobody edits a
 * colleague's screen.
 */
export async function saveAppearance(
  _prev: AppearanceState,
  formData: FormData
): Promise<AppearanceState> {
  const theme = String(formData.get('theme') ?? '');
  const density = String(formData.get('density') ?? '');

  if (!(THEMES as readonly string[]).includes(theme)) {
    return { error: 'Choose one of the three themes.' };
  }
  if (!(DENSITIES as readonly string[]).includes(density)) {
    return { error: 'Choose comfortable or compact.' };
  }

  const user = await requireUser();

  try {
    await withTenant(tenantOf(user), async (c) => {
      await c.query(
        `UPDATE users SET theme = $1, density = $2 WHERE id = $3`,
        [theme, density, user.userId]
      );
    });
  } catch (err) {
    const e = err as { message?: string };
    if (e.message?.includes('users_self_service_only')) {
      return { error: 'You can only change your own display preferences.' };
    }
    return { error: 'The preferences could not be saved.' };
  }

  // The theme is applied in the root layout, so every page changes.
  revalidatePath('/', 'layout');
  return { ok: 'Saved.' };
}
