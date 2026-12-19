import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'
import { assessConfirmingLiquidationEvidence as assess, hashConfirmingLiquidationEvidence as hash, type ConfirmingAccountProof, type ConfirmingLiquidationEvidence } from '../lib/finanzas/confirming-liquidation-core'
import { loadArchivedConfirmingLiquidation as load } from '../lib/finanzas/confirming-liquidation-loader'
import { persistConfirmingLiquidationEvidenceTx as persist } from '../lib/finanzas/confirming-liquidation-persist'
import { readConfirmingPaidInvoiceEvidence as paid } from '../lib/finanzas/confirming-paid-evidence'
import { readDraxtonFinancialCosts as financial } from '../lib/rentabilidad/draxton-financial-cost-reader'


// Historical hashes captured before pruebaCuenta was introduced; synthetic fixtures only.
const HISTORICAL_HASHES = ["ddd291d6a742dda2c539fda244c8767d23233c24163d8c09a7a21a0910b1a771","fd8b5943bfb8df07ef2df0df998563d58a001b62cb303056e2ab808981327c7e","d267916c704efaffa5bc649ec9088ed31da19304cb1edb62030773d8fd6a6844"]
function oldHash(e:any):string { return HISTORICAL_HASHES[sessions.findIndex(([date])=>date===e.fechaLiquidacion)] }

const account='11111111-1111-4111-8111-111111111111', audit='22222222-2222-4222-8222-222222222222', movement='33333333-3333-4333-8333-333333333333'
// Entirely synthetic BBVA IBAN, calculated from an artificial BBAN, no real private account.
const bban='01820000000000000000'
let rem=0; for(const digit of bban+'142800') rem=(rem*10+Number(digit))%97
const iban='ES'+String(98-rem).padStart(2,'0')+bban
const proof:ConfirmingAccountProof={schema:'CONFIRMING_BBVA_ACCOUNT_PROOF_V1',metodo:'AUDITORIA_IBAN_Y_ABONO_EXACTO',cuentaId:account,auditoriaId:audit,movimientoId:movement,ibanDocumental:iban,fechaAbono:'2026-10-07',netoAbonoCentimos:1837960}
const sessions=[['2026-09-04',4356744,4304468],['2026-10-07',1860869,1837960],['2026-12-14',2227144,2200120]] as const
function fixture(index=1, withProof=true):any {
 const [date,nominal,net]=sessions[index], interest=nominal-net
 const e:any={id:'synthetic-liquidation',confirmingId:'synthetic-confirming',banco:'BBVA',tipoDocumento:'LIQUIDACION',estadoDocumental:'CUADRA',fechaLiquidacion:date,cuentaDepositariaId:account,
 documentos:[{id:'synthetic-doc',rol:'LIQUIDACION_PDF',facturaRecibidaId:'synthetic-confirming',hashBinario:'a'.repeat(64),procedencia:'ARCHIVO_DESCARGADO_CONTROLADO',archivoControladoId:'synthetic-controlled',oneDriveDriveId:'synthetic-drive',oneDriveItemId:'synthetic-item',nombreOriginal:'synthetic.pdf'}],
 nominalCentimos:nominal,interesesCentimos:interest,comisionCentimos:0,ivaComisionCentimos:0,deduccionTotalCentimos:interest,netoBancarioCentimos:net,
 lineas:[{id:'synthetic-line',confirmingLineaId:null,facturaEmitidaId:'synthetic-invoice',numeroFactura:'SYN/1',nominalCentimos:nominal,fechaEmision:'2026-08-01',fechaVencimiento:null,interesesExplicitosCentimos:interest,comisionExplicitaCentimos:0}],...(withProof?{pruebaCuenta:{...proof}}:{})}
 e.sourceHash=hash(e);return e
}
function snapshot(e:any):any{return {schema:'CONFIRMING_LIQUIDATION_DOCUMENTAL_V1',liquidacionKey:e.id,confirmingId:e.confirmingId,banco:e.banco,fechaLiquidacion:e.fechaLiquidacion,cuentaDepositariaId:e.cuentaDepositariaId,sourceHash:e.sourceHash,documentos:e.documentos,lineas:e.lineas,
 resumen:{nominalCentimos:e.nominalCentimos,interesesCentimos:e.interesesCentimos,comisionCentimos:e.comisionCentimos,ivaComisionCentimos:e.ivaComisionCentimos,deduccionTotalCentimos:e.deduccionTotalCentimos,netoBancarioCentimos:e.netoBancarioCentimos},...(e.pruebaCuenta!==undefined?{pruebaCuenta:e.pruebaCuenta}:{})}}
