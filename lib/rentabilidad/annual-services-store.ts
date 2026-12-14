import type { JsonRecord } from './types';
import { RentabilidadError, sourceHash } from './types';
import { buildAnnualServices, readAnnualServiceReport, type AnnualServiceSource, type AnnualServiceLine } from './annual-services';
import { businessBlocksStageConfigured } from './bloques-reader';
import { projectAnnualServicesReport } from './annual-services-projection';

type Query = (sql: string, args?: unknown[]) => Promise<JsonRecord[]>;
const day = (v: unknown): string => String(v ?? '').slice(0, 10);
/** Only the current staging panel's native evidence; no bank connector, source writer,
 * currency conversion, reconciliation, import, cache writer or scheduled work. */
export async function readAnnualServiceSource(query: Query, selectedMonth: string, asOfDate: string): Promise<AnnualServiceSource | null> {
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
  const charges = await query(`SELECT id::text,fecha_operacion::text AS operation_date,fecha_valor::text AS value_date,importe::text AS amount,tercero,conciliado,factura_id::text AS invoice_id,duplicado_de_id::text AS duplicate_id
    FROM movimientos_bancarios WHERE id::text=$1 AND fecha_valor::date=$2::date LIMIT 2`, ['13c60ed8-4044-4dee-bc25-c1b96b541a7d','2026-10-27']);
  const nativeInvoice = invoices.length === 1 && Number.isFinite(Number(invoices[0].base)) ? { id: invoices[0].id, number: invoices[0].number, date: day(invoices[0].date), amount: Number(invoices[0].base), status: 'PENDIENTE' as const } : null;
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
  return { sourceHash:sourceHash({headers,invoices,charges,costConfirmation,policy:'VICTOR_20261209_2322_DACAST_REAL_NO_SPREAD'}),selectedMonth,asOfDate,nativeCustomerId:681,fichaReference:null,nativeInvoice,bankCharge,lines,costConfirmation,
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
    const own: AnnualServiceSource = {...source, selectedMonth:String(report.period)};
    const contracts = Array.isArray(report.clients) ? report.clients.flatMap((c:any)=>Array.isArray(c.contracts)?c.contracts:[]) : [];
    own.templus = Object.fromEntries(['4922','4923'].map(code=>{
      const k=contracts.find((k:any)=>String(k.contractCode)===code);
      const values=(Array.isArray(k?.costSources)?k.costSources:[]).filter((s:any)=>s.component==='TEMPLUS').map((s:any)=>s.amount);
      return [code,values.length && values.every((v:any)=>typeof v==='number'&&Number.isFinite(v))?values.reduce((a:number,b:number)=>a+b,0):null];
    }));
    const dto=buildAnnualServices(own);
    const projected=projectAnnualServicesReport(report,dto,{environment:'STAGING',sourceHash:dto.controls.sourceHash,monthlyReports});
    dto.controls.financialProjectionApplied=projected.controls?.annualServicesFinancial?.version==='PR25_DACAST_FINANCIAL_V1';
    if(dto.controls.financialProjectionApplied)dto.notes[0]='Proyección financiera staging aplicada: licencia y coste en octubre, sin mensualizar. Esta tarjeta anual no se suma de nuevo a los bloques.';
    return readAnnualServiceReport(projected,dto);
  });
}
export async function readAnnualServicesRuntime<T extends JsonRecord>(report:T,expected?:{revision:string}):Promise<T>{return (await readAnnualServicesReports([report],expected))[0];}

export interface ProductionAnnualServicesEvidence {
  dto: import('./annual-services').AnnualServicesDTO;
  identity: NonNullable<import('./annual-services-projection').AnnualServicesProjectionSource['productionIdentity']>;
  sourceHash: string;
}
/** Optional native capability. A DTO/identity must already be carried by sealed
 * Production DETAIL controls; no copied staging UUID, inferred invoice/payment
 * relation, amount/name lookup or assignment to invoice 231328 is accepted. */
