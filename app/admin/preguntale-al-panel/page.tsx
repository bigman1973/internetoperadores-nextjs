import { notFound,redirect } from 'next/navigation'
import PanelAssistant from '@/components/admin/m16/PanelAssistant'
import { exigirM16 } from '@/lib/m16/auth'
export const dynamic='force-dynamic'
export default async function PreguntaleAlPanel() {
  const acceso=await exigirM16()
  if(acceso.ok===false) { if(acceso.response.status===404)notFound();redirect('/admin') }
  return <PanelAssistant />
}