function manifestAndInventory(index=1):any {
 const e=fixture(index), [year,month,day]=e.fechaLiquidacion.split('-')
 return {inventory:[{key:'synthetic-doc',nombre:'synthetic.pdf',extension:'pdf',sha256:'a'.repeat(64),status:'PARSED',parsed:{banco:'BBVA',tipoDocumento:'LIQUIDACION',sourceHash:'a'.repeat(64),fechaLiquidacion:`${day}/${month}/${year}`,totalRemesa:e.nominalCentimos/100,totalIntereses:e.interesesCentimos/100,totalComisiones:0,totalIvaComision:0,totalDeducir:e.interesesCentimos/100,netoBancario:e.netoBancarioCentimos/100,cuadre:{estado:'CUADRA'},lineas:[{numFactura:'SYN/1',importe:e.nominalCentimos/100,intereses:e.interesesCentimos/100,comision:0,fechaFactura:'01/08/2026'}]}}],manifest:{liquidacionKey:e.id,confirmingId:e.confirmingId,banco:e.banco,cuentaDepositariaId:account,pruebaCuenta:{...proof,untrusted:'DROP-ME'},documentoPrincipal:{inventarioKey:'synthetic-doc',facturaRecibidaId:'synthetic-confirming',archivoControladoId:'synthetic-controlled',oneDriveDriveId:'synthetic-drive',oneDriveItemId:'synthetic-item'},detalleFacturasXls:null,bindings:[{facturaEmitidaId:'synthetic-invoice',numeroFactura:'SYN/1',confirmingLineaId:null}]}}
}