export async function readProductionAnnualServicesEvidence(query: Query, reports: readonly JsonRecord[]): Promise<ProductionAnnualServicesEvidence | null> {
  const identity = await query("SELECT current_database() AS db,current_user AS usr,current_setting('transaction_read_only') AS ro,current_setting('transaction_isolation') AS isolation,current_setting('session_replication_role') AS replication LIMIT 1");
  if (identity.length !== 1 || identity[0].db !== 'railway' || identity[0].usr !== 'postgres' || identity[0].ro !== 'on'
    || identity[0].isolation !== 'repeatable read' || identity[0].replication !== 'origin') throw new RentabilidadError('ANNUAL_SERVICE_PRODUCTION_IDENTITY_REQUIRED', 403);
  const capabilities = reports.map(r => r.controls?.annualServicesProductionEvidence).filter(Boolean);
  if (!capabilities.length) return null; // preserve native costs/evidence; never auto-load a decision
  if (new Set(capabilities.map(c => sourceHash(c))).size !== 1) throw new RentabilidadError('ANNUAL_SERVICE_PRODUCTION_EVIDENCE_CONFLICT', 409);
  const c = capabilities[0] as ProductionAnnualServicesEvidence;
  const id = c.identity, dto = c.dto;
  if (!id || !dto || dto.controls?.source !== 'READONLY_PRODUCTION_EVIDENCE' || dto.controls.sourceHash !== c.sourceHash
    || !/^[a-f0-9]{64}$/.test(c.sourceHash) || !id.invoiceId || !id.bankId || id.invoiceId === 'f1f5324b-5624-469c-8b44-bcc6567766a1'
    || id.bankId === '13c60ed8-4044-4dee-bc25-c1b96b541a7d' || !Number.isSafeInteger(id.nativeCustomerId)) throw new RentabilidadError('ANNUAL_SERVICE_PRODUCTION_EVIDENCE_INVALID', 409);
  const invoice = dto.invoices.filter(i => i.id === id.invoiceId && i.source === 'NATIVE');
  const bank = dto.charges.filter(b => b.id === id.bankId && b.source === 'NATIVE_BANK_MOVEMENT');
  if (invoice.length !== 1 || bank.length !== 1 || !dto.costConfirmation) throw new RentabilidadError('ANNUAL_SERVICE_PRODUCTION_EVIDENCE_INVALID', 409);
  const invoices = await query(`SELECT id::text,num_factura AS number,fecha::date::text AS date,base::text AS base,estado AS state,proveedor AS provider
    FROM public.facturas_recibidas WHERE id::text=$1 LIMIT 2`, [id.invoiceId]);
  const charges = await query(`SELECT id::text,fecha_operacion::date::text AS operation_date,fecha_valor::date::text AS value_date,importe::text AS amount,
    tercero AS merchant,conciliado AS reconciled,factura_id::text AS invoice_id,duplicado_de_id::text AS duplicate_id
    FROM public.movimientos_bancarios WHERE id::text=$1 LIMIT 2`, [id.bankId]);
  if (invoices.length !== 1 || charges.length !== 1 || invoices[0].id !== invoice[0].id || invoices[0].number !== invoice[0].number
    || invoices[0].date !== invoice[0].date || Number(invoices[0].base) !== invoice[0].amount || !/dacast/i.test(String(invoices[0].provider))
    || charges[0].duplicate_id !== null || charges[0].operation_date !== bank[0].operationDate || charges[0].value_date !== bank[0].valueDate
    || !/dacast/i.test(String(charges[0].merchant)) || Number(charges[0].amount) >= 0 || -Number(charges[0].amount) !== bank[0].amount
    || charges[0].reconciled !== bank[0].reconciled || bank[0].invoiceId !== null || bank[0].commissionAdded !== false) throw new RentabilidadError('ANNUAL_SERVICE_PRODUCTION_SOURCE_CHANGED', 409);
  const contracts = reports.flatMap(r => (r.clients ?? []).flatMap((client: any) => (client.contracts ?? []).map((k: any) => ({ client, k }))));
  for (const code of ['4922','4923']) {
    const own = contracts.filter(k => String(k.k.contractCode) === code);
    if (!own.length || own.some(k => String(k.client.clientCode) !== id.clientCode || k.k.clientCif !== id.clientCif)) throw new RentabilidadError('ANNUAL_SERVICE_PRODUCTION_CUSTOMER_UNPROVEN', 409);
  }
  return JSON.parse(JSON.stringify(c));
}
/** Annual capability is output evidence, not a panel assignment. Without it the
 * accepted Production report remains intact; no synthetic charge/cost is loaded. */
export function projectProductionAnnualServicesReports<T extends JsonRecord>(reports: T[], evidence: ProductionAnnualServicesEvidence | null): T[] {
  if (!evidence) return reports;
  return reports.map(report => {
    const dto = JSON.parse(JSON.stringify(evidence.dto)) as import('./annual-services').AnnualServicesDTO;
    dto.selectedMonth = String(report.period);
    for (const contract of dto.contracts) {
      const own = (report.clients ?? []).flatMap((c: any) => c.contracts ?? []).find((k: any) => String(k.contractCode) === contract.contractCode);
      const costs = (own?.costSources ?? []).filter((s: any) => s.component === 'TEMPLUS');
      contract.templus.amount = costs.length && costs.every((s: any) => typeof s.amount === 'number' && Number.isFinite(s.amount))
        ? costs.reduce((sum: number, s: any) => sum + s.amount, 0) : null;
      contract.templus.state = contract.templus.amount === null ? 'PENDIENTE' : 'ESTIMADO';
    }
    const projected = projectAnnualServicesReport(report, dto, { environment: 'PRODUCTION', sourceHash: evidence.sourceHash, monthlyReports: reports, productionIdentity: evidence.identity });
    dto.controls.financialProjectionApplied = projected.controls?.annualServicesFinancial?.environment === 'PRODUCTION';
    return readAnnualServiceReport(projected, dto);
  });
}
