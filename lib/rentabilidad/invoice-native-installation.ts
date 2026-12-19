import { invoiceNativeRuntime } from './invoice-native-runtime';
import { invoiceNativeContext } from './invoice-native-context';
import { InvoiceIntakeError } from './invoice-native-helpers';
type Tx = { $queryRaw: any; $queryRawUnsafe: (sql: string, ...args: any[]) => Promise<any[]> };
export const INVOICE_NATIVE_TABLES = ['invoice_grants','invoice_requirements','invoice_receipts','invoice_periods','invoice_audit','invoice_annulments','invoice_annulment_audit'] as const;
const fail = (code: string, status = 409): never => { throw new InvoiceIntakeError(code, status); };
/** This private gate never calls/replaces Stage guards, never changes flags and
 * never claims that an installed table or completed job proves source consumption. */
export function assertInvoiceNativePreparedRuntime(write = false): void {
  if (invoiceNativeRuntime(false).environment !== 'PRODUCTION' || process.env.RENTABILIDAD_PRODUCTION_READ_ONLY !== '1') fail('INVOICE_NATIVE_PRODUCTION_REQUIRED',404);
  if (write && (process.env.FINANCE_DEPLOYMENT_READ_ONLY === '1' || process.env.IO_PRODUCTION_READ_ONLY === '1')) fail('INVOICE_READ_ONLY',403);
}
export async function invoiceNativeSourceRevision(query: (sql: string,args?: any[]) => Promise<any[]>): Promise<string> {
  const rows = await query("SELECT revision::text AS revision FROM public.rentabilidad_production_fast_revisions WHERE graph='production-business-blocks-publication-pin18-v1' ORDER BY revision DESC LIMIT 1");
  if(rows.length!==1||! /^[1-9]\d*$/.test(rows[0].revision))fail('INVOICE_NATIVE_SOURCE_REVISION_REQUIRED');
  return rows[0].revision;
}
/** All checks run on the actual caller transaction/connection. No install, DDL,
 * source UPDATE, synthetic revision, publisher call or Graph mutation occurs. */
export async function assertInvoiceNativeInstallation(tx: Tx, write = true): Promise<void> {
  assertInvoiceNativePreparedRuntime(write);
  const context=invoiceNativeContext();
  const identity=await tx.$queryRawUnsafe("SELECT current_database() AS db,current_user AS usr,session_user AS session_user,current_setting('session_replication_role') AS replication,current_setting('transaction_read_only') AS ro,current_setting('transaction_isolation') AS isolation LIMIT 1");
  if(identity.length!==1||identity[0].db!=='railway'||identity[0].usr!=='postgres'||identity[0].session_user!=='postgres'||identity[0].replication!=='origin'||identity[0].ro!==(write?'off':'on')||identity[0].isolation!==(write?'serializable':'repeatable read'))fail('INVOICE_NATIVE_TRANSACTION_REQUIRED',403);
  const tables=await tx.$queryRawUnsafe("SELECT n AS name,to_regclass('rentabilidad_intake_native.'||n) IS NOT NULL AS installed FROM unnest($1::text[]) n ORDER BY n LIMIT 7",[...INVOICE_NATIVE_TABLES]);
  if(tables.length!==7||tables.some((r:any)=>!INVOICE_NATIVE_TABLES.includes(r.name)||r.installed!==true)||new Set(tables.map((r:any)=>r.name)).size!==7)fail('INVOICE_NATIVE_SCHEMA_REQUIRED');
  const fks=await tx.$queryRawUnsafe(`SELECT c.conrelid::regclass::text AS source,a.attname AS column_name,c.confrelid::regclass::text AS target,c.convalidated AS valid
    FROM pg_catalog.pg_constraint c JOIN pg_catalog.pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=ANY(c.conkey)
    WHERE c.contype='f' AND c.conrelid IN (to_regclass('rentabilidad_intake_native.invoice_receipts'),to_regclass('rentabilidad_intake_native.invoice_periods'),to_regclass('rentabilidad_intake_native.invoice_annulments'))
      AND a.attname IN ('revision','source_revision','final_revision') ORDER BY source,column_name LIMIT 5`);
  const required=['invoice_receipts:revision','invoice_periods:revision','invoice_annulments:source_revision','invoice_annulments:final_revision'];
  if(fks.length!==4||fks.some((f:any)=>!f.valid||f.target.replace(/^public\./,'')!=='rentabilidad_production_fast_revisions')||required.some(k=>!fks.some((f:any)=>`${f.source.split('.').at(-1)}:${f.column_name}`===k)))fail('INVOICE_NATIVE_FOREIGN_KEYS_REQUIRED');
  const guards=await tx.$queryRawUnsafe(`SELECT count(*)::int AS count FROM pg_catalog.pg_trigger WHERE tgenabled='A' AND NOT tgisinternal AND tgqual IS NULL AND tgnargs=0 AND
    ((tgrelid=to_regclass('public.facturas_recibidas') AND tgname='rentabilidad_production_fast_revision' AND tgtype=62 AND tgfoid=to_regprocedure('public.rentabilidad_production_fast_bump()'))
      OR (tgrelid=to_regclass('public.rentabilidad_production_fast_revisions') AND tgname='rentabilidad_derived_revision' AND tgfoid=to_regprocedure('rentabilidad_derived.after_revision_insert()'))) LIMIT 1`);
  if(guards[0]?.count!==2)fail('INVOICE_PUBLICATION_CHAIN_REQUIRED');
  const nativeGuards=await tx.$queryRawUnsafe(`SELECT t.tgrelid::regclass::text AS relation,t.tgname AS name FROM pg_catalog.pg_trigger t
    JOIN pg_catalog.pg_proc p ON p.oid=t.tgfoid JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='rentabilidad_intake_native' AND t.tgenabled='A' AND NOT t.tgisinternal AND t.tgqual IS NULL AND t.tgnargs=0 ORDER BY relation,name LIMIT 101`);
  if(nativeGuards.length>=101||INVOICE_NATIVE_TABLES.some(n=>!nativeGuards.some((g:any)=>g.relation===`rentabilidad_intake_native.${n}`))||!['invoice_receipts','invoice_annulments'].every(n=>nativeGuards.some((g:any)=>g.relation===`rentabilidad_intake_native.${n}`&&g.name==='invoice_native_atomic_integrity')))fail('INVOICE_NATIVE_GUARDS_REQUIRED');
  const [{ readProductionRuntimeSource, productionRuntimeInstalled },{ readBlocksSourcePin }] = await Promise.all([import('./runtime-presentation-production'),import('./production-blocks-publication')]);
  if(!await productionRuntimeInstalled(tx as any))fail('INVOICE_NATIVE_CURRENT_PUBLICATION_REQUIRED');
  const current=await readProductionRuntimeSource((s,a=[])=>tx.$queryRawUnsafe(s,...a)),expected=context.expected;
  if(current.revision!==expected.revision||current.sourceHash!==expected.sourceHash||JSON.stringify(current.publication)!==JSON.stringify(expected.publication)||await readBlocksSourcePin(tx as any)!==expected.sourcePin18)fail('INVOICE_NATIVE_SOURCE_HEAD_CHANGED');
}
export async function assertInvoiceNativeProviderInstallation(): Promise<void> {
  const { prisma }=await import('../prisma');
  await prisma.$transaction(async tx=>{await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');await assertInvoiceNativeInstallation(tx,false);},{isolationLevel:'RepeatableRead',timeout:20000});
}
