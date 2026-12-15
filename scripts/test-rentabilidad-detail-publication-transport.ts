import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import test from 'node:test';
import ts from 'typescript';
import { z } from 'zod';

/** SYNTHETIC_OFFLINE_ONLY: frozen source, closed imports, fake Prisma transaction.
 * No Prisma import, credentials, environment reads, DB, network or disk writes.
 * Run: TSX_DISABLE_CACHE=1 node --import tsx --test scripts/test-rentabilidad-detail-publication-transport.ts */
const root=path.resolve(__dirname,'..');
const baseline='4d1a752cd34c573117fb50af0d7bb537b79f22d4';
const file='lib/rentabilidad/detail-cache-store.ts';
const oldSource=execFileSync('git',['show',`${baseline}:${file}`],{cwd:root,encoding:'utf8',maxBuffer:256*1024});
const transportBaseline='d823061e';
const transportSource=execFileSync('git',['show',`${transportBaseline}:${file}`],{cwd:root,encoding:'utf8',maxBuffer:256*1024});
const newSource=fs.readFileSync(path.join(root,file),'utf8');
const read=(name:string)=>fs.readFileSync(path.join(root,'lib/rentabilidad',name),'utf8');
function compile(source:string,imports:Record<string,any>,env:Record<string,string>={}) {
  const module={exports:{} as any};
  const compiled=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true},reportDiagnostics:true});
  assert.equal(compiled.diagnostics?.filter(d=>d.category===ts.DiagnosticCategory.Error).length,0);
  // Same realm is required by sourceHash's exact Object.prototype check.
  vm.compileFunction(compiled.outputText,['module','exports','require','process'])(module,module.exports,
    (name:string)=>{assert(Object.hasOwn(imports,name),`UNREVIEWED_IMPORT:${name}`);return imports[name];},{env});
  return module.exports;
}
const types=compile(read('types.ts'),{'node:crypto':{createHash},zod:{z}});
const hash=types.sourceHash as (v:any)=>string;
const engine=read('bloques.ts').match(/export const BUSINESS_BLOCKS_ENGINE = '([^']+)'/)![1];
const stage=compile(read('detail-cache-stage.ts'),{});
const allStagePins=Object.fromEntries(stage.GET_DEPENDENCIES.map((table:string)=>[table,hash({rows:'1',fingerprint:'c'.repeat(32)})]));
const presentation=compile(read('presentation.ts'),{});
const normalizationSource=read('detail-package-normalization.ts');
const normalization=compile(normalizationSource,{zod:{z}});
const detail=compile(read('detail-cache.ts'),{zod:{z},'./types':types,'./bloques':{BUSINESS_BLOCKS_ENGINE:engine},'./presentation':presentation,
  './detail-package-normalization':normalization});
const clone=<T>(v:T):T=>JSON.parse(JSON.stringify(v));
const principal={actorId:3,principalId:3,isImpersonating:false,globalReadOnly:false};
const h={revision:'12',id:'00000000-0000-4000-8000-000000000001',version:2,hash:'a'.repeat(64)};
const pins={source_a:hash({rows:'1',fingerprint:'c'.repeat(32)})};
const productionPins={historicalSourcePin:'d'.repeat(64),installationsSourceHash:'e'.repeat(64),fastSourcePin:'f'.repeat(64)};
const sign=(r:any)=>{const {seal:_seal,...body}=r;return {...body,seal:hash(body)};};
function pack(environment='STAGING',change:(r:any)=>void=()=>{},completeStagePins=false) {
  const sourcePins=environment==='STAGING'?(completeStagePins?allStagePins:pins):productionPins;
  const sourcePin=hash({schema:detail.DETAIL_CACHE_SCHEMA,conversion:detail.DETAIL_CACHE_CONVERSION,engine,environment,pins:sourcePins});
  const rows=Array.from({length:12},(_,i)=>{
    const period=`2026-${String(i+1).padStart(2,'0')}`;
    const report={period,mode:'real',generatedAt:'2026-12-06T14:00:00.000Z',summary:{income:1.00000000003,cost:null,margin:-1.234567,pending:true},
      controls:{unicode:'á😀\ud800',escaped:'"\\\n',amountCents:'9007199254740993',zero:0,ordered:[null,false,0,'',1e-8]}};
    let r=detail.sealDetailReport(report,{environment,mode:'real',period,head:h,sourcePin,preparedAt:'2026-12-06T14:00:00.000Z'});
    change(r);r=sign({...r,reportHash:hash(r.report),parityHash:hash(r.report)});return r;
  });
  return detail.validatePreparedDetailCacheYear(sign({schema:detail.DETAIL_CACHE_PACKAGE,environment,year:'2026',mode:'real',revision:h.revision,sourcePin,pins:sourcePins,rows}));
}

/** Independent exact-number JSONB equality model. Unlike JSON.parse, numeric
 * tokens preserve arbitrary decimal precision, exponent equivalence and -0=0.
 * Objects ignore key order and duplicate keys keep the last value; arrays do not.
 * This models only equality, NOT PostgreSQL triggers/driver/performance. */
function jsonbCanonical(text:string,omitRoot=new Set<string>()):string {
  const tokens=text.match(/"(?:[^"\\]|\\.)*"|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null|[{}\[\],:]/g)!;
  let i=0;
  function number(token:string) {
    const m=token.match(/^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/)!;
    let digits=(m[2]+(m[3]??'')).replace(/^0+/,'');let exponent=BigInt(m[4]??'0')-BigInt((m[3]??'').length);
    if(!digits)return '0';while(digits.endsWith('0')){digits=digits.slice(0,-1);exponent++;}
    return `${m[1]}${digits}e${exponent}`;
  }
  function value(depth=0):any {
    const token=tokens[i++];
    if(token==='{') {
      const entries=new Map<string,any>();
      if(tokens[i]!=='}')do{const key=JSON.parse(tokens[i++]);assert.equal(tokens[i++],':');const child=value(depth+1);
        if(depth!==0||!omitRoot.has(key))entries.set(key,child);if(tokens[i]!==',')break;i++;}while(true);
      assert.equal(tokens[i++],'}');return ['object',[...entries].sort(([a],[b])=>a<b?-1:a>b?1:0)];
    }
    if(token==='[') {
      const items=[];if(tokens[i]!==']')do{items.push(value(depth+1));if(tokens[i]!==',')break;i++;}while(true);
      assert.equal(tokens[i++],']');return ['array',items];
    }
    if(token.startsWith('"'))return ['string',JSON.parse(token)];
    if(['null','true','false'].includes(token))return [token];
    return ['number',number(token)];
  }
  const result=value();assert.equal(i,tokens.length);return JSON.stringify(result);
}
const equalBody=(a:string,b:string)=>jsonbCanonical(a,new Set(['preparedAt','seal']))===jsonbCanonical(b,new Set(['preparedAt','seal']));
function body(v:any){const {preparedAt:_at,seal:_seal,...out}=v;return out;}
type Scenario={environment?:string;replay?:boolean;mutate?:(row:any,i:number)=>any;rawText?:(text:string,i:number)=>string;
  hashMismatch?:boolean;headMismatch?:boolean;pinMismatch?:boolean;installed?:boolean;owner?:boolean;identity?:boolean;fence?:boolean;invalidPrincipal?:boolean;
  proof?:unknown;omitProof?:boolean;missingStored?:boolean;stageChunk?:{offset:number};completeStagePins?:boolean;
  headMismatchPeriod?:string;pinMismatchTable?:string};
