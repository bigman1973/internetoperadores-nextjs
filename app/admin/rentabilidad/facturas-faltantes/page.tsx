import { requireRentabilidadPage } from '@/lib/rentabilidad/auth';
import { requireInvoiceAccess } from '@/lib/rentabilidad/invoice-native-permissions';
import InvoiceNativeIntakePanel from '../InvoiceNativeIntakePanel';
export const dynamic='force-dynamic';
export const revalidate=0;
export default async function InvoiceNativeMissingPage(){
 const auth=await requireRentabilidadPage();
 const access=await requireInvoiceAccess();
 const writable=!('error' in access)&&access.actorId===auth.userId&&access.canUpload&&process.env.FINANCE_DEPLOYMENT_READ_ONLY!=='1'&&process.env.IO_PRODUCTION_READ_ONLY!=='1';
 return <main><h1>Facturas faltantes · recepción documental</h1><p>Listado de recepción y estimado orientativo, no de gasto REAL. Los documentos recibidos quedan pendientes de publicación financiera nativa.</p>{'error' in access?<p role="alert">Recepción nativa no disponible en esta composición. No se ha consultado ni escrito ningún documento.</p>:<InvoiceNativeIntakePanel canUpload={writable}/>}</main>;
}
