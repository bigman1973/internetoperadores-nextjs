import type { JsonRecord } from './types';
import { RentabilidadError, sourceHash } from './types';
import { buildAnnualServices, readAnnualServiceReport, type AnnualServiceSource, type AnnualServiceLine } from './annual-services';
import { businessBlocksStageConfigured } from './bloques-reader';
import { aliasDacast, attachDacastInvoiceEvidence, projectAnnualServicesReport, type DacastInvoiceEvidence } from './annual-services-projection';

type Query = (sql: string, args?: unknown[]) => Promise<JsonRecord[]>;
export type DacastAnnualServiceSource = AnnualServiceSource & { dacastInvoiceEvidence?: DacastInvoiceEvidence };
const day = (v: unknown): string => String(v ?? '').slice(0, 10);
/** Only the current staging panel's native evidence; no bank connector, source writer,
 * currency conversion, reconciliation, import, cache writer or scheduled work. */
export async function readAnnualServiceSource(query: Query, selectedMonth: string, asOfDate: string): Promise<DacastAnnualServiceSource | null> {
  if (!/^2026-(0[1-9]|1[0-2])$/.test(selectedMonth)) return null;
  const identity = await query("SELECT current_database() AS db,current_user AS usr,current_setting('transaction_read_only') AS ro,current_setting('transaction_isolation') AS isolation LIMIT 1");
  if (identity.length !== 1 || identity[0].db !== 'io_staging_finanzas' || identity[0].usr !== 'io_staging_finanzas' || identity[0].ro !== 'on' || identity[0].isolation !== 'repeatable read') throw new RentabilidadError('RENTABILIDAD_STAGING_REQUIRED', 404);
  const headers = await query(`SELECT id,isp_gestion_id,numero_documento AS number,fecha::text AS date,codigo_cliente AS client_code,id_cliente,base::text AS base
    FROM facturas WHERE nif_cif=$1 AND fecha>=$2::date AND fecha<$3::date
    AND numero_documento = ANY($4::text[]) ORDER BY fecha,id LIMIT 20`, ['P2507000D','2026-01-01','2027-01-01',['CLL26/1740','CLL26/1934','CLL26/2122']]);
  const october = headers.filter(h => h.number === 'CLL26/1740' && day(h.date) === '2026-10-01' && h.client_code === '000001' && Number(h.base) === 2100 && Number(h.id_cliente) === 681);
  if (october.length !== 1) return null;
  const invoices = await query(`SELECT id::text,num_factura AS number,fecha::text AS date,base::text AS base,estado AS state
    FROM facturas_recibidas WHERE id::text=$1 AND num_factura=$2 AND fecha::date=$3::date LIMIT 2`, ['f1f5324b-5624-469c-8b44-bcc6567766a1','231001','2026-10-08']);
  let dacastInvoiceEvidence: DacastInvoiceEvidence | undefined;
  if (invoices.length === 1 && invoices[0].id === 'f1f5324b-5624-469c-8b44-bcc6567766a1'
    && invoices[0].number === '231001' && day(invoices[0].date) === '2026-10-08' && invoices[0].state === 'RECHAZADA') {
    const candidates = await query(`SELECT id::text,proveedor AS provider,num_factura AS number,fecha::date::text AS date,base::text AS base,
      estado::text AS state,calidad::text AS quality,naturaleza_documento::text AS nature,copia_de_id AS "copyOfId",
      conflicto_identidad AS "identityConflict",duplicado_externo AS "externalDuplicate",
      lineas_detalle AS "lineasDetalle",datos_ocr_raw AS "datosOcrRaw",archivo_url AS "authenticatedWebUrl",
      onedrive_item_id AS "pdfItemId",onedrive_drive_id AS "pdfDriveId"
      FROM facturas_recibidas WHERE num_factura=$1 AND fecha::date=$2::date ORDER BY id LIMIT 20`, ['231328','2026-10-26']);
    // A saturated census is not complete proof. No JSON SQL casts on native TEXT.
    dacastInvoiceEvidence = { original: { id: invoices[0].id, number: invoices[0].number, date: day(invoices[0].date), state: invoices[0].state },
      candidates: candidates.length < 20 ? candidates.filter(row => aliasDacast(row.provider)) : [] };
  }
  const charges = await query(`SELECT id::text,fecha_operacion::text AS operation_date,fecha_valor::text AS value_date,importe::text AS amount,tercero,conciliado,factura_id::text AS invoice_id,duplicado_de_id::text AS duplicate_id
    FROM movimientos_bancarios WHERE id::text=$1 AND fecha_valor::date=$2::date LIMIT 2`, ['13c60ed8-4044-4dee-bc25-c1b96b541a7d','2026-10-27']);
  const nativeInvoice = invoices.length === 1 && Number.isFinite(Number(invoices[0].base)) ? { id: invoices[0].id, number: invoices[0].number, date: day(invoices[0].date), amount: Number(invoices[0].base), status: dacastInvoiceEvidence ? 'REFERENCIA' as const : 'PENDIENTE' as const } : null;
  const charge = charges.length === 1 && charges[0].duplicate_id === null && Number(charges[0].amount) < 0 && /dacast/i.test(String(charges[0].tercero ?? '')) ? charges[0] : null;
  // The card suffix is a user declaration, never read/expose the full card/account text.
  const bankCharge = charge ? { id: charge.id, operationDate: day(charge.operation_date), valueDate: day(charge.value_date), amount: Number(charge.amount), merchant: 'Dacast', cardLast4: '6440', reconciled: charge.conciliado === true } : null;
  const lines: AnnualServiceLine[] = headers.flatMap(h => {
    if (h.client_code !== '000001' || Number(h.id_cliente) !== 681) return [];
    const month = day(h.date).slice(0,7);
    if (h.number === 'CLL26/1740' && Number(h.base) === 2100) return [
      { contractCode:'4922' as const,invoiceNumber:h.number,month,amount:2000,currency:'EUR' as const,role:'LICENSE' as const,source:'NATIVE_HEADER_DECLARATION_MAP' as const,state:'DECLARADO' as const },
      { contractCode:'4923' as const,invoiceNumber:h.number,month,amount:100,currency:'EUR' as const,role:'SUPPORT' as const,source:'NATIVE_HEADER_DECLARATION_MAP' as const,state:'DECLARADO' as const },
    ];
    if (['CLL26/1934','CLL26/2122'].includes(h.number) && Number(h.base) === 100) return [{contractCode:'4923' as const,invoiceNumber:h.number,month,amount:100,currency:'EUR' as const,role:'SUPPORT' as const,source:'NATIVE_HEADER_DECLARATION_MAP' as const,state:'DECLARADO' as const}];
    return [];
  });
  const costConfirmation={amount:1834.58,serviceAmount:1781.15,commissionAmount:53.43,currency:'EUR' as const,month:'2026-10' as const,confirmedBy:'VICTOR' as const,confirmedAt:'2026-12-09T23:22:20+01:00' as const};
  // State is a new evidence projection, not part of the frozen legacy hash.
  const legacyInvoices=invoices.map(({state,...invoice})=>invoice);
  return { sourceHash:sourceHash({headers,invoices:legacyInvoices,charges,costConfirmation,policy:'VICTOR_20261209_2322_DACAST_REAL_NO_SPREAD',...(dacastInvoiceEvidence ? {dacastInvoiceEvidence} : {})}),selectedMonth,asOfDate,nativeCustomerId:681,fichaReference:null,nativeInvoice,bankCharge,lines,costConfirmation,
    ...(dacastInvoiceEvidence ? {dacastInvoiceEvidence} : {}),
    declaredInvoice:{number:'231328',date:'2026-10-26',amount:1980,currency:'USD',periodStart:'2026-10-26',periodEnd:'2027-10-26'},
    headerCandidates:headers.map(h=>({invoiceNumber:h.number,month:day(h.date).slice(0,7),amount:Number(h.base)})) };
}
export async function readAnnualServicesReports<T extends JsonRecord>(reports: T[], expected?:{revision:string}): Promise<T[]> {
  const eligible=reports.filter(r=>r.mode==='real'&&/^2026-(0[1-9]|1[0-2])$/.test(String(r.period)));
  if (!reports.length || !businessBlocksStageConfigured() || !eligible.length) return reports;
  const { requireRentabilidadAdmin } = await import('./auth');
  const auth = await requireRentabilidadAdmin();
  if ('error' in auth) throw new RentabilidadError('RENTABILIDAD_ACCESS_REQUIRED',auth.error.status);
  const { prisma } = await import('../prisma');
  const month = String(eligible[0].period);
  const { readDetailCache, readPublishedDetailReports } = await import('./detail-cache-store');
  const sealed=await readDetailCache(month,'real');
  if(!sealed)throw new RentabilidadError('ANNUAL_SERVICE_SEALED_BASE_MISSING',503);
  const revision=expected?.revision??eligible[0].controls?.reconciliationReadSeal?.revision;
  if(typeof revision!=='string'||!/^[1-9]\d*$/.test(revision)||sealed.revision!==revision
    ||eligible.some(r=>r.controls?.reconciliationReadSeal&&r.controls.reconciliationReadSeal.revision!==revision))throw new RentabilidadError('ANNUAL_SERVICE_REVISION_MISMATCH',409);
  const months=Array.from({length:12},(_,i)=>`2026-${String(i+1).padStart(2,'0')}`);
  const sealedReports=await readPublishedDetailReports(months,revision);
  if(eligible.some(r=>{const own=sealedReports.find(s=>s.period===r.period);return !own||!r.snapshot||!own.snapshot||sourceHash(r.snapshot)!==sourceHash(own.snapshot);} ))throw new RentabilidadError('ANNUAL_SERVICE_SNAPSHOT_MISMATCH',409);
  const { readReconciliationReports } = await import('./reconciliation-report');
  const monthlyReports=await readReconciliationReports(sealedReports,{revision});
  const source = await prisma.$transaction(async tx=>{
    await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
    return readAnnualServiceSource((sql,args=[])=>tx.$queryRawUnsafe<JsonRecord[]>(sql,...args),month,new Date().toISOString().slice(0,10));
  },{isolationLevel:'RepeatableRead',timeout:15000,maxWait:5000});
  if (!source) return reports;
  return reports.map(report=>{
    if (!eligible.includes(report)) return report;
    const own: DacastAnnualServiceSource = {...source, selectedMonth:String(report.period)};
    const contracts = Array.isArray(report.clients) ? report.clients.flatMap((c:any)=>Array.isArray(c.contracts)?c.contracts:[]) : [];
    own.templus = Object.fromEntries(['4922','4923'].map(code=>{
      const k=contracts.find((k:any)=>String(k.contractCode)===code);
      const values=(Array.isArray(k?.costSources)?k.costSources:[]).filter((s:any)=>s.component==='TEMPLUS').map((s:any)=>s.amount);
      return [code,values.length && values.every((v:any)=>typeof v==='number'&&Number.isFinite(v))?values.reduce((a:number,b:number)=>a+b,0):null];
    }));
    const dto=buildAnnualServices(own);
    if (own.dacastInvoiceEvidence) attachDacastInvoiceEvidence(dto,own.dacastInvoiceEvidence);
    const projected=projectAnnualServicesReport(report,dto,{environment:'STAGING',sourceHash:dto.controls.sourceHash,monthlyReports,
      ...(own.dacastInvoiceEvidence ? {dacastInvoiceEvidence:own.dacastInvoiceEvidence} : {})});
    dto.controls.financialProjectionApplied=projected.controls?.annualServicesFinancial?.version==='PR25_DACAST_FINANCIAL_V1';
    if(dto.controls.financialProjectionApplied)dto.notes[0]='Proyección financiera staging aplicada: licencia y coste en octubre, sin mensualizar. Esta tarjeta anual no se suma de nuevo a los bloques.';
    return readAnnualServiceReport(projected,dto);
  });
}
export async function readAnnualServicesRuntime<T extends JsonRecord>(report:T,expected?:{revision:string}):Promise<T>{return (await readAnnualServicesReports([report],expected))[0];}