function harness(source:string,p:any,scenario:Scenario={}) {
  const environment=scenario.environment??p.environment;
  const dependencies:string[]=scenario.completeStagePins?stage.GET_DEPENDENCIES:['source_a'];
  const env:Record<string,string>={RENTABILIDAD_ENABLED:'1',AREA4_OWNER_USER_ID:'3',VERCEL_ENV:environment==='STAGING'?'preview':'production',
    FINANCE_STAGING_SANDBOX:environment==='STAGING'?'1':'0',VERCEL_GIT_COMMIT_REF:'staging',RENTABILIDAD_PRODUCTION_READ_ONLY:'1',FINANCE_EXTERNAL_ACTIONS_DISABLED:'1',
    DATABASE_URL:environment==='STAGING'?'postgresql://io_staging_finanzas@example.invalid/io_staging_finanzas':'postgresql://postgres@yamanote.proxy.rlwy.net:34880/railway'};
  const rows=new Map<string,{text:string;hash:string}>();
  if(scenario.replay)for(const [i,r] of p.rows.entries()) {
    const changed=scenario.mutate?.(clone(r),i)??clone(r);let text=JSON.stringify(changed);text=scenario.rawText?.(text,i)??text;
    rows.set(r.period,{text,hash:scenario.hashMismatch?'f'.repeat(64):r.reportHash});
  }
  const initial=[...rows].map(([key,r])=>[key,{...r}] as const);
  const sql:Array<{method:string;sql:string;args:any[]}>=[];const phases:Array<{inTx:boolean;replayBody:boolean}>=[];
  // Instrument ONLY the export supplied to the store. Whole-package validation
  // still calls the frozen module's private validator, without monkey-patching it.
  const validations:Array<{inTx:boolean}>=[];
  const headHashes:Array<{insertCount:number}>=[],pinHashes:Array<{insertCount:number}>=[];
  const fences:Array<{insertCount:number;headHashes:number;pinHashes:number;sqlCount:number}>=[];
  let inTx=false,connected=0,committed=false,rolledBack=false,options:any;
  const tx:any={
    $executeRawUnsafe:async(s:string,...args:any[])=>{sql.push({method:'execute',sql:s,args});assert.match(s,/^INSERT INTO /);insert(args);return scenario.replay?0:1;},
    $queryRawUnsafe:async(s:string,...args:any[])=>{
      sql.push({method:'query',sql:s,args});
      if(s.includes('current_database()'))return scenario.identity===false?[]:[{db:environment==='STAGING'?'io_staging_finanzas':'railway',usr:environment==='STAGING'?'io_staging_finanzas':'postgres',ro:'off',isolation:'read committed',replication:'origin'}];
      if(s.includes('FROM usuarios_admin'))return scenario.owner===false?[]:[{id:3}];
      if(s.includes('pg_advisory_xact_lock'))return [{locked:''}];
      if(s.includes('count(t.oid)'))return [{count:s.includes('c.relname=ANY')?dependencies.length:1}];
      if(s.includes('to_regclass'))return [{installed:scenario.installed!==false}];
      if(s.includes('UNION ALL')&&s.includes('ORDER BY period LIMIT 12')) {
        assert.equal(args.length,13); assert.deepEqual(args.slice(0,12),p.rows.map((r:any)=>r.period)); assert.equal(args[12],'graph');
        return p.rows.map((r:any)=>({period:r.period,...h,revision:scenario.headMismatch||scenario.headMismatchPeriod===r.period?'13':h.revision}));
      }
      if(s.includes('rentabilidad_get_revisions')&&args.length===2) { assert.equal(args[1],'graph'); return [{...h,revision:scenario.headMismatch||scenario.headMismatchPeriod===args[0]?'13':h.revision}]; }
      if(s==='SELECT detail_head LIMIT 1'||s==='SELECT production_head LIMIT 1')return [{...h,revision:scenario.headMismatch?'13':h.revision}];
      if(s.includes('pin_index')&&s.includes('FROM (')) {
        assert.deepEqual(args,[]);assert(s.endsWith(`ORDER BY pin_index LIMIT ${dependencies.length}`));
        for(const [index,table] of dependencies.entries()) {
          assert(s.includes(`SELECT ${index}::int AS pin_index,'${table}'::text AS table_name`));
          assert(s.includes(`FROM public."${table}" r`));
        }
        return dependencies.map((table_name,pin_index)=>({pin_index,table_name,rows:'1',fingerprint:(scenario.pinMismatch||scenario.pinMismatchTable===table_name?'b':'c').repeat(32)}));
      }
      if(s.includes('row_to_json'))return [{rows:'1',fingerprint:(scenario.pinMismatch||dependencies.some(table=>scenario.pinMismatchTable===table&&s.includes(`public."${table}"`))?'b':'c').repeat(32)}];
      if(s.startsWith('INSERT INTO ')) {
        assert.match(s,/ON CONFLICT DO NOTHING\s+RETURNING/);
        assert.match(s,/payload - 'report' AS metadata,report_hash AS hash/);
        assert.match(s,/payload - 'preparedAt' - 'seal' = \$14::jsonb - 'preparedAt' - 'seal'/);
        const existed=rows.has(args[3]);insert(args);return existed?[]:compact(rows.get(args[3])!,args[13]);
      }
      if(s.includes('FROM public.rentabilidad_public_detail_reports')) {
        const stored=rows.get(args[3]);if(!stored||scenario.missingStored)return [];
        if(s.includes('AS "bodyMatches"')) {
          assert.match(s,/payload - 'preparedAt' - 'seal' = \$9::jsonb - 'preparedAt' - 'seal'/);
          assert.match(s,/LIMIT 1/);return compact(stored,args[8]);
        }
        assert.match(s,/SELECT payload,report_hash AS hash/);return [{payload:JSON.parse(stored.text),hash:stored.hash}];
      }
      throw Error(`UNEXPECTED_SQL:${s}`);
    },
  };
  function compact(stored:{text:string;hash:string},expected:string) {
    // Remove report from the actual stored object, keeping every metadata key and type.
    const metadata=JSON.parse(stored.text);delete metadata.report;
    const proof=scenario.omitProof?{}:{bodyMatches:Object.hasOwn(scenario,'proof')?scenario.proof:equalBody(stored.text,expected)};
    return [{...proof,metadata,hash:stored.hash}];
  }
  function insert(args:any[]) {
    const period=args[3];if(rows.has(period))return;
    const i=p.rows.findIndex((r:any)=>r.period===period);let r=JSON.parse(args[13]);r=scenario.mutate?.(r,i)??r;
    let text=JSON.stringify(r);text=scenario.rawText?.(text,i)??text;
    rows.set(period,{text,hash:scenario.hashMismatch?'f'.repeat(64):args[12]});
  }
  const prisma={$transaction:async(fn:any,opts:any)=>{
    connected++;options=opts;inTx=true;
    try{const result=await fn(tx);committed=true;return result;}catch(e){rolledBack=true;rows.clear();for(const [key,r]of initial)rows.set(key,r);throw e;}finally{inTx=false;}
  }};
  const adapter={FAST_PRODUCTION_HEAD_SQL:'SELECT production_head LIMIT 1',productionFastSummaryInstalled:async()=>true,
    readProductionFastSourcePin:async()=>({historicalSourcePin:productionPins.historicalSourcePin,installationsSourceHash:productionPins.installationsSourceHash,sourcePin:productionPins.fastSourcePin})};
  const store=compile(source,{'./bloques':{BUSINESS_BLOCKS_ENGINE:engine},'./bloques-reader':{businessBlocksStageConfigured:(e:any)=>e.FINANCE_STAGING_SANDBOX==='1'&&e.VERCEL_ENV==='preview',assertBusinessBlocksSelect:()=>{}},
    './detail-cache-stage':{GET_DEPENDENCIES:dependencies,FAST_HEAD_SQL:`SELECT r.revision::text AS revision,s.id,s.version,s.source_hash AS hash\n  FROM rentabilidad_get_revisions r CROSS JOIN LATERAL (\n    SELECT id,version,source_hash FROM rentabilidad_snapshots WHERE month=$1\n    ORDER BY CASE WHEN kind='PROYECCION' THEN 0 ELSE 1 END,kind ASC,version DESC LIMIT 1\n  ) s WHERE r.graph=$2 ORDER BY r.revision DESC LIMIT 1`},'./fast-summary':{GET_GRAPH:'graph',PRODUCTION_GET_GRAPH:'prodgraph',memoizeSnapshotQueries:(q:any)=>q},
    './types':{...types,sourceHash:(v:any)=>{
      phases.push({inTx,replayBody:!!v?.report&&!!v?.period&&!Object.hasOwn(v,'seal')&&!Object.hasOwn(v,'preparedAt')});
      const insertCount=sql.filter(q=>q.sql.startsWith('INSERT INTO ')).length;
      if(inTx&&v&&Object.hasOwn(v,'revision')&&Object.hasOwn(v,'id')&&Object.hasOwn(v,'version')&&Object.hasOwn(v,'hash'))headHashes.push({insertCount});
      if(inTx&&v&&Object.keys(v).length===2&&Object.hasOwn(v,'rows')&&Object.hasOwn(v,'fingerprint'))pinHashes.push({insertCount});
      return hash(v);
    }},
    './detail-cache':{...detail,validateDetailCacheRow:(raw:unknown)=>{validations.push({inTx});return detail.validateDetailCacheRow(raw);}},
    './detail-cache-production':adapter,'../prisma':{prisma}},env);
  const actor=scenario.invalidPrincipal?{...principal,actorId:4}:principal;
  async function run() {
    try{return {ok:true,result:await store.publishDetailCacheYear(p,actor,async()=>{
      fences.push({insertCount:sql.filter(q=>q.sql.startsWith('INSERT INTO ')).length,headHashes:headHashes.length,pinHashes:pinHashes.length,sqlCount:sql.length});
      if(scenario.fence)throw Error('DERIVED_FENCE_FAILED');
    },scenario.stageChunk)};}
    catch(e:any){return {ok:false,error:{name:e.name,message:e.message,code:e.code,issues:clone(e.issues??null)}};}
  }
  return {run,sql,phases,validations,rows,headHashes,pinHashes,fences,state:()=>({connected,committed,rolledBack,options})};
}
async function equivalent(p:any,scenario:Scenario={}) {
  const old=harness(oldSource,p,scenario),current=harness(newSource,p,scenario);
  const expected=await old.run(),actual=await current.run();assert.deepEqual(actual,expected);
  assert.deepEqual([...current.rows], [...old.rows]);assert.deepEqual(current.state(),old.state());
  assert.deepEqual(inserts(current).map(q=>q.args),inserts(old).map(q=>q.args));
  for(const q of [...fullReads(current),...compactReads(current)]) {
    const original=fullReads(old).find(r=>r.args[3]===q.args[3]);assert(original);
    assert.deepEqual(q.args.slice(0,8),original.args);
    if(q.args.length===9)assert.equal(q.args[8],JSON.stringify(p.rows.find((r:any)=>r.period===q.args[3])));
  }
  return {old,current,result:actual};
}
const inserts=(h:ReturnType<typeof harness>)=>h.sql.filter(q=>q.sql.startsWith('INSERT INTO '));
const fullReads=(h:ReturnType<typeof harness>)=>h.sql.filter(q=>q.sql.includes('SELECT payload,report_hash AS hash'));
const compactReads=(h:ReturnType<typeof harness>)=>h.sql.filter(q=>q.sql.includes('AS "bodyMatches"')&&!q.sql.startsWith('INSERT INTO '));
const phaseCounts=(events:Array<{inTx:boolean}>)=>events.reduce((counts,event)=>{counts[event.inTx?'inside':'before']++;return counts;},{before:0,inside:0});
const bodyHashCounts=(h:ReturnType<typeof harness>)=>phaseCounts(h.phases.filter(event=>event.replayBody));
const validationCounts=(h:ReturnType<typeof harness>)=>phaseCounts(h.validations);

