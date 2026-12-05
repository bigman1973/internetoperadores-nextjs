import test from 'node:test';
import assert from 'node:assert/strict';
import {readBusinessBlocksSource,assertBusinessBlocksSelect} from '../lib/rentabilidad/bloques-reader';
import {VICTOR_INSTALLATION_PROPOSAL,INSTALLATION_ESTIMATE_KEY} from '../lib/rentabilidad/instalaciones-estimacion';
import {sourceHash} from '../lib/rentabilidad/types';
import {saleFingerprint,purchaseFingerprint,type InstallationSale,type MaterialPurchase} from '../lib/rentabilidad/instalaciones-material-core';
const s:InstallationSale={saleId:'factura:1',number:'INST26/1',series:'INST',date:'2026-11-05',clientName:'Cliente sintético',idCliente:900,baseCents:10000,nativeId:1,issuedId:'e1',identityConflict:false,rawLines:null};
const raw=JSON.stringify([{descripcion:'Switch físico',referencia:'SYN-SW-123',cantidad:'2',precio:'25',importe:'50'}]);
const p:MaterialPurchase={id:'p1',number:'REC/1',provider:'Proveedor sintético',date:'2026-11-01',baseCents:5000,rawLines:raw,state:'VALIDADA',quality:'VALIDA',nature:'FACTURA_RECIBIDA',copyOfId:null,identityConflict:false,externalDuplicate:false,materialLabel:true,reservedCents:0,blockedReasons:[]};
const rulePayload={policy:'installation-estimate-20261205-v1',config:VICTOR_INSTALLATION_PROPOSAL,actorId:7,actorLabel:'Víctor'};
const report={period:'2026-11',mode:'real',monthly:Array.from({length:12},(_,i)=>({month:`2026-${String(i+1).padStart(2,'0')}`,products:[]}))};
async function read(options:{covered?:number;stale?:boolean;legacy?:boolean;mode?:'on'|'off'}={}){
 const sqls:string[]=[];
 const coverage=options.covered?{coveredBaseCents:options.covered,evidence:'Línea 1: base de venta documentada y todos los costes de esa parte',scope:'ALL_COSTS_OF_SALE_SLICE'}:undefined;
 const payload={schema:'instalaciones-material-20261204-v1',saleId:s.saleId,allocations:[{purchaseId:'p1',purchaseLineKey:null,saleLineKey:null,amountCents:1500,quantity:null}],materialComplete:options.legacy??false,reason:'Revisión sintética',saleFingerprint:options.stale?'f'.repeat(64):saleFingerprint(s),purchaseFingerprints:{p1:purchaseFingerprint(p)},sourceHash:'a'.repeat(64),previewHash:'b'.repeat(64),actorId:7,actorLabel:'Víctor',recordedAt:'2026-12-05T17:00:00.000Z',...(coverage?{saleCostCoverage:coverage}:{})};
 const hasDecision=options.covered!==undefined||options.legacy||options.stale;
 const query=async(sql:string,args:unknown[]=[])=>{
   assertBusinessBlocksSelect(sql);sqls.push(sql);
   if(sql.includes('current_database'))return [{db:'io_staging_finanzas',usuario:'io_staging_finanzas',readonly:options.mode??'on'}];
   if(args[0]===INSTALLATION_ESTIMATE_KEY)return [{version:1,hash:sourceHash(rulePayload),payload:rulePayload,actorId:7,createdAt:'2026-12-05T17:00:00.000Z'}];
   if(sql.includes("left(stable_key,14)='inst-material:'"))return hasDecision?[{key:'inst-material:factura:1',version:1,hash:sourceHash(payload),payload,actorId:7,recordedAt:payload.recordedAt}]:[];
   if(sql.includes("kind='reference'"))return [];
   if(sql.startsWith('SELECT f.id AS native_id'))return [{native_id:1,issued_id:'e1',number:s.number,series:s.series,date:s.date,client_name:s.clientName,id_cliente:s.idCliente,base:'100',total:'121',identity_conflict:false}];
   if(sql.startsWith('SELECT f.id AS "nativeId"'))return [{...s,baseText:'100'}];
   if(sql.includes('FROM empresas_grupo_draxton'))return [{id:'society',name:'Sociedad sintética',isp_client_id:900}];
   if(sql.includes('FROM facturas_recibidas fr WHERE'))return hasDecision?[{...p,baseText:'50',imputed:false,hasCopies:false,confirmingEvidence:false,ocrCompleted:true,ocrInternal:null,dateProvenance:'FACTURA'}]:[];
   // Explicit empty fixture tables; no wildcard fallback hiding unexpected queries.
   if(sql.includes('FROM facturas_emitidas e WHERE')||sql.includes('FROM vinculaciones_facturas')||sql.includes('FROM componentes_venta_servicio')||sql.includes('FROM proveedores_venta_referencia')||sql.includes('FROM contratos_draxton')||sql.includes('FROM contratos_proveedor_draxton')||sql.includes('FROM rentabilidad_snapshots s')||sql.includes('FROM rentabilidad_lineas')||sql.includes('FROM imputaciones_coste_cliente')||sql.includes('FROM repartos_coste_cliente')||sql.includes('FROM documentos_coste_operadora')||sql.includes("WHERE kind IN ('cost','externalCost')"))return [];
   throw Error('UNEXPECTED_QUERY '+sql);
 };
 const blocks=await readBusinessBlocksSource(query,report,undefined,options.mode??'on');return {blocks,sqls};
}
test('actual native source reader uses saved rules, all material source proofs, same projection and strict RO/writer transaction metadata',async()=>{
 const previous=process.env.AREA4_OWNER_USER_ID;process.env.AREA4_OWNER_USER_ID='7';
 try{
  let r=await read();assert.equal(r.blocks.documents[0].cost,92);assert.equal(r.blocks.documents[0].installationSubgroupId,'INSTALACIONES_DRAXTON');assert.equal(r.blocks.selected.total.margin,8);assert.ok(r.sqls.some(s=>s.includes("left(stable_key,14)='inst-material:'")));
  r=await read({covered:4000});assert.equal(r.blocks.documents[0].cost,70.2);assert.equal(r.blocks.documents[0].knownCost,15);assert.equal(r.blocks.selected.total.margin,29.8);
  r=await read({covered:10000});assert.equal(r.blocks.documents[0].cost,15);assert.equal(r.blocks.documents[0].costStatus,'MANUAL');assert.equal(r.blocks.selected.total.margin,85);
  r=await read({legacy:true});assert.equal(r.blocks.documents[0].cost,null);assert.equal(r.blocks.documents[0].knownCost,15);assert.match(r.blocks.documents[0].costLabel!,/BASE de venta cubierta/);
  r=await read({covered:4000,stale:true});assert.equal(r.blocks.documents[0].cost,null);assert.match(r.blocks.documents[0].costLabel!,/fuentes no acreditadas/);
  r=await read({mode:'off'});assert.equal(r.blocks.documents[0].cost,92);
 }finally{if(previous===undefined)delete process.env.AREA4_OWNER_USER_ID;else process.env.AREA4_OWNER_USER_ID=previous;}
});
