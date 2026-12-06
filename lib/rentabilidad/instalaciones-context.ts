import { sourceHash, RentabilidadError } from './types';
import { assertInstallationRuntime } from './instalaciones-runtime';
/** Server-only preparation. Accepted Production carrier/snapshot precedence; never a Stage photo. */
export async function installationContext(q:(sql:string,args?:unknown[])=>Promise<any[]>,month:string) {
  const production=assertInstallationRuntime()==='PRODUCTION';
  let publicYear:unknown,publishedSnapshots:any[]=[],publicationHead:unknown=null;
  if(production){
    const {readBlocksPublicationHead}=await import('./production-blocks-publication');
    const published=await readBlocksPublicationHead({$queryRaw:(statement:any)=>q(statement.sql,statement.values)} as any);
    publicYear=published.payload.batch?.businessBlocksPublicYear;publishedSnapshots=published.payload.snapshots;publicationHead=published.head;
  }
  const accepted=publishedSnapshots.find(s=>s.month===month);
  const photos=accepted?[{...accepted,hash:sourceHash(accepted.payload)}]:await q("SELECT id,version,source_hash AS hash,payload FROM rentabilidad_snapshots WHERE month=$1 AND kind IN ('PROYECCION','CIERRE') ORDER BY (kind='PROYECCION') DESC,version DESC LIMIT 1",[month]);
  if(photos.length!==1)throw new RentabilidadError('INSTALLATION_ESTIMATE_SNAPSHOT_PENDING',409);
  const photo=photos[0];
  const {compactReportPresentation}=await import('./presentation');
  const {applyReportMode}=await import('./report');
  const report=compactReportPresentation(applyReportMode({...photo.payload,period:month},'real'));
  return {report,photo:{id:photo.id,version:photo.version,hash:photo.hash},publicationHead,
    options:{environment:production?'PRODUCTION' as const:'STAGING' as const,publicYear,publishedSnapshots}};
}