/** 4d has no chunk API: run it ONLY as the full publisher. Project the unchanged
 * full result/rows and match its frozen INSERT arguments by period, never index. */
async function chunkMatchesFull(offset:number,scenario:Scenario={}) {
  const p=pack('STAGING',()=>{},true),before=JSON.stringify(p);
  const normalScenario={...scenario,completeStagePins:true};
  assert.equal(Object.hasOwn(normalScenario,'stageChunk'),false);
  const {old,current:full,result:fullResult}=await equivalent(p,normalScenario);
  const current=harness(newSource,p,{...normalScenario,stageChunk:{offset}}),result=await current.run();
  assert.equal(fullResult.ok,true);assert.equal(result.ok,true);
  const selected=p.rows.slice(offset,offset+3).map((r:any)=>r.period);
  const projected={...fullResult.result,periods:fullResult.result.periods.filter((period:string)=>selected.includes(period)),
    parityHashes:fullResult.result.parityHashes.filter((r:any)=>selected.includes(r.period))};
  assert.deepEqual(result,{ok:true,result:projected});
  assert.deepEqual(result.result.periods,selected);
  assert.deepEqual(result.result.parityHashes,p.rows.slice(offset,offset+3).map((r:any)=>({period:r.period,hash:r.parityHash})));
  assert.deepEqual(inserts(current).map(q=>q.args[3]),selected);
  for(const q of inserts(current)) {
    const frozen=inserts(old).find(original=>original.args[3]===q.args[3]);assert(frozen);
    assert.equal(q.method,'query');assert.equal(q.args.length,15);assert.deepEqual(q.args,frozen.args);
    assert.deepEqual(q.args,inserts(full).find(original=>original.args[3]===q.args[3])!.args);
  }
  const selectedRows=(h:ReturnType<typeof harness>)=>[...h.rows].filter(([period])=>selected.includes(period));
  assert.deepEqual(selectedRows(current),selectedRows(full));assert.deepEqual(selectedRows(current),selectedRows(old));
  assert.equal(JSON.stringify(p),before);
  assert.deepEqual(current.state(),{connected:1,committed:true,rolledBack:false,options:{isolationLevel:'ReadCommitted',timeout:60_000,maxWait:15_000}});
  return {p,old,full,current,result,selected};
}
function assertCompleteChunkFences(current:ReturnType<typeof harness>,p:any) {
  assert.equal(stage.GET_DEPENDENCIES.length,19);
  const first=current.sql.findIndex(q=>q.sql.startsWith('INSERT INTO '));assert(first>=0);
  const prefix=current.sql.slice(0,first);
  const heads=prefix.filter(q=>q.sql.includes('publication_heads ORDER BY period LIMIT 12'));
  const pins=prefix.filter(q=>q.sql.includes('ORDER BY pin_index LIMIT 19'));
  assert.equal(heads.length,1);assert.deepEqual(heads[0].args,[...p.rows.map((r:any)=>r.period),'graph']);
  assert.equal((heads[0].sql.match(/r\.graph=\$13\b/g)??[]).length,12);
  assert.equal(pins.length,1);assert.deepEqual(pins[0].args,[]);
  for(const [index,table] of stage.GET_DEPENDENCIES.entries())assert(pins[0].sql.includes(`SELECT ${index}::int AS pin_index,'${table}'::text AS table_name`));
  assert.deepEqual(current.headHashes,Array.from({length:24},()=>({insertCount:0})));
  assert.deepEqual(current.pinHashes,Array.from({length:19},()=>({insertCount:0})));
  assert.deepEqual(current.fences,[{insertCount:0,headHashes:24,pinHashes:19,sqlCount:first}]);
  assert.equal(prefix.filter(q=>q.sql.includes('current_database()')).length,1);
  assert.equal(prefix.filter(q=>q.sql.includes('FROM usuarios_admin')).length,2);
  const lock=prefix.findIndex(q=>q.sql.includes('pg_advisory_xact_lock'));
  const installed=prefix.findIndex(q=>q.sql.includes('to_regclass'));
  const head=prefix.indexOf(heads[0]),pin=prefix.indexOf(pins[0]);
  assert(lock>=0&&installed>lock&&head>installed&&pin>head);
}

