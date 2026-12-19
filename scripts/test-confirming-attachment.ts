import assert from 'node:assert/strict'
import { archiveConfirmingWithPorts, validateConfirmingAttachment, ConfirmingAttachmentError, type AttachmentPorts, type ConfirmingAttachmentSuccess } from '../lib/finanzas/confirming-attachment'
const pdf = { originFilename: 'Liquidación original.pdf', mimeType: 'application/pdf', bytes: Buffer.from('%PDF-1.7 original') }
const xls = { originFilename: 'Detalle.xls', mimeType: 'application/vnd.ms-excel', bytes: Buffer.concat([Buffer.from('d0cf11e0a1b11ae1','hex'), Buffer.from('detalle')]) }
const base = { bank: 'BBVA', settlementDate: '2026-12-18', files: [pdf] }
function invalid(raw: unknown, code: string) { assert.throws(() => validateConfirmingAttachment(raw, '2026-12-18'), (e: any) => e.code === code) }
export async function runAttachmentTests() {
  assert.equal(validateConfirmingAttachment(base, '2026-12-18').files[0].originFilename, pdf.originFilename)
  assert.equal(validateConfirmingAttachment({ ...base, settlementDate: null }, '2026-12-18').settlementDate, null)
  assert.equal(validateConfirmingAttachment({ ...base, bank:'Caixabank',files:[pdf,xls] }, '2026-12-18').files.length,2)
  invalid({ ...base, bank:'Caixabank' }, 'PAREJA_DOCUMENTAL_REQUERIDA')
  invalid({ ...base, bank:'Caixabank',files:[pdf,pdf] }, 'PAREJA_DOCUMENTAL_INVALIDA')
  invalid({ ...base, bank:'Caixabank',files:[xls,xls] }, 'PAREJA_DOCUMENTAL_INVALIDA')
  invalid({ ...base, movementId:'mov' }, 'CAMPOS_NO_ADMITIDOS')
  invalid({ ...base, bank:'Santander' }, 'BANCO_INVALIDO')
  for (const date of ['2026-02-30','2026-13-01','2027-01-01','2026-12-19','not-date']) invalid({ ...base, settlementDate:date }, 'FECHA_LIQUIDACION_INVALIDA')
  for (const name of ['../original.pdf','injection\r\n.pdf','original.pdf:secret','%2f.pdf']) invalid({ ...base,files:[{...pdf,originFilename:name}] }, 'NOMBRE_INVALIDO')
  invalid({ ...base,files:[{...pdf,mimeType:'application/octet-stream'}] }, 'MIME_INVALIDO')
  invalid({ ...base,files:[{...pdf,bytes:Buffer.from('not pdf original')}] }, 'BINARIO_INVALIDO')
  invalid({ ...base,files:[{...pdf,bytes:Buffer.alloc(4194305)}] }, 'FILE_LIMIT')
  const destination = {siteId:'site',driveId:'drive',folderId:'folder',path:'STAGING_FINANZAS_NO_CONTABILIZAR/confirming',namespace:'staging' as const}
  const events: string[] = []; let reserved=false, complete=false, puts=0, lostAck=false
  const success: ConfirmingAttachmentSuccess = {ok:true,estado:'ARCHIVADO_PENDIENTE_VALIDAR_LIQUIDACION',noMonetario:true,bankLinkRequired:false,idempotente:false,archivos:[{id:'catalog',filename:pdf.originFilename,fileSha256:'hash',driveId:'drive',oneDriveItemId:'item'}]}
  const ports: AttachmentPorts = {
    authorize:async () => {events.push('auth')}, destination:async () => destination,
    claim:async () => {events.push('claim'); if(reserved){if(complete)return {ids:['id'],replay:{...success,idempotente:true}};throw new ConfirmingAttachmentError(409,'RESERVA_DOCUMENTAL_EXISTENTE','pending')}reserved=true;return {ids:['id'],replay:null}},
    put:async (_f,_d,before) => {assert(reserved);await before();puts++;events.push('put');if(lostAck)throw Error('lost ACK');return 'item'},
    complete:async () => {complete=true;events.push('complete');return success},
  }
  await archiveConfirmingWithPorts(3,base,ports); assert(events.indexOf('claim')<events.indexOf('put'));assert.equal(puts,1)
  assert.equal((await archiveConfirmingWithPorts(3,base,ports)).idempotente,true);assert.equal(puts,1)
  reserved=false;complete=false;puts=0;lostAck=true
  await assert.rejects(archiveConfirmingWithPorts(3,base,ports),/lost ACK/)
  await assert.rejects(archiveConfirmingWithPorts(3,base,ports),(e:any)=>e.code==='RESERVA_DOCUMENTAL_EXISTENTE');assert.equal(puts,1)
  reserved=false;puts=0;lostAck=false
  const race = await Promise.allSettled([archiveConfirmingWithPorts(3,base,ports),archiveConfirmingWithPorts(3,base,ports)])
  assert.equal(race.filter(r=>r.status==='fulfilled').length,1);assert.equal(puts,1)
  reserved=false;puts=0
  await assert.rejects(archiveConfirmingWithPorts(3,base,{...ports,authorize:async()=>{throw new ConfirmingAttachmentError(403,'DENIED','denied')}}),(e:any)=>e.status===403);assert.equal(puts,0);assert.equal(reserved,false)
  await assert.rejects(archiveConfirmingWithPorts(3,base,{...ports,destination:async()=>{throw new ConfirmingAttachmentError(404,'CONFIRMING_FOLDER_MISSING','missing')}}),(e:any)=>e.status===404);assert.equal(reserved,false)
  console.log('PASS validator/pair/civil-date/header/claim-before-PUT/replay/race/lost-ACK/auth/missing-folder')
}
if (process.env.CONFIRMING_ATTACHMENT_TEST_ENTRY === '1') void runAttachmentTests()
