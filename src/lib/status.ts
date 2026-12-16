/**
 * The five words the register may say about an asset.
 *
 * Four of them were always here. The fifth — `never_tested` — arrived from
 * Larkin on 16 Dec 2026 with a blunt and correct observation: adding an asset
 * made it read IN TEST, and nobody had examined it.
 *
 * The four original states all mean "an examination happened, and here is where
 * it stands". `never_tested` means "no examination has happened at all", and
 * that is a different sentence. It got its own state rather than a null date on
 * `overdue` because the liability rule cares about the difference: a label that
 * claims an examination which was never carried out is evidence you produced.
 *
 * Wording is shared so the register, the asset page, the customer portal and
 * the public label cannot drift apart. The public page has the strongest
 * requirement (spec Ch.8: a word, a colour AND an icon — never colour alone),
 * so the words here are written to be legible to a stranger holding a phone.
 */

export type AssetStatus =
  | 'never_tested'
  | 'in_test'
  | 'due_soon'
  | 'overdue'
  | 'out_of_service';

/** Short label for a table pill or a chip. */
export const STATUS_LABEL: Record<string, string> = {
  never_tested: 'never tested',
  in_test: 'in test',
  due_soon: 'due soon',
  overdue: 'overdue',
  out_of_service: 'out of service',
};

/**
 * The public-page banner: word, glyph and the one sentence that explains it.
 *
 * `never_tested` says DO NOT USE, in the same breath as `out_of_service`. An
 * asset nobody has examined is not safe to assume anything about, and the
 * person standing in front of it is the person who gets hurt.
 */
export const STATUS_BANNER: Record<
  string,
  { word: string; glyph: string; sub: string }
> = {
  never_tested: {
    word: 'NOT TESTED — DO NOT USE',
    glyph: '✕',
    sub: 'This equipment has no thorough examination on record. Do not use it until it has been examined.',
  },
  in_test: {
    word: 'IN TEST',
    glyph: '✓',
    sub: 'A current thorough examination is in place for this equipment.',
  },
  due_soon: {
    word: 'DUE SOON',
    glyph: '!',
    sub: 'The next thorough examination is due shortly. Arrange it before the due date.',
  },
  overdue: {
    word: 'OVERDUE — DO NOT USE',
    glyph: '!',
    sub: 'The thorough examination date has passed. Do not rely on this equipment until it is examined.',
  },
  out_of_service: {
    word: 'OUT OF SERVICE — DO NOT USE',
    glyph: '✕',
    sub: 'Do not use this equipment. It has been taken out of service.',
  },
};

/** The pill label, falling back to the raw token rather than to nothing. */
export function statusLabel(status: string): string {
  return STATUS_LABEL[status] ?? status.replace(/_/g, ' ');
}

/**
 * True when the state is a "do not use" statement.
 *
 * `out_of_service` always was. `never_tested` joins it — an asset nobody has
 * examined has not been passed, which is the same instruction to a user as an
 * expired test, for the same reason.
 */
export function isDoNotUse(status: string): boolean {
  return status === 'out_of_service' || status === 'never_tested';
}
