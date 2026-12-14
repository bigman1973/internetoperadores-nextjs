import test from 'node:test';
import assert from 'node:assert/strict';
import { mergePr25PanelLines, readPr25PanelContext, validatePr25PanelContext } from '../lib/rentabilidad/pr25-panel-context';
import { sourceHash } from '../lib/rentabilidad/types';
const context=()=>({schema:'PR25_PANEL_CONTEXT_V1',year:'2026',authorizedAt:'2026-12-10T22:07:37+01:00',declaredBy:'Fixture owner',executor:'Fixture executor',sourceManifest:[],groups:[],lines:[],income:null});
test('empty optional context leaves native references intact',()=>{const lines:any[]=[];assert.equal(mergePr25PanelLines(lines,null,'CLOUD_101'),lines);assert.equal(mergePr25PanelLines(lines,validatePr25PanelContext(context()),'CLOUD_101'),lines);});
test('unrecognized fields rejected rather than transported to UI',()=>assert.throws(()=>validatePr25PanelContext({...context(),credential:'never'})));
test('group memberships cannot overlap',()=>assert.throws(()=>validatePr25PanelContext({...context(),groups:[{key:'a',name:'A',clientCodes:['1']},{key:'b',name:'B',clientCodes:['1']}]})));
test('exact staging identity and READ ONLY checked before schema lookup',async()=>{let calls=0;await assert.rejects(readPr25PanelContext(async()=>{calls++;return[{db:'other',usr:'other',ro:'on'}]},'2026'));assert.equal(calls,1);});
test('missing additive table is optional and causes no writer',async()=>{const calls:string[]=[];const r=await readPr25PanelContext(async sql=>{calls.push(sql);return sql.includes('current_database')?[{db:'io_staging_finanzas',usr:'io_staging_finanzas',ro:'on'}]:[{available:false}]},'2026');assert.equal(r,null);assert.equal(calls.length,2);assert(calls.every(s=>/^SELECT/.test(s)&&/LIMIT/.test(s)));});
test('payload must match persisted content hash',async()=>{await assert.rejects(readPr25PanelContext(async sql=>sql.includes('current_database')?[{db:'io_staging_finanzas',usr:'io_staging_finanzas',ro:'on'}]:sql.includes('to_regclass')?[{available:true}]:[{payload:context(),hash:'0'.repeat(64)}],'2026'));});
test('valid content returned without sessions or financial writes',async()=>{const value=context();const r=await readPr25PanelContext(async sql=>sql.includes('current_database')?[{db:'io_staging_finanzas',usr:'io_staging_finanzas',ro:'on'}]:sql.includes('to_regclass')?[{available:true}]:[{payload:value,hash:sourceHash(value)}],'2026');assert.deepEqual(r,value);});

test('RW context read requires exact verified live SUPER_ADMIN writer, never accepts an unspecified actor',async()=>{
  for(const actor of [undefined,{writerActorId:0},{writerActorId:7}]) {
    let calls=0; await assert.rejects(readPr25PanelContext(async sql=>{calls++;return sql.includes('current_database')?[{db:'io_staging_finanzas',usr:'io_staging_finanzas',ro:'off'}]:[];},'2026',actor));
    assert.equal(calls,actor?.writerActorId===7?2:1);
  }
});
test('verified RW writer may read only after actor identity, without new actor/session writes',async()=>{
  const calls:string[]=[]; const r=await readPr25PanelContext(async sql=>{calls.push(sql);return sql.includes('current_database')?[{db:'io_staging_finanzas',usr:'io_staging_finanzas',ro:'off'}]:sql.includes('usuarios_admin')?[{id:7}]:[{available:false}];},'2026',{writerActorId:7});
  assert.equal(r,null);assert.equal(calls.length,3);assert(calls.every(s=>/^SELECT/.test(s)&&/LIMIT/.test(s)));
});
test('pin mismatch aborts whole fixture, and existing Google number requires review',()=>{
  const line:any={key:'syn-native',provider:'CLOUD_101',sourceHash:'a'.repeat(64),sourceVersion:'syn-v1',amountCents:'100',invoice:{number:'SYN-1'}};
  const replacement:any={...line,key:'syn-test',testContext:{sourceLineKeys:['syn-native']}};
  const c:any={...context(),sourceManifest:[{key:'syn-native',sourceHash:line.sourceHash,sourceVersion:line.sourceVersion,amountCents:'100'}],lines:[replacement]};
  assert.deepEqual(mergePr25PanelLines([line],c,'CLOUD_101'),[replacement]);
  assert.throws(()=>mergePr25PanelLines([{...line,amountCents:'101'}],c,'CLOUD_101'));
  assert.throws(()=>mergePr25PanelLines([],c,'CLOUD_101'));
  assert.throws(()=>mergePr25PanelLines([{...line,provider:'GOOGLE_WORKSPACE'}],{...c,lines:[{...replacement,provider:'GOOGLE_WORKSPACE',testContext:{sourceLineKeys:[]}}]},'GOOGLE_WORKSPACE'));
});

test('coverage metadata survives signed context round-trip without changing root cost authorization',()=>{
  const c=context(), income={month:'2026-11',complete:true,sourceHash:'a'.repeat(64),matchingPolicy:'SAFE_ONLY_V2',invoices:[],contractCoverage:[{contractCode:'synthetic-1',complete:true,expectedReferenceKeys:['b'.repeat(64)],coveredReferenceKeys:['b'.repeat(64)]}]};
  const value={...c,income}; assert.deepEqual(validatePr25PanelContext(JSON.parse(JSON.stringify(value))),value);
  assert.deepEqual({...validatePr25PanelContext(value),income:null},c);
});
test('legacy income context without coverage remains unchanged',()=>{
  const c={...context(),income:{month:'2026-11',complete:true,sourceHash:'a'.repeat(64),invoices:[]}};
  assert.deepEqual(validatePr25PanelContext(c),c);
});
test('coverage context rejects prose, unknown fields, wrong container or unbounded reference arrays',()=>{
  const base={month:'2026-11',complete:true,sourceHash:'a'.repeat(64),invoices:[]};
  const valid={contractCode:'synthetic-1',complete:true,expectedReferenceKeys:['b'.repeat(64)],coveredReferenceKeys:['b'.repeat(64)]};
  for(const contractCoverage of [null,{},[{...valid,coveredReferenceKeys:['private prose']}],[{...valid,secret:'forbidden'}],[{...valid,complete:'true'}],[{...valid,expectedReferenceKeys:Array(5001).fill('b'.repeat(64))}]]){
    assert.throws(()=>validatePr25PanelContext({...context(),income:{...base,contractCoverage}}),/PR25_CONTEXT_COVERAGE_INVALID/);
  }
});