test('four STAGING chunks: three exact INSERTs/column arguments, projected full results and all12/19 fences before first write',async()=>{
  for(const offset of [0,3,6,9]) {
    const {p,current}=await chunkMatchesFull(offset);
    assert.equal(inserts(current).length,3);assert.equal(current.rows.size,3);
    assert.equal(fullReads(current).length,0);assert.equal(compactReads(current).length,0);
    assert.deepEqual(validationCounts(current),{before:3,inside:0});assert.deepEqual(bodyHashCounts(current),{before:3,inside:0});
    assertCompleteChunkFences(current,p);
  }
});
test('four exact chunk replays: three compact reads, no full payload or in-TX prevalidation/hash work',async()=>{
  for(const offset of [0,3,6,9]) {
    const {p,current}=await chunkMatchesFull(offset,{replay:true});
    assert.equal(inserts(current).length,3);assert.equal(compactReads(current).length,3);assert.equal(fullReads(current).length,0);
    assert.equal(current.rows.size,12);
    assert.deepEqual(validationCounts(current),{before:3,inside:0});assert.deepEqual(bodyHashCounts(current),{before:3,inside:0});
    assertCompleteChunkFences(current,p);
  }
});
test('chunk replay changed timestamp/valid original seal keeps the original metadata validation fallback',async()=>{
  for(const offset of [0,3,6,9]) {
    const {current}=await chunkMatchesFull(offset,{replay:true,mutate:r=>sign({...r,preparedAt:'2026-12-07T15:01:02+01:00'})});
    assert.equal(inserts(current).length,3);assert.equal(compactReads(current).length,3);assert.equal(fullReads(current).length,0);
    assert.deepEqual(validationCounts(current),{before:3,inside:3});assert.deepEqual(bodyHashCounts(current),{before:3,inside:3});
  }
});
test('chunk replay false SQL body proof keeps original full-payload rounding fallback',async()=>{
  const p=pack('STAGING',r=>{r.report.controls.large=9007199254740992;},true);
  const scenario:Scenario={completeStagePins:true,replay:true,rawText:text=>text.replace('"large":9007199254740992','"large":9007199254740993')};
  const {old,current:full,result:fullResult}=await equivalent(p,scenario);assert.equal(fullResult.ok,true);
  for(const offset of [0,3,6,9]) {
    const current=harness(newSource,p,{...scenario,stageChunk:{offset}}),result=await current.run();assert.equal(result.ok,true);
    const selected=p.rows.slice(offset,offset+3).map((r:any)=>r.period);
    assert.deepEqual(result.result,{...fullResult.result,periods:selected,parityHashes:fullResult.result.parityHashes.filter((r:any)=>selected.includes(r.period))});
    assert.equal(inserts(current).length,3);assert.equal(compactReads(current).length,3);assert.equal(fullReads(current).length,3);
    assert.deepEqual(validationCounts(current),{before:3,inside:3});assert.deepEqual(bodyHashCounts(current),{before:3,inside:3});
    for(const q of inserts(current))assert.deepEqual(q.args,inserts(old).find(original=>original.args[3]===q.args[3])!.args);
    assert.deepEqual([...current.rows],[...full.rows]);
  }
});
test('third corrupt stored row in every chunk rolls back three attempted inserts and persists zero',async()=>{
  for(const offset of [0,3,6,9]) {
    const p=pack('STAGING',()=>{},true),current=harness(newSource,p,{completeStagePins:true,stageChunk:{offset},
      mutate:(r,i)=>i===offset+2?({...r,seal:'f'.repeat(64)}):r});
    const result=await current.run();assert.equal(result.ok,false);assert.equal(result.error?.message,'DETAIL_CACHE_SEAL_MISMATCH');
    assert.deepEqual(inserts(current).map(q=>q.args[3]),p.rows.slice(offset,offset+3).map((r:any)=>r.period));
    assert.equal(inserts(current).length,3);assert.equal(current.rows.size,0);
    assert.equal(current.state().committed,false);assert.equal(current.state().rolledBack,true);
    assert.deepEqual(validationCounts(current),{before:3,inside:1});assert.deepEqual(bodyHashCounts(current),{before:3,inside:0});
  }
});
test('chunk validates the complete twelve-row package before connection, including unselected corrupt rows',async()=>{
  for(const offset of [0,3,6,9]) {
    const invalid=pack('STAGING',()=>{},true),outside=offset===0?11:0;invalid.rows[outside].seal='f'.repeat(64);
    const current=harness(newSource,invalid,{completeStagePins:true,stageChunk:{offset}}),result=await current.run();
    assert.equal(result.ok,false);assert.equal(current.state().connected,0);assert.equal(current.sql.length,0);assert.equal(current.rows.size,0);
    assert.deepEqual(validationCounts(current),{before:0,inside:0});assert.deepEqual(bodyHashCounts(current),{before:0,inside:0});
  }
});
test('chunk fences still reject unselected head CAS and every one of nineteen pins before any INSERT',async()=>{
  for(const offset of [0,3,6,9]) {
    const p=pack('STAGING',()=>{},true),outside=p.rows[offset===0?11:0].period;
    const scenarios:Scenario[]=[{headMismatchPeriod:outside},...stage.GET_DEPENDENCIES.map((pinMismatchTable:string)=>({pinMismatchTable})),
      {identity:false},{installed:false},{owner:false},{fence:true},{invalidPrincipal:true}];
    for(const scenario of scenarios) {
      const current=harness(newSource,p,{...scenario,completeStagePins:true,stageChunk:{offset}}),result=await current.run();
      assert.equal(result.ok,false);assert.equal(inserts(current).length,0);assert.equal(current.rows.size,0);
      if(scenario.headMismatchPeriod||scenario.pinMismatchTable)assert.equal(result.error?.message,'DETAIL_CACHE_SOURCE_CHANGED');
    }
  }
});
test('invalid chunks: Production, offset -1/1/12/float, null and closed-key violations reject before connection',async()=>{
  const invalidChunks:unknown[]=[{offset:-1},{offset:1},{offset:12},{offset:0.5},null,{offset:0,extra:true},{},
    {extra:0},{offset:undefined},{offset:'0'},[],0,'0'];
  for(const [environment,chunks] of [['STAGING',invalidChunks],['PRODUCTION',[{offset:0},{offset:3},{offset:6},{offset:9}]]] as const) {
    for(const stageChunk of chunks) {
      const p=pack(environment),current=harness(newSource,p,{stageChunk:stageChunk as {offset:number}}),result=await current.run();
      assert.equal(result.ok,false);assert.equal(result.error?.message,'DETAIL_CACHE_CHUNK_INVALID');
      assert.equal(current.state().connected,0);assert.equal(current.sql.length,0);assert.equal(current.rows.size,0);
      assert.deepEqual(validationCounts(current),{before:0,inside:0});assert.deepEqual(bodyHashCounts(current),{before:0,inside:0});
    }
  }
});

