import { notFound, redirect } from 'next/navigation';
import { requireRentabilidadPage } from '@/lib/rentabilidad/auth';
import { checkAdminAreaRead } from '@/lib/api-admin-area-read';
import { assertRedComponentesRuntime, getRedComponentesConfig } from '@/lib/rentabilidad/red-componentes-store';
import { redComponentesProductionConfigured, requireProductionRedComponentesAdmin } from '@/lib/rentabilidad/red-componentes-production';
import RedPropiaClient from './RedPropiaClient';
export const dynamic='force-dynamic';
export const revalidate=0;
export default async function RedPropiaPage({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}) {
  try{assertRedComponentesRuntime();}catch{notFound();}
  const auth=redComponentesProductionConfigured()?await requireProductionRedComponentesAdmin():await requireRentabilidadPage();
  if('error'in auth)redirect(auth.error.status===401?'/login':'/admin');
  const denied=await checkAdminAreaRead('admin.finanzas.analitica_costes',[],auth.session);
  if(denied)redirect('/admin');
  const params=await searchParams;
  const month=typeof params.month==='string'&&/^20\d{2}-(0[1-9]|1[0-2])$/.test(params.month)?params.month:'2026-11';
  return <RedPropiaClient initialData={await getRedComponentesConfig(month,auth.userId)}/>;
}
