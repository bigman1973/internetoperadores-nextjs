import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { randomUUID, createHash } from 'node:crypto';
import { Client } from 'pg';
const pathFile='/home/ubuntu/rentabilidad-20261124/privado/20261209-pr25-backend-pg-path.txt';
const root=readFileSync(pathFile,'utf8').trim();
assert(/^\/tmp\/pr25-backend-pg-[A-Za-z0-9]+$/.test(root));
const client=new Client({host:`${root}/socket`,port:55437,user:'io_staging_finanzas',database:'io_staging_finanzas'});
const results:any[]=[];
const hash='a'.repeat(64),schema='PR25_RECONCILIATION_V1';
function payload(kind:string,provider='CLOUD_101') { const id=randomUUID(),key=`synthetic:${id}`;
 const common={schema,provider,requestId:id,requestHash:hash,previousHash:null};
 if(kind==='assignment')return {...common,action:'assign',lineKey:key,sourceHash:hash,sourceVersion:'synthetic-v1',amountCents:'100',target:{kind:'contract',contractCode:'synthetic-contract'},month:'2026-11',state:'REAL',sale:null};
 if(kind==='rule')return {...common,action:'rule',key,signature:{provider,reference:'synthetic-service',domain:null},target:{kind:'internal'},effectiveFrom:'2026-11',effectiveTo:null,active:true};
 if(kind==='alert')return {...common,action:'resolve',alertKey:key,month:'2026-11',state:'resolved',type:'SOURCE_REVIEW'};
 return {...common,action:'manual_google',input:{action:'manual_google',provider,requestId:id,expectedVersion:0,expectedHash:null,reason:'Prueba sintética local',invoiceNumber:'SYN-1',invoiceDate:'2026-11-01',amount:'1.00',documentReference:'Documento sintético local',lines:[{description:'Workspace',amount:'1.00',reference:null,domain:null}],confirmed:true}};
}
async function insert(kind:string,p:any,patch:any={}) {await client.query('INSERT INTO public.rentabilidad_reconciliation_events(id,kind,provider,stable_key,version,source_hash,payload,actor_id,reason,request_id) VALUES($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10)',[patch.id??p.requestId,kind,patch.provider??p.provider,patch.key??p.lineKey??p.key??p.alertKey??`google:${p.requestId}`,patch.version??1,patch.hash??hash,JSON.stringify(p),patch.actor??7,'Prueba sintética local',patch.requestId??p.requestId]);}
async function check(name:string,fn:()=>Promise<any>,valid=false) {await client.query('SAVEPOINT probe');let error:any;
 try {await fn();} catch(e:any){error=e;}
 await client.query('ROLLBACK TO SAVEPOINT probe');
 if(valid)assert(!error,`${name}: ${error?.message}`);else assert(error,`${name}: accepted invalid mutation`);
 results.push({name,ok:true,accepted:valid,...(error?{code:error.code,error:error.message}:{})});
}
async function main() {
await client.connect();
try {
 const identity=(await client.query("SELECT current_database() db,current_user usr,current_setting('server_version') version,current_setting('listen_addresses') listen LIMIT 1")).rows[0];assert.equal(identity.db,'io_staging_finanzas');assert.equal(identity.usr,'io_staging_finanzas');assert(identity.version.startsWith('17.'));assert.equal(identity.listen,'');
 await client.query('BEGIN');
 await client.query("CREATE TABLE public.usuarios_admin(id integer PRIMARY KEY,activo boolean,rol text); INSERT INTO public.usuarios_admin VALUES(7,true,'SUPER_ADMIN'),(8,false,'SUPER_ADMIN'),(9,true,'GERENTE')");
 const sql=readFileSync('prisma/migrations/20261209_190000_area3_reconciliation_staging/migration.sql','utf8');await client.query(sql);
 for(const [kind,provider] of [['assignment','CLOUD_101'],['rule','CLOUD_101'],['alert','ZOOM'],['manual_google','GOOGLE_WORKSPACE']])await check(`valid ${kind}`,()=>insert(kind,payload(kind,provider)),true);
 const native=()=>({...payload('assignment','ZOOM'),target:{kind:'native_sale',saleId:'factura:synthetic'},sale:{id:'factura:synthetic',number:'ZOOM-SYN-1',month:'2026-11',clientCode:'ISP-SYN',clientName:'Cliente sintético final',sourceHash:hash}});
 await check('valid native_sale ZOOM',()=>insert('assignment',native()),true);
 const nr=()=>({...payload('rule','ZOOM'),target:{kind:'native_sale',saleId:'factura:synthetic'},nativeClient:{clientCode:'ISP-SYN',clientName:'Cliente sintético final'}});
 await check('valid native_sale rule ZOOM',()=>insert('rule',nr()),true);
 for(const value of [null,1,{},'','   '])await check(`contractCode type ${JSON.stringify(value)}`,()=>insert('assignment',{...payload('assignment'),target:{kind:'contract',contractCode:value}}));
 for(const value of [null,1,{},'','   '])await check(`sourceVersion ${JSON.stringify(value)}`,()=>insert('assignment',{...payload('assignment'),sourceVersion:value}));
 for(const kind of ['assignment','rule','alert','manual_google'])await check(`kind/action mismatch ${kind}`,()=>insert(kind,{...payload(kind,kind==='manual_google'?'GOOGLE_WORKSPACE':'CLOUD_101'),action:kind==='assignment'?'rule':'assign'}));
 for(const field of ['signature','target','effectiveFrom','effectiveTo','active'])await check(`rule missing ${field}`,()=>{const p:any=payload('rule');delete p[field];return insert('rule',p);});
 for(const field of ['requestHash','previousHash','schema','provider'])await check(`payload missing ${field}`,()=>{const p:any=payload('assignment');delete p[field];return insert('assignment',p);});
 await check('target extra',()=>insert('assignment',{...payload('assignment'),target:{kind:'internal',contractCode:'phantom'}}));
 await check('payload extra',()=>insert('assignment',{...payload('assignment'),unexpected:true}));
 await check('assignment amount number',()=>insert('assignment',{...payload('assignment'),amountCents:100}));
 await check('assignment month invalid',()=>insert('assignment',{...payload('assignment'),month:'2026-13'}));
 await check('assignment state pending',()=>insert('assignment',{...payload('assignment'),state:'PENDIENTE'}));
 await check('native_sale only Zoom',()=>insert('assignment',{...native(),provider:'CLOUD_101'}));
 await check('native_sale without evidence',()=>insert('assignment',{...native(),sale:null}));
 await check('native_sale mismatched id',()=>insert('assignment',{...native(),target:{kind:'native_sale',saleId:'different'}}));
 await check('native_sale no hash',()=>insert('assignment',{...native(),sale:{...(native() as any).sale,sourceHash:null}}));
 await check('native rule no client',()=>{const p:any=nr();delete p.nativeClient;return insert('rule',p);});
 await check('rule inverted validity',()=>insert('rule',{...payload('rule'),effectiveTo:'2026-10'}));
 await check('rule signature empty',()=>insert('rule',{...payload('rule'),signature:{provider:'CLOUD_101',reference:null,domain:null}}));
 await check('rule signature domain malformed',()=>insert('rule',{...payload('rule'),signature:{provider:'CLOUD_101',reference:null,domain:'https://example.org'}}));
 await check('alert state mismatch',()=>insert('alert',{...payload('alert'),state:'open'}));
 await check('alert global wrong channel',()=>insert('alert',{...payload('alert'),type:'CLIENT_NEGATIVE_MARGIN'}));
 for(const actor of [8,9,999])await check(`actor invalid ${actor}`,()=>insert('assignment',payload('assignment'),{actor}));
 const g:any=payload('manual_google','GOOGLE_WORKSPACE');
 await check('Google line budget mismatch',()=>insert('manual_google',{...g,input:{...g.input,amount:'2.00'}}));
 await check('Google impossible date',()=>insert('manual_google',{...g,input:{...g.input,invoiceDate:'2026-02-30'}}));
 await check('Google empty lines',()=>insert('manual_google',{...g,input:{...g.input,lines:[]}}));
 await check('Google unconfirmed',()=>insert('manual_google',{...g,input:{...g.input,confirmed:false}}));
 const p:any=payload('assignment');await insert('assignment',p);
 for(const [name,statement] of [['update','UPDATE public.rentabilidad_reconciliation_events SET reason=reason'],['delete','DELETE FROM public.rentabilidad_reconciliation_events'],['truncate','TRUNCATE public.rentabilidad_reconciliation_events']])await check(`append-only ${name}`,()=>client.query(statement));
 await check('head wrong version',()=>insert('assignment',{...p,requestId:randomUUID(),previousHash:hash},{version:3}));
 await check('head wrong previousHash',()=>insert('assignment',{...p,requestId:randomUUID(),previousHash:'b'.repeat(64)},{version:2}));
 await check('valid next head',()=>insert('assignment',{...p,requestId:randomUUID(),previousHash:hash},{version:2}),true);
 for(const [name,fn] of [['insert',()=>insert('assignment',payload('assignment'))],['update',()=>client.query('UPDATE public.rentabilidad_reconciliation_events SET reason=reason')],['delete',()=>client.query('DELETE FROM public.rentabilidad_reconciliation_events')],['truncate',()=>client.query('TRUNCATE public.rentabilidad_reconciliation_events')]] as const)await check(`replica ${name}`,async()=>{await client.query("SET LOCAL session_replication_role='replica'");return fn();});
 assert((await client.query("SELECT tgenabled FROM pg_trigger WHERE tgname LIKE 'rentabilidad_reconciliation_no_%' LIMIT 2")).rows.every(r=>r.tgenabled==='A'));
 await client.query('ROLLBACK');assert.equal((await client.query("SELECT to_regclass('public.rentabilidad_reconciliation_events') present LIMIT 1")).rows[0].present,null);
 writeFileSync(`${root}/results.json`,JSON.stringify({identity,migrationSha256:createHash('sha256').update(sql).digest('hex'),tests:results.length,passed:results.length,rollback:true,results},null,2)+'\n');
 console.log(`PG17 local SQL: ${results.length}/${results.length} PASS; rollback verified; ${root}/results.json`);
} finally {try{await client.query('ROLLBACK');}catch{}await client.end();}

}
main().catch(e=>{console.error(e);process.exitCode=1;});
