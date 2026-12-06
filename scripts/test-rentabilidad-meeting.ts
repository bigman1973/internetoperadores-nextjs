import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildBusinessBlocks, type NativeSale } from '../lib/rentabilidad/bloques';
import { meetingInstallation, recoverNativeMirrorProjects } from '../lib/rentabilidad/meeting-policy';
import { captureBusinessBlocksInput, zoomInvoiceMonthCosts } from '../lib/rentabilidad/meeting-reader';
import { projectMeetingReport } from '../lib/rentabilidad/meeting-report';
import { meetingExpectedInput } from './meeting-production-expectation';
import { installationEstimateCost } from '../lib/rentabilidad/instalaciones-estimacion';
import { imputeInvoices, classifyIncomeLine } from '../lib/rentabilidad/engine';
import { INITIAL_COST_RULES } from '../lib/rentabilidad/defaults';
import { projectPublicSummary } from '../lib/rentabilidad/fast-summary-projection';
import { toBusinessBlocksPublicDTO } from '../lib/rentabilidad/business-blocks-public-dto';
const sale: NativeSale = { id:'factura:734',nativeId:734,ispId:51196,issuedId:null,number:'DRAX26/11',series:'DRAX',date:'2026-02-20',base:'19979.26',total:'24174.90',idCliente:1912,clientName:'DRAXTON EUROPE & ASIA S.L.U.' };
const native = {native_id:13906,isp_gestion_id:52371,issued_id:null,number:'DRAX26/44',series:'DRAX',date:'2026-05-28',base:'5421.50',total:'6560.02',client_name:sale.clientName,nif:'B66605593',identity_conflict:false,project_id:null as string|null};
const mirror = {issued_id:'mirror44',isp_id:'52371',number:native.number,series:'DRAX',date:native.date,base:'5421.50',total:'6560.02',client_name:native.client_name,nif:native.nif,project_id:'project44',native_fk:null};
test('4 documentos: identidad exacta ISP distinta de PK; no número/fecha/base/total/cliente parecido ni cuarentena',()=>{
  assert.ok(meetingInstallation(sale));
  for(const patch of [{ispId:734},{ispId:51197},{number:'DRAX26/18'},{date:'2026-02-21'},{base:'19979.27'},{total:'24174.91'},{total:null},{idCliente:1913},{clientName:'DRAXTON EUROPE & ASIA SLU'},{identityConflict:true},{series:'DRAX26'}])assert.equal(meetingInstallation({...sale,...patch}),undefined,JSON.stringify(patch));
  assert.equal(meetingInstallation({...sale,ispId:52371,number:native.number,date:native.date,base:native.base,total:native.total}),undefined,'44 requires recovered project');
});
test('vínculo RO: IDs/fecha/base/total/cliente/FK, doble espejo y colisión nativa fallan cerrado; /24 intacto',()=>{
  const before=JSON.stringify(native);assert.equal(recoverNativeMirrorProjects([native],[mirror])[0].project_id,'project44');assert.equal(JSON.stringify(native),before);
  for(const patch of [{date:'2026-05-29'},{base:'5421.51'},{total:'6560.03'},{total:null},{number:'DRAX26/24'},{nif:'B00000000'},{series:'DRAX26'},{native_fk:999}])assert.equal(recoverNativeMirrorProjects([native],[{...mirror,...patch}])[0].identity_conflict,true,JSON.stringify(patch));
  assert.equal(recoverNativeMirrorProjects([native],[{...mirror,isp_id:'52372'}])[0].issued_id,null);
  assert.equal(recoverNativeMirrorProjects([native],[mirror,{...mirror,issued_id:'duplicate'}])[0].identity_conflict,true);
  assert.equal(recoverNativeMirrorProjects([native,{...native,native_id:222}],[mirror])[0].identity_conflict,true);
  assert.equal(recoverNativeMirrorProjects([{...native,identity_conflict:true}],[mirror])[0].issued_id,null);
  assert.equal(recoverNativeMirrorProjects([{...native,number:'DRAX26/24'}],[mirror])[0].issued_id,null);
});
test('cobertura manual parcial explícita reemplaza sólo su BASE y nunca se infiere de compra/material',()=>{
  const x={baseCents:100000,marginPct:8,manualCostCents:20000,manualAllocationCount:1};
  assert.equal(installationEstimateCost(x).costCents,null);
  assert.equal(installationEstimateCost({...x,coverage:{coveredBaseCents:25000,evidence:'SYNTH revisión de todos los costes del tramo',scope:'ALL_COSTS_OF_SALE_SLICE'}}).costCents,89000);
  assert.equal(installationEstimateCost({...x,blocked:true}).costCents,null);
});
test('Zoom anual: factura única mayo 404.73 sin /12 ni agosto/diciembre; otros productos preservan su cobertura',()=>{
  const invoice={id:'zoom297',provider:'WEST TELCO EUROPA, S.L.',date:'2026-05-09',base:'404.73',number:'2026/297',lines:[{descripcion:'Annual 1 Year',importeNeto:'404.73'}]};
  const output=imputeInvoices([invoice],INITIAL_COST_RULES);assert.equal(output.costs.length,1);assert.equal(output.costs[0].month,'2026-05');assert.equal(output.costs[0].amount,404.73);
  const original={sourceKey:'annual',amountCents:'40473',amountBasis:'TOTAL' as const,documentKind:'INVOICE' as const,documentState:'VALIDATED' as const,period:null,billingMonths:12 as const,financialDates:{invoice:'2026-05-09'}};
  assert.equal(classifyIncomeLine("PCL26-00788 Instalación AP's Wifi"),'INSTALACION_PUNTUAL');assert.equal(classifyIncomeLine('Cuota mensual Wifi'),'RECURRENTE');
  const matrix=zoomInvoiceMonthCosts([{id:'z',provider:invoice.provider,date:invoice.date,base:invoice.base,nature:'FACTURA_RECIBIDA',state:'PENDIENTE_REVISION',quality:'VALIDA'}],'2026');
  assert.equal(matrix['2026-05'].cost,404.73);assert.equal(matrix['2026-05'].knownCost,0);assert.equal(matrix['2026-12'].cost,null);assert.equal(matrix['2026-12'].complete,false);
  assert.throws(()=>zoomInvoiceMonthCosts([{id:'z'},{id:'z'}],'2026'),/DUPLICATE/);
});
const dir=resolve(process.cwd(),'../privado');
const available=existsSync(resolve(dir,'20261206-meeting-production-input-ro.json'))&&existsSync(resolve(dir,'20261206-meeting-policy-sources-ro.json'));
test('entrada Production real aceptada: paridad 11 meses, 4 ventas una vez, /24 residual, noviembre estable, dic pendiente, YTD suma11, DTO/export', {skip:!available},()=>{
  const captured=JSON.parse(readFileSync(resolve(dir,'20261206-meeting-production-input-ro.json'),'utf8'));
  const sources=JSON.parse(readFileSync(resolve(dir,'20261206-meeting-policy-sources-ro.json'),'utf8'));
  const oracle=JSON.parse(readFileSync(resolve(dir,'20261206-meeting-financial-oracle.json'),'utf8'));
  const input=meetingExpectedInput(captured,sources);input.report.period='2026-12';const before=JSON.stringify(input);const b=buildBusinessBlocks(input);
  assert.equal(JSON.stringify(input),before);
  for(let i=0;i<11;i++){assert.equal(b.months[i].total.afterPersonal,oracle.rows[i].afterPersonal,b.months[i].month);assert.equal(b.months[i].blocks.find(r=>r.id==='DRAXTON_RECURRENTE')!.margin,oracle.rows[i].draxtonMargin);}
  assert.equal(b.ytd.total.margin,309292.84);assert.equal(b.ytd.total.afterPersonal,214829.24);assert.equal(b.ytd.total.personal,94463.6);assert.equal(b.ytd.closedThrough,'2026-11');assert.deepEqual(b.ytd.excludedOpenMonths,['2026-12']);
  assert.equal(b.selected.periodState?.state,'ABIERTO');assert.equal(b.selected.total.margin,null);assert.equal(b.selected.total.afterPersonal,null);assert.equal(b.selected.blocks.find(r=>r.id==='DRAXTON_RECURRENTE')!.margin,null);assert.ok(b.selected.blocks.find(r=>r.id==='DRAXTON_RECURRENTE')!.cost!>0);
  assert.equal(b.documents.filter(d=>['DRAX26/11','DRAX26/18','DRAX26/44','DRAX26/70'].includes(d.number)).length,4);
  assert.ok(b.documents.filter(d=>d.number==='DRAX26/24').every(d=>d.block==='SIN_CLASIFICAR'));
  for(const p of b.months)assert.equal(p.total.income,oracle.rows.find((r:any)=>r.month===p.month).totalIncome,'no duplicate sale income');
  const projected=projectMeetingReport(input.report,b,input);assert.equal(projected.summary.month.margin,null);assert.equal(projected.summary.draxtonGroup.margin,null);assert.equal(projected.summary.ytd.afterPersonal,214829.24);
  const nov=projected.monthly.find((m:any)=>m.month==='2026-11').products.find((p:any)=>p.product==='Zoom');assert.equal(nov.observedInvoiceCost,5444.58);assert.equal(nov.rawCost,0);assert.equal(nov.rawEstimatedCost,5444.58);
  assert.equal(input.zoomInvoiceCostsByMonth!['2026-06'].cost,11239.24);
  const safe=captureBusinessBlocksInput({...input,report:{...input.report,privatePayroll:{employeeId:'DO-NOT-CAPTURE'},monthly:input.report.monthly.map((m:any)=>({...m,imputaciones:{...m.imputaciones,people:[{employeeId:'DO-NOT-CAPTURE'}]}}))}});
  assert.doesNotMatch(JSON.stringify(safe),/DO-NOT-CAPTURE|employeeId|privatePayroll/);
  const dto=projectPublicSummary(b,true);assert.equal(dto.selected.periodState?.state,'ABIERTO');assert.equal(dto.ytd.closedThrough,'2026-11');assert.equal(toBusinessBlocksPublicDTO(b).selected.periodState?.state,'ABIERTO');
  assert.equal(dto.selected.total.margin,null);assert.equal(dto.ytd.closedThrough,'2026-11');
});
