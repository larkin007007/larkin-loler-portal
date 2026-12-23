/**
 * Examination types — the shared vocabulary.
 *
 * Asked for by Larkin, 21 Dec 2026: "need ability change test types i.e. add
 * remove change ... The three main examinations for lifting accessories will be
 * 6 monthly, 12 monthly & after Exceptional Circumstances".
 *
 * WHY THIS FILE IS PURE AND NOT SERVER-ONLY
 *
 *   The same list has to be read in three places that cannot share a database
 *   call: the capture screen (a client component, which must work with no
 *   network), the certificate renderer (server, inside the issue transaction),
 *   and the inspection list. So the *rules* live here as plain functions and the
 *   *data* is fetched wherever it is needed. Nothing in this file touches the
 *   database, the network or the filesystem.
 *
 * THE THREE THINGS THIS FILE DECIDES
 *
 *   1. What an examination is called when it is printed.  The stored value is a
 *      code (THOROUGH_6M); the printed value is a label ("Thorough examination
 *      (6 monthly)"). A row written before the codes existed stores the label
 *      itself, so both resolve — see `labelFor`.
 *   2. When the next examination is due. Months, added to a calendar date. Not
 *      182 days: the reference certificate goes 01/05/2025 -> 01/11/2025, and
 *      that is six calendar months.
 *   3. What the report says. The four statutory questions are a property of the
 *      type, not of the machine: a 12-monthly examination answers "within an
 *      interval of 12 months? YES".
 */

export type ExamType = {
  /** what is stored on `inspections.examination_type` */
  code: string;
  /** what is printed on the certificate and shown in the dropdown */
  label: string;
  /** calendar months to the next due date; null = this type sets none */
  defaultIntervalMonths: number | null;
  sortOrder: number;
  /** the four statutory yes/no answers this type asserts */
  answers: ExamAnswers;
  /**
   * Which report layout this type prints (migration 022). Optional because a
   * type cached on a device before report types existed has no value — the
   * screen then treats it as 'LOLER', the statutory form, which is what it
   * printed before.
   */
  reportType?: string | null;
};

export type ExamAnswers = {
  within_6_months: 'YES' | 'NO';
  within_12_months: 'YES' | 'NO';
  exam_scheme: 'YES' | 'NO';
  exceptional_circumstances: 'YES' | 'NO';
  /** "Is this the first examination after installation or assembly at a new site?" */
  first_after_install?: 'YES' | 'NO';
};

/** What a fresh install offers before anybody edits the list (migration 020). */
export const FALLBACK_EXAM_TYPES: ExamType[] = [
  {
    code: 'THOROUGH_6M',
    label: 'Thorough examination (6 monthly)',
    defaultIntervalMonths: 6,
    sortOrder: 10,
    answers: {
      within_6_months: 'YES',
      within_12_months: 'NO',
      exam_scheme: 'NO',
      exceptional_circumstances: 'NO',
    },
  },
  {
    code: 'THOROUGH_12M',
    label: 'Thorough examination (12 monthly)',
    defaultIntervalMonths: 12,
    sortOrder: 20,
    answers: {
      within_6_months: 'NO',
      within_12_months: 'YES',
      exam_scheme: 'NO',
      exceptional_circumstances: 'NO',
    },
  },
  {
    code: 'EXCEPTIONAL',
    label: 'Thorough examination after exceptional circumstances',
    defaultIntervalMonths: null,
    sortOrder: 30,
    answers: {
      within_6_months: 'NO',
      within_12_months: 'NO',
      exam_scheme: 'NO',
      exceptional_circumstances: 'YES',
    },
  },
];

/**
 * The label to print for a stored examination type.
 *
 * A stored value may be a code (new rows) or the label itself (rows written
 * before the code existed, and anything imported). Checking both means a
 * certificate is never printed with "THOROUGH_6M" on it, and an unrecognised
 * phrase is printed exactly as it was recorded rather than being replaced with
 * something invented.
 */
export function labelFor(stored: string | null | undefined, types: ExamType[]): string {
  const v = (stored ?? '').trim();
  if (!v) return '';
  const hit = types.find(
    (t) => t.code.toLowerCase() === v.toLowerCase() || t.label.toLowerCase() === v.toLowerCase()
  );
  return hit ? hit.label : v;
}

/** The type behind a stored value, or null if the list has never heard of it. */
export function findType(
  stored: string | null | undefined,
  types: ExamType[]
): ExamType | null {
  const v = (stored ?? '').trim().toLowerCase();
  if (!v) return null;
  return (
    types.find((t) => t.code.toLowerCase() === v || t.label.toLowerCase() === v) ?? null
  );
}

/**
 * Add calendar months to a date, clamping the day.
 *
 * `Date.setMonth` rolls over: 31 January + 1 month is 3 March, which is a
 * nonsense next-due date. The clamp takes 31 January to 28/29 February instead.
 *
 * The time of day is dropped: a next-due date is a date, and the certificate
 * prints it as one. Working in UTC keeps a machine in a different timezone from
 * printing a different day from the one the office sees.
 */
export function addMonths(date: Date, months: number): Date {
  const y = date.getUTCFullYear();
  const m = date.getUTCMonth();
  const d = date.getUTCDate();

  const targetMonth = m + months;
  const targetYear = y + Math.floor(targetMonth / 12);
  const monthIndex = ((targetMonth % 12) + 12) % 12;

  // The last day of the target month: day 0 of the month after it.
  const lastDay = new Date(Date.UTC(targetYear, monthIndex + 1, 0)).getUTCDate();

  return new Date(Date.UTC(targetYear, monthIndex, Math.min(d, lastDay)));
}

/**
 * The next due date for an examination of this type.
 *
 * Returns null when the type sets no interval of its own — an examination after
 * exceptional circumstances is the case. The certificate then prints no next
 * due date, which is honest: the competent person sets that one, not the scheme.
 */
export function nextDueFor(
  examinedAt: Date,
  type: ExamType | null
): Date | null {
  if (!type || type.defaultIntervalMonths === null) return null;
  return addMonths(examinedAt, type.defaultIntervalMonths);
}

/** `dd/mm/yyyy`, which is what the reference report prints. */
export function ukDate(d: Date | null | undefined): string {
  if (!d || Number.isNaN(d.getTime())) return '';
  const day = String(d.getUTCDate()).padStart(2, '0');
  const month = String(d.getUTCMonth() + 1).padStart(2, '0');
  return `${day}/${month}/${d.getUTCFullYear()}`;
}

/** The default answers for a type when the row has none stored (older rows). */
export function answersFor(type: ExamType | null): ExamAnswers {
  if (type) return type.answers;
  return {
    within_6_months: 'NO',
    within_12_months: 'NO',
    exam_scheme: 'NO',
    exceptional_circumstances: 'NO',
  };
}
