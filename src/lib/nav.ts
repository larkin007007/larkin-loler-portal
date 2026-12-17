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
    ...(admin
      ? [
          { href: '/app/customers', label: 'Customers' },
          { href: '/app/import', label: 'Import' },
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