// Fuente runtime REAL; la función privada sólo se expone en memoria. No se prueba ACL.
const runtimeFile=resolve(__dirname,'../lib/finanzas/confirming-liquidation-runtime.ts')
const runtimeRequire=createRequire(runtimeFile),runtimeModule={exports:{} as Record<string,any>}
const forbiddenAuth=()=>{throw Error('AUTH_FORBIDDEN_IN_MATERIALIZE_EVIDENCE_TEST')}
const runtimeAuthMocks:Record<string,unknown>={
 '@/lib/finanzas/conciliar-runtime':{assertConciliarRuntime:forbiddenAuth},
 '@/lib/finanzas/reconciliation-auth':{requireB4ActorAccess:forbiddenAuth},
 '@/lib/impersonation-context':{trustedImpersonationContextResolutionFromRequest:forbiddenAuth},
}
const runtimeJs=ts.transpileModule(readFileSync(runtimeFile,'utf8')+'\nexports.__materializeEvidence = materializeEvidence\n',{
 fileName:runtimeFile,compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},
}).outputText
runInNewContext(runtimeJs,{module:runtimeModule,exports:runtimeModule.exports,require:(name:string)=>{
 if(Object.hasOwn(runtimeAuthMocks,name))return runtimeAuthMocks[name]
 if(['node:crypto','@prisma/client','./confirming-liquidation-core','./confirming-liquidation-candidate-core'].includes(name))return runtimeRequire(name)
 throw Error('UNEXPECTED_RUNTIME_IMPORT: '+name)
}},{filename:runtimeFile,timeout:1000})
const materializeEvidence=runtimeModule.exports.__materializeEvidence as (row:any,documents:readonly any[],lines:readonly any[])=>{evidence:ConfirmingLiquidationEvidence}|null
function materialize(e:any,snap:any=snapshot(e)){
 const row={...e,id:'synthetic-root',liquidacionKey:e.id,version:1,proveedorConfirming:null,sourceSnapshot:snap}
 const documents=e.documentos.map((d:any)=>({...d,liquidacionId:row.id})),lines=e.lineas.map((l:any)=>({...l,liquidacionId:row.id}))
 const before=structuredClone({row,documents,lines}),result=materializeEvidence(row,documents,lines)
 assert.ok(result);assert.deepEqual({row,documents,lines},before)
 return result.evidence
}
test('runtime real materializeEvidence preserva prueba válida y hash core en las tres sesiones',()=>{
 for(let i=0;i<3;i++){
  const e=fixture(i),rebuilt=materialize(e)
  assert.equal(rebuilt.pruebaCuenta,e.pruebaCuenta);assert.equal(rebuilt.sourceHash,e.sourceHash)
  assert.equal(hash(rebuilt),e.sourceHash);assert.deepEqual(assess(rebuilt).bloqueos,[])
 }
})
test('runtime real materializeEvidence conserva prueba raw corrupta y bloqueos de prueba/hash',()=>{
 const e=fixture()
 for(const corrupt of [{...proof,fechaAbono:'2026-09-04'},{schema:'WRONG'},null,'4225',[]]){
  const snap=snapshot(e);snap.pruebaCuenta=corrupt
  const rebuilt=materialize(e,snap)
  assert.ok(Object.hasOwn(rebuilt,'pruebaCuenta'));assert.equal(rebuilt.pruebaCuenta,corrupt)
  assert.equal(rebuilt.sourceHash,e.sourceHash);assert.notEqual(hash(rebuilt),e.sourceHash)
  assert.deepEqual(assess(rebuilt).bloqueos,['LIQUIDACION_HASH_INVALIDO','LIQUIDACION_PRUEBA_CUENTA_INVALIDA'])
 }
})
test('runtime real materializeEvidence sin prueba mantiene exactamente los tres hashes históricos',()=>{
 for(let i=0;i<3;i++){
  const e=fixture(i,false),rebuilt=materialize(e)
  assert.equal(Object.hasOwn(rebuilt,'pruebaCuenta'),false);assert.equal(Object.hasOwn(rebuilt,'detalleFacturasEnPdf'),false)
  assert.equal(rebuilt.sourceHash,oldHash(e));assert.equal(hash(rebuilt),oldHash(e));assert.deepEqual(assess(rebuilt).bloqueos,[])
 }
})
test('runtime real materializeEvidence conserva detalle Caixa en PDF sin exigir XLS ni cambiar hash',()=>{
 const e=fixture(1,false);e.banco='CAIXABANK';e.detalleFacturasEnPdf=true;e.sourceHash=hash(e)
 const snap=snapshot(e);snap.detalleFacturasEnPdf=true
 const rebuilt=materialize(e,snap)
 assert.equal(rebuilt.detalleFacturasEnPdf,true);assert.equal(rebuilt.sourceHash,e.sourceHash)
 assert.equal(hash(rebuilt),e.sourceHash);assert.deepEqual(assess(rebuilt).bloqueos,[])
})
test('hash histórico sin prueba coincide exactamente con baseline anterior',()=>{
 for(let i=0;i<3;i++){const e=fixture(i,false);assert.equal(hash(e),oldHash(e));assert.equal(hash({...e,pruebaCuenta:undefined}),oldHash(e));assert.notEqual(hash({...e,pruebaCuenta:proof}),oldHash(e))}
})
test('ancla fija octubre acredita sólo tres sesiones exactas, no fecha de otro movimiento',()=>{
 for(let i=0;i<3;i++)assert.deepEqual(assess(fixture(i)).bloqueos,[])
})
const bads:[string,(e:any)=>void][]=[
 ['wrong-bank',e=>e.banco='CAIXABANK'],['unlisted-date',e=>e.fechaLiquidacion='2026-10-08'],['wrong-net',e=>e.netoBancarioCentimos++],['wrong-nominal',e=>e.nominalCentimos++],
 ['mismatched-account',e=>e.pruebaCuenta.cuentaId='44444444-4444-4444-8444-444444444444'],['account-not-UUID',e=>{e.cuentaDepositariaId='account';e.pruebaCuenta.cuentaId='account'}],
 ['audit-not-UUID',e=>e.pruebaCuenta.auditoriaId='audit'],['movement-not-UUID',e=>e.pruebaCuenta.movimientoId='movement'],['nil-UUID',e=>e.pruebaCuenta.auditoriaId='00000000-0000-0000-0000-000000000000'],
 ['wrong-method',e=>e.pruebaCuenta.metodo='SUFIJO_IBAN'],['wrong-schema',e=>e.pruebaCuenta.schema='WRONG'],['anchor-date',e=>e.pruebaCuenta.fechaAbono='2026-09-04'],['anchor-net',e=>e.pruebaCuenta.netoAbonoCentimos++],
 ['suffix-only',e=>e.pruebaCuenta.ibanDocumental='4225'],['masked-IBAN',e=>e.pruebaCuenta.ibanDocumental='ES**0182****************'],['checksum',e=>e.pruebaCuenta.ibanDocumental=iban.slice(0,-1)+'1'],
 ['non-BBVA-IBAN',e=>e.pruebaCuenta.ibanDocumental='ES9121000418450200051332'],['null-proof',e=>e.pruebaCuenta=null]
]
for(const [name,mutate]of bads)test('rechazo puro '+name,()=>{const e=fixture();mutate(e);e.sourceHash=hash(e);assert.ok(assess(e).bloqueos.includes('LIQUIDACION_PRUEBA_CUENTA_INVALIDA'))})
test('loader copia allowlist readonly, no deriva gastos ni modifica manifest',()=>{
 for(let i=0;i<3;i++){const input=manifestAndInventory(i), before=structuredClone(input);const result=load(input);assert.deepEqual(input,before);assert.deepEqual(result.evidence.pruebaCuenta,proof);assert.ok(Object.isFrozen(result.evidence.pruebaCuenta));assert.equal(result.evidence.interesesCentimos,fixture(i).interesesCentimos);input.manifest.pruebaCuenta.ibanDocumental='4225';assert.equal(result.evidence.pruebaCuenta?.ibanDocumental,iban)}
 const input=manifestAndInventory();input.manifest.pruebaCuenta.fechaAbono='2026-10-08';assert.throws(()=>load(input),(e:any)=>e.code==='LIQUIDACION_PRUEBA_CUENTA_INVALIDA')
})
async function readBoth(e:any, snap:any=snapshot(e)){
 const paidResult=await paid({$queryRawUnsafe:async(sql:string)=>{
  if(sql.includes('to_regclass'))return [{liquidations:'l',documents:'d',lines:'x'}]
  if(sql.includes('FROM liquidaciones_confirming_documentales l JOIN'))return [{id:'root',confirmingId:e.confirmingId,key:e.id,version:1,bank:e.banco,type:e.tipoDocumento,state:e.estadoDocumental,date:e.fechaLiquidacion,asOf:'2026-12-18',account:e.cuentaDepositariaId,nominal:e.nominalCentimos,interest:e.interesesCentimos,commission:e.comisionCentimos,vat:e.ivaComisionCentimos,deduction:e.deduccionTotalCentimos,net:e.netoBancarioCentimos,hash:e.sourceHash,snapshot:snap}]
  if(sql.includes('FROM documentos_liquidacion_confirming d'))return e.documentos.map((d:any)=>({...d,liquidationId:'root',liveDocumentId:d.facturaRecibidaId}))
  if(sql.includes('FROM lineas_liquidacion_confirming x'))return e.lineas.map((l:any)=>({...l,liquidationId:'root',liveInvoiceId:l.facturaEmitidaId,liveNumber:l.numeroFactura,liveDate:l.fechaEmision,liveTotal:(l.nominalCentimos/100).toFixed(2),liveState:'EMITIDA',ispTotal:null,draxton:true}))
  throw Error(sql)
 }} as any)
 const costResult=await financial(async(sql:string)=>{
  if(sql.includes('to_regclass'))return [{c11:true,c11_docs:true,c11_lines:true}]
  if(sql.includes('FROM liquidaciones_confirming_documentales l'))return [{id:'root',confirming_id:e.confirmingId,liquidation_key:e.id,date:e.fechaLiquidacion,nominal:e.nominalCentimos,interest:e.interesesCentimos,commission:e.comisionCentimos,vat:e.ivaComisionCentimos,bank_net:e.netoBancarioCentimos,source_hash:e.sourceHash,evidence:snap,bank:e.banco,document_type:e.tipoDocumento,document_state:e.estadoDocumental,account_id:e.cuentaDepositariaId,deduction:e.deduccionTotalCentimos}]
  if(sql.includes('FROM documentos_liquidacion_confirming d'))return e.documentos.map((d:any)=>({liquidation_id:'root',purchase_id:d.facturaRecibidaId,role:d.rol,binary_hash:d.hashBinario,provenance:d.procedencia,controlled_id:d.archivoControladoId,drive_id:d.oneDriveDriveId,item_id:d.oneDriveItemId,name:d.nombreOriginal}))
  if(sql.includes('FROM lineas_liquidacion_confirming x'))return e.lineas.map((l:any)=>({liquidation_id:'root',invoice_id:l.facturaEmitidaId,legacy_line_id:l.confirmingLineaId,number:l.numeroFactura,nominal:l.nominalCentimos,issue_date:l.fechaEmision,due_date:l.fechaVencimiento,interest:l.interesesExplicitosCentimos,commission:l.comisionExplicitaCentimos}))
  throw Error(sql)
 },'2026')
 return {paidResult,costResult}
}
test('dos lectores reconstruyen prueba raw snapshot para hash válido, sin deriva histórica',async()=>{
 for(let i=0;i<3;i++){for(const present of [false,true]){const {paidResult,costResult}=await readBoth(fixture(i,present));assert.equal(paidResult.invoices[0].coverage,'PAID');assert.deepEqual(costResult.rows[0].blockers,[])}}
})
test('dos lectores no descartan prueba raw corrupta ni evitan hash con fuente antigua',async()=>{
 const e=fixture(),snap=snapshot(e);snap.pruebaCuenta={...proof,fechaAbono:'2026-09-04'}
 const {paidResult,costResult}=await readBoth(e,snap);assert.equal(paidResult.invoices[0].coverage,'REVIEW');for(const reasons of [paidResult.invoices[0].reasonCodes,costResult.rows[0].blockers]){assert.ok(reasons.includes('LIQUIDACION_PRUEBA_CUENTA_INVALIDA'));assert.ok(reasons.includes('LIQUIDACION_HASH_INVALIDO'))}
})
function mockTx(anchors:any[]=[{auditoriaId:audit,movimientoId:movement,cuentaId:account}],replay=false){
 const queries:any[]=[],e=fixture(), tx={async $queryRaw(q:any){queries.push({...q,text:q.sql??q.text});const sql=q.sql??q.text
  if(sql.includes('FROM auditorias_correccion_cuenta_bancaria a'))return anchors
  if(sql.includes('FROM auditorias_liquidacion_confirming'))return replay?[{payloadHash:'wrong',snapshot:null}]:[]
  if(sql.includes('FROM facturas_recibidas fr'))return [{id:e.confirmingId,hasRegisteredFile:true}]
  if(sql.includes('FROM facturas_emitidas fe'))return [{id:e.lineas[0].facturaEmitidaId,numFactura:'SYN/1',fecha:'2026-08-01',totalCentimos:e.nominalCentimos}]
  if(sql.includes('FROM cuentas_bancarias'))return [{id:account}]
  return []
 }};return {queries,tx}
}
const raw=(e:any=fixture())=>({actorRealId:3,actorEfectivoId:3,idempotencyKey:'55555555-5555-4555-8555-555555555555',evidence:e})
test('persist SELECT acotado único ancla, exact cents sin ROUND, allowlist snapshot',async()=>{
 const {queries,tx}=mockTx();const result=await persist(tx as any,raw());assert.equal(result.existente,false)
 const anchor=queries.find(q=>q.text.includes('FROM auditorias_correccion_cuenta_bancaria a'));assert.match(anchor.text,/LIMIT 3/);assert.match(anchor.text,/JOIN movimientos_bancarios m ON m.cuenta_id=c.id/);assert.match(anchor.text,/a.actor_id=3 AND a.usuario_efectivo_id=3/);assert.match(anchor.text,/m.duplicado_de_id IS NULL/);assert.match(anchor.text,/a.iban_nuevo=\?/);assert.doesNotMatch(anchor.text,/c\.iban/);assert.match(anchor.text,/m.fecha_valor::date=CAST/);assert.ok(anchor.values.includes('victor-authorized-bbva-20261027-102359'));assert.equal(anchor.values.filter((v:any)=>v==='2026-10-07').length,2);assert.match(anchor.text,/m.importe::text::numeric\*100/);assert.doesNotMatch(anchor.text,/ROUND|SUM|UPDATE|INSERT/);assert.ok(anchor.values.includes(iban));assert.ok(anchor.values.includes('2026-10-07'));assert.ok(anchor.values.includes(1837960));assert.ok(anchor.values.includes('ANTICIPS CONFIRMING - DRAXTON POWERTRAIN CHASSIS S.'));assert.ok(!anchor.values.includes(movement))
 const rootInsert=queries.find(q=>q.text.includes('INSERT INTO liquidaciones_confirming_documentales'));const s=rootInsert.values.map((v:any)=>{if(typeof v!=='string')return null;try{return JSON.parse(v)}catch{return null}}).find((v:any)=>v?.schema==='CONFIRMING_LIQUIDATION_DOCUMENTAL_V1');assert.deepEqual(s.pruebaCuenta,proof)
})
for(const [name,anchors]of [['zero',[]],['two',[{auditoriaId:audit,movimientoId:movement,cuentaId:account},{auditoriaId:audit,movimientoId:'other',cuentaId:account}]],['wrong-movement',[{auditoriaId:audit,movimientoId:'other',cuentaId:account}]],['wrong-audit',[{auditoriaId:'other',movimientoId:movement,cuentaId:account}]],['wrong-account',[{auditoriaId:audit,movimientoId:movement,cuentaId:'other'}]]] as any)test('persist bloquea '+name+' antes de toda escritura o replay',async()=>{const {queries,tx}=mockTx(anchors,true);await assert.rejects(()=>persist(tx as any,raw()),(e:any)=>e.code==='LIQUIDACION_PRUEBA_CUENTA_INVALIDA');assert.equal(queries.length,1);assert.doesNotMatch(queries[0].text,/INSERT|UPDATE/)})
test('persist sin prueba no añade SELECT de cuenta auditada ni invalida baseline',async()=>{const {queries,tx}=mockTx();await persist(tx as any,raw(fixture(1,false)));assert.ok(!queries.some(q=>q.text.includes('FROM auditorias_correccion_cuenta_bancaria a')))})

