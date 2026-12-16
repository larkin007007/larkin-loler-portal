/**
 * The three values `documents.visibility` may hold, in words a person reads.
 *
 * Kept in one place because the same enum is printed in two tables (the asset
 * page's document list and the documents register) and the raw value is not
 * self-explanatory: `public_summary` reads like a filename, and the difference
 * between it and `customer` is the difference between "on the label page" and
 * "no".
 *
 * The database is the control (schema.sql CHECK, migration 004's public
 * function); this only decides what the label under the word says.
 */

export type DocVisibility = 'internal' | 'customer' | 'public_summary';

const LABEL: Record<string, string> = {
  internal: 'staff only',
  customer: 'staff + customer',
  public_summary: 'may show on the public label page',
};

const TITLE: Record<string, string> = {
  internal: 'Only signed-in staff can download this.',
  customer: 'This customer’s own users can download it. Never the public.',
  public_summary:
    'May be shown to anyone who scans the label — subject to the customer’s public visibility setting. Only photographs of the equipment can ever be public; a defect photograph cannot.',
};

export function visibilityLabel(v: string): string {
  return LABEL[v] ?? v;
}

export function visibilityTitle(v: string): string {
  return TITLE[v] ?? 'Who may download this document';
}
