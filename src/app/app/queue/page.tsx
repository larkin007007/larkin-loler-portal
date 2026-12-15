import { Shell } from '@/components/Shell';
import { requireStaff, isAdmin } from '@/lib/auth';
import { QueueClient } from './QueueClient';

/**
 * The upload queue.
 *
 * Spec Ch.7: "The offline queue is a designed screen, not a toast. It must show
 * what is pending, what has failed, what the examiner should do about a
 * failure, and a plain statement that work on the device will upload when
 * signal returns."
 *
 * It is a page with a URL, not an overlay. An examiner can point at it.
 */
export default async function QueuePage() {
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
    <Shell nav={nav} title="Upload queue" scope={admin ? 'admin' : 'examiner'}>
      <QueueClient />
    </Shell>
  );
}