test('fresh STAGING: exact results, 12 INSERT RETURNING, zero full-payload SELECT, hashes before TX',async()=>{
  const p=pack(),before=JSON.stringify(p);const {old,current,result}=await equivalent(p);assert.equal(result.ok,true);
  assert.match(newSource,/const publicationRows=stageChunk===undefined\?p\.rows:p\.rows\.slice\(stageChunk\.offset,stageChunk\.offset\+3\)/);
  assert.match(newSource,/const stageRows=p\.environment==='STAGING'\?publicationRows\.map\(r=>\{/);
  assert.deepEqual(result.result.periods,p.rows.map((r:any)=>r.period));
  assert.deepEqual(result.result.parityHashes,p.rows.map((r:any)=>({period:r.period,hash:r.parityHash})));
  assert.equal(inserts(current).length,12);assert(inserts(current).every(q=>q.method==='query'));
  assert.equal(fullReads(old).length,12);assert.equal(fullReads(current).length,0);assert.equal(compactReads(current).length,0);
  assert.equal(current.sql.length,old.sql.length-23);
  assert.deepEqual(validationCounts(current),{before:12,inside:0});assert.deepEqual(validationCounts(old),{before:0,inside:12});
  assert.deepEqual(bodyHashCounts(current),{before:12,inside:0});assert.deepEqual(bodyHashCounts(old),{before:0,inside:24});
  assert.equal(JSON.stringify(p),before);assert.deepEqual(current.state().options,{isolationLevel:'ReadCommitted',timeout:60_000,maxWait:15_000});
});
test('exact replay: small SELECT, same prevalidated rows, no in-TX validation or body hashing',async()=>{
  const {old,current,result}=await equivalent(pack(),{replay:true});assert.equal(result.ok,true);
  assert.equal(inserts(current).length,12);assert.equal(compactReads(current).length,12);assert.equal(fullReads(current).length,0);
  assert.deepEqual(validationCounts(current),{before:12,inside:0});assert.deepEqual(bodyHashCounts(current),{before:12,inside:0});
  assert.deepEqual(validationCounts(old),{before:0,inside:12});assert.deepEqual(bodyHashCounts(old),{before:0,inside:24});
});
test('replay with changed preparedAt and valid old seal: small SELECT, 12 original in-TX validations and hashes',async()=>{
  const {current,result}=await equivalent(pack(),{replay:true,mutate:r=>sign({...r,preparedAt:'2026-12-07T15:01:02+01:00'})});
  assert.equal(result.ok,true);assert.equal(compactReads(current).length,12);assert.equal(fullReads(current).length,0);
  assert.deepEqual(validationCounts(current),{before:12,inside:12});assert.deepEqual(bodyHashCounts(current),{before:12,inside:12});
});
test('metadata corruption, extra keys, missing/null fields and stored hash produce identical rejection',async()=>{
  const cases:Array<(r:any)=>any>=[r=>({...r,seal:'f'.repeat(64)}),r=>({...r,preparedAt:'invalid'}),r=>({...r,preparedAt:null}),r=>({...r,preparedAt:123}),
    r=>({...r,preparedAt:{value:r.preparedAt}}),r=>({...r,preparedAt:[r.preparedAt]}),r=>({...r,preparedAt:true}),
    r=>({...r,seal:null}),r=>({...r,seal:['f'.repeat(64)]}),r=>({...r,seal:123}),r=>({...r,seal:true}),r=>({...r,seal:{value:r.seal}}),
    r=>({...r,extra:1}),r=>({...r,extra:null}),r=>({...r,extra:{nested:true}}),r=>({...r,head:{...r.head,extra:1}}),
    r=>({...r,scope:null}),r=>({...r,parityHash:123}),r=>{delete r.preparedAt;return r;},r=>{delete r.seal;return r;},
    r=>{delete r.scope;return r;},r=>{delete r.head;return r;}];
  for(const mutate of cases){
    const p=pack(),changed=mutate(clone(p.rows[0]));
    const {result,current}=await equivalent(p,{replay:true,mutate});assert.equal(result.ok,false);
    assert.equal(fullReads(current).length,equalBody(JSON.stringify(changed),JSON.stringify(p.rows[0]))?0:1);
    assert.deepEqual(validationCounts(current),{before:12,inside:1});assert.deepEqual(bodyHashCounts(current),{before:12,inside:0});
  }
  const {result,current}=await equivalent(pack(),{replay:true,hashMismatch:true});assert.equal(result.ok,false);assert.equal(fullReads(current).length,0);
  assert.equal(result.error?.message,'DETAIL_CACHE_PUBLICATION_CONFLICT');
  assert.deepEqual(validationCounts(current),{before:12,inside:1});assert.deepEqual(bodyHashCounts(current),{before:12,inside:0});
  console.log('DETAIL_PUBLICATION_METADATA_REJECTIONS_PASS',cases.length+1);
});
test('stored hash mismatch plus corrupt metadata preserves original validation-error precedence against 4d',async()=>{
  const cases:Array<(r:any)=>any>=[r=>({...r,seal:'f'.repeat(64)}),r=>({...r,preparedAt:'invalid'}),r=>({...r,preparedAt:null}),
    r=>({...r,seal:null}),r=>({...r,extra:1}),r=>{delete r.preparedAt;return r;},r=>{delete r.seal;return r;}];
  for(const mutate of cases) {
    const {old,current,result}=await equivalent(pack(),{replay:true,hashMismatch:true,mutate});assert.equal(result.ok,false);
    assert.notEqual(result.error?.message,'DETAIL_CACHE_PUBLICATION_CONFLICT');
    assert.deepEqual(validationCounts(current),{before:12,inside:1});assert.deepEqual(validationCounts(old),{before:0,inside:1});
    assert.deepEqual(bodyHashCounts(current),{before:12,inside:0});
  }
});
test('body false: full original fallback for changed body, private report, reportHash or schema',async()=>{
  const cases=[(r:any)=>sign({...r,report:{...r.report,summary:{...r.report.summary,income:999}}}),
    (r:any)=>sign({...r,report:{...r.report,currentConfig:{}}}),(r:any)=>({...r,reportHash:'f'.repeat(64)}),(r:any)=>({...r,schema:'old'})];
  for(const mutate of cases){const {current,result}=await equivalent(pack(),{replay:true,mutate});assert.equal(result.ok,false);assert.equal(fullReads(current).length,1);}
});
test('SQL false must preserve legacy JSON.parse rounding acceptance, not reject precision differences',async()=>{
  const p=pack('STAGING',r=>{r.report.controls.large=9007199254740992;});
  const {current,result}=await equivalent(p,{replay:true,rawText:text=>text.replace('"large":9007199254740992','"large":9007199254740993')});
  assert.equal(result.ok,true);assert.equal(fullReads(current).length,12);assert.equal(compactReads(current).length,12);
  assert.deepEqual(validationCounts(current),{before:12,inside:12});assert.deepEqual(bodyHashCounts(current),{before:12,inside:12});
});
test('only boolean true is a proof; null/absent/false/string results use the original payload',async()=>{
  const scenarios:Scenario[]=[false,null,undefined,'true','false',0,1,[],{},new Boolean(true)].map(proof=>({proof}));
  scenarios.push({omitProof:true});
  for(const replay of [false,true])for(const scenario of scenarios) {
    const {current,result}=await equivalent(pack(),{...scenario,replay});assert.equal(result.ok,true);
    assert.equal(fullReads(current).length,12);assert.equal(compactReads(current).length,replay?12:0);
    assert.deepEqual(validationCounts(current),{before:12,inside:12});assert.deepEqual(bodyHashCounts(current),{before:12,inside:12});
  }
  const {current,result}=await equivalent(pack(),{replay:true,missingStored:true});assert.equal(result.ok,false);assert.equal(fullReads(current).length,1);
  assert.deepEqual(validationCounts(current),{before:12,inside:1});assert.deepEqual(bodyHashCounts(current),{before:12,inside:0});
});
test('JSONB model: decimal/exponent/-0, keys, duplicate keys, escaping, arrays and nulls',async()=>{
  assert.equal(jsonbCanonical('{"n":1.2300,"a":null}'),jsonbCanonical('{"a":null,"n":123e-2}'));
  assert.equal(jsonbCanonical('{"n":-0}'),jsonbCanonical('{"n":0.000}'));
  assert.equal(jsonbCanonical('{"n":1,"n":2}'),jsonbCanonical('{"n":2}'));
  assert.equal(jsonbCanonical('{"x":"\\u00e1"}'),jsonbCanonical('{"x":"á"}'));
  assert.notEqual(jsonbCanonical('[1,null]'),jsonbCanonical('[null,1]'));
  assert.notEqual(jsonbCanonical('{"a":null}'),jsonbCanonical('{}'));
  assert.notEqual(jsonbCanonical('{"n":9007199254740993}'),jsonbCanonical('{"n":9007199254740992}'));
  assert.equal(equalBody('{"preparedAt":null,"seal":[],"report":{}}','{"report":{}}'),true);
  assert.equal(equalBody('{"report":{"preparedAt":1}}','{"report":{"preparedAt":2}}'),false);
  assert.equal(equalBody('{"report":{"seal":1}}','{"report":{"seal":2}}'),false);
  const p=pack();const {current,result}=await equivalent(p,{replay:true,rawText:text=>text.replace('"zero":0','"zero":-0').replace('"income":1.00000000003','"income":100000000003e-11').replace('á','\\u00e1')});
  assert.equal(result.ok,true);assert.equal(fullReads(current).length,0);
});
test('all identity/install/owner/head/pin/lease/ACL fences precede first INSERT, same failures',async()=>{
  for(const scenario of [{identity:false},{installed:false},{owner:false},{headMismatch:true},{pinMismatch:true},{fence:true},{invalidPrincipal:true}]) {
    const {current,result}=await equivalent(pack(),scenario);assert.equal(result.ok,false);assert.equal(inserts(current).length,0);
  }
});
test('late corrupt row rolls back all twelve attempted inserts atomically',async()=>{
  const {current,result}=await equivalent(pack(),{mutate:(r,i)=>i===11?({...r,seal:'f'.repeat(64)}):r});
  assert.equal(result.ok,false);assert.equal(inserts(current).length,12);assert.equal(current.rows.size,0);assert.equal(current.state().rolledBack,true);
});
test('caller package remains detached across first await; no precomputation on invalid package',async()=>{
  const p=pack();const old=harness(oldSource,p),current=harness(newSource,p);
  const a=old.run(),b=current.run();p.rows[0].report.summary.income=999;p.rows[0].seal='f'.repeat(64);
  assert.deepEqual(await b,await a);assert.deepEqual([...current.rows],[...old.rows]);
  const invalid=pack();invalid.rows[11].seal='f'.repeat(64);const checked=await equivalent(invalid);assert.equal(checked.current.state().connected,0);
  assert.equal(checked.current.phases.filter(p=>p.replayBody).length,0);
  assert.deepEqual(validationCounts(checked.current),{before:0,inside:0});
});
test('identical validator/normalization contracts are imported and all non-publisher code stays frozen',()=>{
  // Only the exact package-normalization integration is undone for this byte oracle.
  // Its behavior is covered by test-rentabilidad-detail-package-normalization.ts
  // and test-rentabilidad-detail-normalization.ts; every other byte stays frozen.
  const restoreNativePackageValidation=(source:string)=>{
    const importLine="import { normalizeAndValidateDetailPackage } from './detail-package-normalization';\n";
    const declaration='export function validatePreparedDetailCacheYear(raw: unknown): PreparedDetailCacheYear {\n';
    const integration=declaration
      + '  return normalizeAndValidateDetailPackage(raw, { validateNormalizedRow: validateNormalizedDetailCacheRow,\n'
      + '    sourceHash, nativeValidate: validatePreparedDetailCacheYearNative });\n'
      + '}\n'
      + '/** Custom JSON semantics and malformed package shapes keep the original boundary. */\n'
      + 'function validatePreparedDetailCacheYearNative(raw: unknown): PreparedDetailCacheYear {\n';
    assert.equal(source.split(importLine).length-1,1,'DETAIL_PACKAGE_NORMALIZATION_IMPORT_OCCURRENCES');
    assert.equal(source.split(integration).length-1,1,'DETAIL_PACKAGE_NORMALIZATION_WRAPPER_OCCURRENCES');
    return source.replace(importLine,'').replace(integration,declaration);
  };
  assert.equal(typeof normalization.normalizeAndValidateDetailPackage,'function');
  assert.equal(detail.validateNormalizedDetailCacheRow,undefined,'Normalized row callback must remain private');
  assert.equal(detail.validatePreparedDetailCacheYearNative,undefined,'Native fallback must remain private');
  assert.match(normalizationSource,/normalizedRows\.map\(validation\.validateNormalizedRow\)/);
  const marker='export async function publishDetailCacheYear';
  const stripBatchSourcePins=(s:string)=>s
    .replace('async function sourcePins(tx:Tx,environment:DetailEnvironment,batchStage=false)', 'async function sourcePins(tx:Tx,environment:DetailEnvironment)')
    .replace(/  if\(batchStage\) \{[\s\S]*?\n  \}\n  for\(const table of STAGE_PINS\)/, '  for(const table of STAGE_PINS)');
  const stripPublicationHeads=(s:string)=>{const a=s.indexOf('async function publicationHeads'),b=s.indexOf('async function sourcePins',a);if(a>=0&&b>0)s=s.slice(0,a)+s.slice(b);return s.replace(/    const annualPeriods=Array.from\(\{length:12\},\(_,i\)=>`\$\{year\}-\$\{String\(i\+1\)\.padStart\(2,'0'\)\}`\),annualHeads=await publicationHeads\(tx,environment,annualPeriods\);\n    for\(let i=1;i<=12;i\+\+\) \{\n      const period=annualPeriods\[i-1\],h=annualHeads\.get\(period\);/, '    for(let i=1;i<=12;i++) {\n      const period=`${year}-${String(i).padStart(2,\'0\')}`,h=await head(tx,environment,period);');};
  assert.equal(stripPublicationHeads(stripBatchSourcePins(newSource.slice(0,newSource.indexOf(marker)))),oldSource.slice(0,oldSource.indexOf(marker)));
  const frozenDetail=execFileSync('git',['show',`${baseline}:lib/rentabilidad/detail-cache.ts`],{cwd:root,encoding:'utf8'});
  const frozenTypes=execFileSync('git',['show',`${baseline}:lib/rentabilidad/types.ts`],{cwd:root,encoding:'utf8'});
  assert.equal(restoreNativePackageValidation(read('detail-cache.ts')),frozenDetail);assert.equal(read('types.ts'),frozenTypes);
  assert.match(read('detail-cache.ts'),/Buffer\.byteLength\(JSON\.stringify\(r\),'utf8'\) >= DETAIL_CACHE_MAX_BYTES/);
  assert.match(newSource,/const validated=validateDetailCacheRow\(r\)/);
  assert.match(newSource,/const \{preparedAt:_at,seal:_seal,\.\.\.body\}=validated,\{report:_report,\.\.\.metadata\}=validated/);
  assert.match(newSource,/bodyHash:sourceHash\(body\),metadataHash:sourceHash\(metadata\),validated/);
  assert.match(newSource,/if\(stored\[0\]\?\.bodyMatches===true\)/);
  assert.match(newSource,/stored\[0\]\.hash===r\.reportHash&&sourceHash\(stored\[0\]\.metadata\)===prepared\.metadataHash/);
  assert.match(newSource,/if\(exact\)proven=prepared\.validated/);
  assert.match(newSource,/const old=proven\?\?validateDetailCacheRow\(stored\[0\]\?\.payload\)/);
  assert.match(newSource,/\(proven\?prepared!\.bodyHash:sourceHash\(oldBody\)\)/);
});
test('STAGING RETURNING and compact/fallback SELECT SQL stay literal-equal to d823061e; Production branch equals 4d',()=>{
  const stagingSql=(s:string)=>[...s.slice(s.indexOf('export async function publishDetailCacheYear')).matchAll(/stored=await tx\.\$queryRawUnsafe<any\[\]>\(`([\s\S]*?)`/g)].map(m=>m[1]);
  const currentSql=stagingSql(newSource),previousSql=stagingSql(transportSource);
  assert.equal(currentSql.length,4);assert.deepEqual(currentSql,previousSql);
  const production=(s:string)=>s.match(/await tx\.\$executeRawUnsafe\(`INSERT INTO \$\{TABLE\}[\s\S]*?r\.environment,r\.scope,r\.head\.revision,r\.period,r\.mode,r\.engine,r\.schema,r\.conversion\);/)?.[0];
  const oldProduction=production(oldSource),currentProduction=production(newSource);assert(oldProduction);assert(currentProduction);
  assert.equal(currentProduction,production(transportSource));
  // Compare SQL bytes and argument expressions, not the surrounding assignment
  // or indentation that moved when STAGING gained its own transport branch.
  const calls=(s:string)=>[...s.matchAll(/await tx\.\$(executeRawUnsafe|queryRawUnsafe)(?:<any\[\]>)?\(`([\s\S]*?)`,\s*([^\n]+)\);/g)]
    .map(m=>({method:m[1],sql:m[2],args:m[3]}));
  assert.equal(calls(currentProduction).length,2);assert.deepEqual(calls(currentProduction),calls(oldProduction));
});
test('Production unchanged: identical SQL, arguments, hash phase counts, results and errors',async()=>{
  for(const scenario of [{},{replay:true},{replay:true,mutate:(r:any)=>sign({...r,preparedAt:'2026-12-07T15:01:02+01:00'})},
    {replay:true,hashMismatch:true},{replay:true,hashMismatch:true,mutate:(r:any)=>({...r,seal:null})},{fence:true}]) {
    const {old,current}=await equivalent(pack('PRODUCTION'),scenario);assert.deepEqual(current.sql,old.sql);assert.deepEqual(current.phases,old.phases);
    assert.deepEqual(current.validations,old.validations);
    assert.equal(current.phases.filter(p=>p.replayBody&&!p.inTx).length,0);
    assert.equal(validationCounts(current).before,0);
    assert.deepEqual(current.state().options,{isolationLevel:'ReadCommitted',timeout:120_000,maxWait:15_000});
  }
});
test('frozen fence sequence and native budgets remain unchanged; no cache/new environment writes',()=>{
  const start='  const db=await database();\n  return db.$transaction(async tx=>{';
  const pub=(s:string)=>s.slice(s.indexOf('export async function publishDetailCacheYear'));
  const prefix=(s:string)=>pub(s).slice(pub(s).indexOf(start),pub(s).indexOf('    for(const',pub(s).indexOf('if (beforeInsert)')));
  const normalizeHeads=(s:string)=>s.replace("    const publicationHeadsMap=p.environment==='STAGING'?await publicationHeads(tx,p.environment,p.rows.map(r=>r.period)):null;\n    for(const r of p.rows) {\n      const h=publicationHeadsMap?publicationHeadsMap.get(r.period):await head(tx,p.environment,r.period);", '    for(const r of p.rows) {\n      const h=await head(tx,p.environment,r.period);');
  const publicationComments='    // A durable worker checkpoint and this bounded slice commit together. All\n    // twelve heads/pins above remain fenced; readers never serve a partial year.\n';
  assert(prefix(newSource).includes(publicationComments));
  assert.equal(normalizeHeads(prefix(newSource).replace(publicationComments,'').replace("sourcePins(tx,p.environment,p.environment==='STAGING')","sourcePins(tx,p.environment)")),prefix(oldSource));
  assert.match(newSource,/timeout:p.environment==='STAGING'\?60_000:120_000,maxWait:15_000/);
  assert.doesNotMatch(pub(newSource),/WeakMap|new Map|globalThis|process\.env\.[A-Z_]+\s*=/);
  console.log('DETAIL_PUBLICATION_TRANSPORT_ORACLE_PASS',JSON.stringify({baseline,syntheticOfflineOnly:true,sqlExecuted:false,dbAccess:false,nativeTimingMeasured:false}));
});
