import { isAdmin, type SessionUser } from './auth';

/**
 * The internal navigation, derived from the role the database returned.
 *
 * Spec Ch.2: "Three distinct shells, one design system." Ch.13: hiding a link
 * is not authorisation — every page behind these links calls requireAdmin()
 * itself, and the policies from migration 009 refuse the write regardless.
 * The nav is convenience, never the control.
 */
export function staffNav(user: SessionUser): { href: string; label: string }[] {
  const admin = isAdmin(user.role);
  return [
    { href: '/app', label: 'Asset register' },
    { href: '/app/due', label: 'Due & overdue' },
    { href: '/app/work-queue', label: 'Work queue' },
    { href: '/app/examine', label: 'Capture examination' },
    { href: '/app/queue', label: 'Upload queue' },
    { href: '/app/inspections', label: 'Awaiting approval' },
    { href: '/app/certificates', label: 'Certificates' },
    { href: '/app/documents', label: 'Documents' },
    { href: '/app/labels', label: 'Labels' },
    // Every staff role may add a customer — by hand and during an import
    // (migration 019). An examiner in front of a machine that is not on the
    // register needs to be able to put the customer it belongs to on it too.
    { href: '/app/customers', label: 'Customers' },
    // The list of examinations the organisation performs. Asked for 21 Dec 2026
    // ("need ability change test types i.e. add remove change. New screen for
    // this area") — it drives the capture screen's dropdown and the answers
    // printed on the report.
    { href: '/app/examination-types', label: 'Examination types' },
    { href: '/app/import', label: 'Import' },
    ...(admin
      ? [
          { href: '/app/users', label: 'Users' },
          { href: '/app/branding', label: 'Branding' },
        ]
      : []),
  ];
}

export function portalNav(): { href: string; label: string }[] {
  return [
    { href: '/portal', label: 'My assets' },
    { href: '/portal/certificates', label: 'Certificates' },
  ];
}
