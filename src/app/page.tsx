import { redirect } from 'next/navigation';
import { getSession, isStaff } from '@/lib/auth';

export default async function Home() {
  const user = await getSession();
  if (!user) redirect('/login');
  if (isStaff(user.role)) redirect(user.role === 'examiner' ? '/app' : '/app');
  redirect('/portal');
}