// Evaluador relacional sólo en memoria: la ficha actual no debe cambiar ni filtrar la prueba auditada.
const authorizedAuditKey='victor-authorized-bbva-20261027-102359'
function relationalTx(overrides:any={}) {
 const record:any={accountId:account,active:true,bank:'BBVA',currentIban:'synthetic-current-6112',auditId:audit,auditAccount:account,auditIban:iban,oldIban:'synthetic-old-6112',actor:3,effective:3,auditKey:authorizedAuditKey,movementId:movement,movementAccount:account,operationDate:'2026-10-07',valueDate:'2026-10-07',cents:1837960,concept:'ANTICIPS CONFIRMING - DRAXTON POWERTRAIN CHASSIS S.',duplicate:null,...overrides}
 const base=mockTx(), before=structuredClone(record),queries:any[]=[]
 const tx={async $queryRaw(q:any){q={...q,text:q.sql??q.text};queries.push(q);if(!q.text.includes('FROM auditorias_correccion_cuenta_bancaria a'))return base.tx.$queryRaw(q)
  if(/c\.iban/.test(q.text))throw Error('INCORRECT_CURRENT_IBAN_FILTER')
  const matches=record.accountId===proof.cuentaId&&record.active===true&&record.bank==='BBVA'&&record.auditId===proof.auditoriaId&&record.auditAccount===record.accountId&&record.auditIban===proof.ibanDocumental&&record.oldIban!==record.auditIban&&record.actor===3&&record.effective===3&&q.values.includes(record.auditKey)&&record.movementAccount===record.accountId&&record.operationDate===proof.fechaAbono&&record.valueDate===proof.fechaAbono&&record.cents===proof.netoAbonoCentimos&&record.concept==='ANTICIPS CONFIRMING - DRAXTON POWERTRAIN CHASSIS S.'&&record.duplicate===null
  return matches?[{auditoriaId:record.auditId,movimientoId:record.movementId,cuentaId:record.accountId}]:[]
 }};return {tx,record,before,queries}
}
test('persist admite ficha actual distinta6112 / IBAN auditado completo sin UPDATE de ficha',async()=>{
 const {tx,record,before,queries}=relationalTx();await persist(tx as any,raw());assert.notEqual(record.currentIban,record.auditIban);assert.deepEqual(record,before);assert.doesNotMatch(queries.map(q=>q.text).join('\n'),/(?:^|\n)\s*(?:UPDATE|CREATE|ALTER)\b/)
})
for(const [field,value]of Object.entries({active:false,bank:'CAIXABANK',auditAccount:'other',auditIban:'synthetic-false-4225',actor:4,effective:4,auditKey:'other',movementAccount:'other',operationDate:'2026-10-08',valueDate:'2026-10-08',cents:1837961,concept:'ANTICIPS CONFIRMING',duplicate:'other'}))test('persist ancla relacional rechaza '+field,async()=>{
 const {tx,record,before,queries}=relationalTx({[field]:value});await assert.rejects(()=>persist(tx as any,raw()),(e:any)=>e.code==='LIQUIDACION_PRUEBA_CUENTA_INVALIDA');assert.deepEqual(record,before);assert.equal(queries.length,1)
})

for(const key of [authorizedAuditKey,'victor-authorized-bbva-production-20261028'])test('persist acepta auditoría explícita '+key+' con escritor real; prueba sintética',async()=>{
 const {tx,queries,record,before}=relationalTx({auditKey:key});await persist(tx as any,raw());assert.deepEqual(record,before)
 const anchor=queries[0];assert.match(anchor.text,/a\.idempotency_key IN \(\?, \?\)/)
 assert.deepEqual(anchor.values.filter((v:any)=>typeof v==='string'&&v.startsWith('victor-authorized-bbva-')),[authorizedAuditKey,'victor-authorized-bbva-production-20261028'])
 assert.match(anchor.text,/a.actor_id=3 AND a.usuario_efectivo_id=3/);assert.match(anchor.text,/a.iban_nuevo=\?/);assert.match(anchor.text,/m.duplicado_de_id IS NULL/);assert.match(anchor.text,/LIMIT 3 FOR KEY SHARE/)
})
