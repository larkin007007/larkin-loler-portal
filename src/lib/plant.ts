/**
 * IS THIS MACHINE "PLANT"?
 *
 * Larkin, 22 Dec 2026: "Mast configuration and Model and Reach will save as
 * extra asset attributes but only show for valid items i.e. plant."
 *
 * The three new attributes (migration 023) are specific to the
 * machine-specific reports — a mast configuration is a forklift's, a reach is
 * a telehandler's. Showing them on every asset puts three empty boxes on the
 * form for a chain sling, and an empty box on a form is a question that gets
 * answered with a guess.
 *
 * So the test is on what the office already records about the machine:
 * `equipment_class` (their own short code — "FLT", "TH", "MEWP") and
 * `category` (free text — "lifting machine", "MOWP", "excavator").
 *
 * Deliberately loose and word-based rather than an enum: the register predates
 * any controlled list, and Larkin's own values are "TH" and "lifting machine".
 * A machine neither field describes is NOT plant — the examiner can still type
 * the attributes on the examination, which is where they are printed from
 * anyway; this only decides whether the ASSET form offers them.
 */
const PLANT_WORDS = [
  'flt',
  'forklift',
  'fork lift',
  'th',
  'telehandler',
  'teleporter',
  'handler',
  'mewp',
  'mowp',
  'ewp',
  'access platform',
  'scissor',
  'boom',
  'genie',
  'hoist',
  'excavator',
  'digger',
  'plant',
  'lifting machine',
  'mobile crane',
  'crane',
  'machine',
];

export function looksLikePlant(
  equipmentClass: string | null | undefined,
  category: string | null | undefined
): boolean {
  const hay = `${equipmentClass ?? ''} ${category ?? ''}`.toLowerCase();
  if (!hay.trim()) return false;
  return PLANT_WORDS.some((w) => hay.includes(w));
}
