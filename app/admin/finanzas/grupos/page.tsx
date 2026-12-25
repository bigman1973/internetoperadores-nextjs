import { notFound, redirect } from 'next/navigation';
import GroupsWithReports from '@/components/admin/m13/GroupsWithReports';
import '@/components/admin/m13/m13.css';
import { requireM13Access } from '@/lib/m13/access';
import { M13Error } from '@/lib/m13/contract';
export const dynamic = 'force-dynamic';
export default async function GroupsPage() {
  try { await requireM13Access(); } catch (error) {
    if (error instanceof M13Error && error.status === 404) notFound();
    if (error instanceof M13Error && error.status === 401) redirect('/login');
    if (error instanceof M13Error && error.status === 403) redirect('/admin');
    throw error;
  }
  return <GroupsWithReports />;
}
