import { Shell } from '@/components/Shell';
import { requireStaff, isAdmin } from '@/lib/auth';
import { ExamineClient } from './ExamineClient';

/**
 * Capture an examination.
 *
 * Spec Ch.7: "The environment, stated plainly" — no signal, gloves, one hand,
 * sunlight, time pressure, interruption. "First paint must not depend on the
 * network."
 *
 * The shell is server-rendered (the examiner is signed in, so the request is
 * authenticated), but the FORM ITSELF is a client component that reads and
 * writes IndexedDB only. Once the page has loaded, the network is optional.
 */
export default async function ExaminePage() {
  const user = await requireStaff();
  const admin = isAdmin(user.role);

  const nav = [
    { href: '/app', label: 'Asset register' },
    { href: '/app/examine', label: 'Capture examination' },
    { href: '/app/queue', label: 'Upload queue' },
    { href: '/app/inspections', label: 'Awaiting approval' },
    ...(admin ? [{ href: '/app/customers', label: 'Customers & users' }] : []),
  ];

  return (
    <Shell nav={nav} title="Capture examination" scope={admin ? 'admin' : 'examiner'}>
      <ExamineClient />
    </Shell>
  );
}
