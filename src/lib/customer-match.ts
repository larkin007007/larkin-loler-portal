/**
 * Deciding which existing customer a name in a spreadsheet probably means.
 *
 * THIS FILE IS CLIENT-SAFE ON PURPOSE
 * The import screen re-ranks its dropdown as the person types, and it has to
 * re-rank by the same rule the server used to build the opening list. Two
 * implementations of "looks similar" — one on each side of the wire — would
 * disagree the moment either was edited. So both call this.
 */

export type CustomerOption = { id: string; name: string; account_ref: string | null };

/** One line in the picker. `text` is the note shown beside the name. */
export type Pick = { id: string; name: string; text: string };

/**
 * How alike two names are, 0 to 1.
 *
 * Three signals, and the best one wins, because they fail in different places:
 *
 *   edit distance  — "Larkin HIre" vs "Larkin Hire" (one slip of the shift key)
 *   one starts the other — "Larkin" vs "Larkin Engineering Services"
 *   shared words   — "Larkin Plant Hire" vs "Plant Hire (Larkin)"
 *
 * Deliberately generous. A score is not a decision: it sorts a list and a
 * person still picks from it. Nothing links itself.
 */
export function similarity(a: string, b: string): number {
  const an = normaliseName(a);
  const bn = normaliseName(b);
  if (!an || !bn) return 0;
  if (an === bn) return 1;

  const dist = levenshtein(an, bn);
  const editScore = 1 - dist / Math.max(an.length, bn.length);

  const prefixScore =
    an.startsWith(bn) || bn.startsWith(an)
      ? 0.9 * (Math.min(an.length, bn.length) / Math.max(an.length, bn.length))
      : 0;

  const at = new Set(an.split(' ').filter(Boolean));
  const bt = new Set(bn.split(' ').filter(Boolean));
  let shared = 0;
  for (const t of at) if (bt.has(t)) shared += 1;
  const wordScore = at.size && bt.size ? shared / Math.max(at.size, bt.size) : 0;

  return Math.min(1, Math.max(editScore, prefixScore, wordScore));
}

/** Lowercase, `&` to `and`, everything else to single spaces. The key for "same name". */
export function normaliseName(s: string): string {
  return s
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = new Array<number>(b.length + 1);
  let cur = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j += 1) prev[j] = j;
  for (let i = 1; i <= a.length; i += 1) {
    cur[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min(cur[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
    }
    [prev, cur] = [cur, prev];
  }
  return prev[b.length];
}

/** Name and account ref both count — an old sheet often carries the ref, not the name. */
function scoreOf(typed: string, c: CustomerOption): number {
  if (!typed.trim()) return 0;
  const byName = similarity(typed, c.name);
  const byRef = c.account_ref ? similarity(typed, c.account_ref) : 0;
  return Math.max(byName, byRef);
}

/**
 * Say why a name is being offered. A bare name in a list is a guess;
 * "near match" and "account ref matches" are answers.
 */
function whyText(c: CustomerOption, typed: string, score: number): string {
  if (c.account_ref && normaliseName(typed) === normaliseName(c.account_ref)) {
    return 'account ref matches';
  }
  if (normaliseName(typed) === normaliseName(c.name)) return 'exact name match';
  if (score >= 0.85) return 'near match';
  if (score >= 0.6) return 'similar name';
  return 'rough match';
}

/**
 * Below this a name is in the list only because it shares a common word — and
 * every second customer in this trade is called something "Hire". Noise, not a
 * match. Kept at a level where "Larkin Plant Hire" still finds "Coventry Plant
 * Hire" (two shared words of three) but "Larkin Hire" does not drag in
 * "Ainscough Crane Hire" (one shared word of three).
 */
const FLOOR = 0.55;

/**
 * The dropdown, in one call: nearest matches first, then everything else A–Z.
 *
 * TWO THINGS DRIVE IT AND THEY ARE NOT THE SAME THING
 *
 *   `name`  — the name as the spreadsheet wrote it. It ranks, so the list is
 *             already pointed at the likely answer the moment it opens.
 *   `typed` — what the person has typed into the box. It ranks *and* narrows,
 *             so typing "plant" shortens the alphabetical list as well as
 *             reordering the suggestions.
 *
 * Keeping them apart matters: with the box empty the alphabetical list must
 * still hold every customer. Filtering that list by the sheet's spelling would
 * leave the person staring at one option and no way to pick a different one.
 */
export function pickList(
  customers: CustomerOption[],
  opts: { name?: string; typed?: string; limit?: number } = {}
): { top: Pick[]; rest: Pick[] } {
  const typed = (opts.typed ?? '').trim();
  const rankAgainst = typed || (opts.name ?? '').trim();
  const limit = opts.limit ?? 5;

  const topIds = new Set<string>();
  const top: Pick[] = [];

  if (rankAgainst) {
    const ranked = customers
      .map((c) => ({ c, score: scoreOf(rankAgainst, c) }))
      .sort((a, b) => b.score - a.score || a.c.name.localeCompare(b.c.name));

    for (const r of ranked) {
      if (r.score < FLOOR || top.length >= limit) break;
      top.push({ id: r.c.id, name: r.c.name, text: whyText(r.c, rankAgainst, r.score) });
      topIds.add(r.c.id);
    }
  }

  const lower = typed.toLowerCase();
  const rest = customers
    .filter((c) => !topIds.has(c.id))
    .filter(
      (c) =>
        !typed ||
        c.name.toLowerCase().includes(lower) ||
        (c.account_ref ?? '').toLowerCase().includes(lower)
    )
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((c) => ({ id: c.id, name: c.name, text: c.account_ref ?? '' }));

  return { top, rest };
}

/**
 * Just the nearest matches, for the server building the preview. Same rule as
 * the picker's first group — see the note at the top of this file.
 */
export function rankCustomers(typed: string, customers: CustomerOption[], limit = 5): Pick[] {
  return pickList(customers, { name: typed, limit }).top;
}
