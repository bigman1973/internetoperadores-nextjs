import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as React from 'react';
import * as jsx from 'react/jsx-runtime';
import {renderToStaticMarkup} from 'react-dom/server';
import {VICTOR_INSTALLATION_PROPOSAL} from '../lib/rentabilidad/instalaciones-estimacion';
const code=ts.transpileModule(readFileSync('app/admin/rentabilidad/ReglasInstalaciones.tsx','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
function loader(react:any,fetch:any){const m={exports:{} as any};vm.runInNewContext(code,{module:m,exports:m.exports,require:(n:string)=>{if(n==='react')return react;if(n==='react/jsx-runtime')return jsx;throw Error('Unexpected client runtime import '+n);},fetch,URLSearchParams,Date});return m.exports.default;}
const data={month:'2026-11',headVersion:0,currentConfig:{effectiveFrom:'2026-11',installationMargins:{INSTALACIONES_DRAXTON:null,INSTALACIONES_RESTO:null},provenance:'Sin versión guardada · pendiente'},history:[],authorizedProposal:VICTOR_INSTALLATION_PROPOSAL};
const response=(body:any,status=200)=>({ok:status>=200&&status<300,status,json:async()=>body});
function nodes(v:any):any[]{if(Array.isArray(v))return v.flatMap(nodes);return React.isValidElement(v)?[v,...nodes((v.props as any).children)]:[];}
function text(v:any):string{return Array.isArray(v)?v.map(text).join(' '):React.isValidElement(v)?text((v.props as any).children):typeof v==='string'||typeof v==='number'?String(v):'';}
const tick=async()=>{for(let i=0;i<8;i++)await new Promise<void>(r=>setImmediate(r));};
function harness(request:(url:string,init:any)=>any){const state:any[]=[],effects:any[]=[],refs:any[]=[];let si=0,ei=0,ri=0;
 const hooks={useState(initial:any){const i=si++;if(!(i in state))state[i]=typeof initial==='function'?initial():initial;return [state[i],(v:any)=>{state[i]=typeof v==='function'?v(state[i]):v;}];},useRef(initial:any){const i=ri++;return refs[i]??(refs[i]={current:initial});},useEffect(effect:any,deps:any[]){const i=ei++,prior=effects[i];if(!prior||deps.some((v,j)=>v!==prior.deps[j])){prior?.cleanup?.();effects[i]={deps,run:effect};}}};
 const Client=loader(hooks,request);let month='2026-11';
 return {render(){si=ei=ri=0;const v=Client({month});for(const e of effects)if(e.run){const fn=e.run;e.run=null;e.cleanup=fn();}return v;},month(m:string){month=m;},state};
}
function button(tree:any,content:string){const n=nodes(tree).find(n=>n.type==='button'&&text(n.props.children)===content);assert.ok(n,content);return n;}
function input(tree:any,label:string){const n=nodes(tree).find(n=>n.props['aria-label']===label);assert.ok(n,label);return n;}
test('actual editor SSR has no automatic save and explicit pending/owner semantics',()=>{
 const Client=loader(React,()=>{throw Error('HTTP forbidden SSR');});const html=renderToStaticMarkup(<Client month="2026-11"/>);
 for(const value of ['margen estimado','Owner Víctor','pendiente','Simular y Guardar','historial','no una escritura'])assert.ok(html.includes(value),value);
});
test('hook-rendered editor loads nulls, authorized proposal stays draft, simulate token invalidated by edit, exact native save',async()=>{
 const calls:any[]=[];let stored=false;
 const h=harness(async(url,init={})=>{if(!init.method){calls.push({method:'GET'});return response(stored?{...data,headVersion:1,history:[{...VICTOR_INSTALLATION_PROPOSAL,version:1,actorId:7,createdAt:'2026-12-05T17:00:00Z'}]}:data);}const b=JSON.parse(init.body);calls.push(b);if(b.action==='SIMULAR')return response({simulationToken:'a'.repeat(64),simulation:{installation:{income:100,cost:92,margin:8,excludedMarginIncome:0,costLabel:'ESTIMADO (margen 8 %)'},consolidated:{margin:8,afterPersonal:7}}});stored=true;return response({saved:true,version:1});});
 h.render();await tick();let tree=h.render();assert.equal(input(tree,'Margen INSTALACIONES_DRAXTON').props.value,'');assert.equal(button(tree,'Guardar versión de instalaciones simulada').props.disabled,true);
 button(tree,'Cargar propuesta autorizada 8 % · enero 2026 (sin guardar)').props.onClick();tree=h.render();assert.equal(input(tree,'Vigencia instalaciones').props.value,'2026-01');assert.equal(input(tree,'Margen INSTALACIONES_RESTO').props.value,8);assert.equal(calls.filter(c=>c.action).length,0);
 button(tree,'Simular instalaciones').props.onClick();await tick();tree=h.render();assert.equal(button(tree,'Guardar versión de instalaciones simulada').props.disabled,false);assert.equal(calls.at(-1).headVersion,0);assert.equal(calls.at(-1).config.effectiveFrom,'2026-01');
 input(tree,'Margen INSTALACIONES_RESTO').props.onChange({target:{value:'9'}});tree=h.render();assert.equal(button(tree,'Guardar versión de instalaciones simulada').props.disabled,true);
 input(tree,'Margen INSTALACIONES_RESTO').props.onChange({target:{value:'8'}});tree=h.render();button(tree,'Simular instalaciones').props.onClick();await tick();tree=h.render();button(tree,'Guardar versión de instalaciones simulada').props.onClick();await tick();tree=h.render();
 const save=calls.find(c=>c.action==='GUARDAR');assert.equal(save.simulationToken,'a'.repeat(64));assert.equal(save.confirmation,'GUARDAR_ESTIMACION_INSTALACIONES');assert.ok(!JSON.stringify(save).includes('actorId'));assert.match(text(tree),/Versión 1 guardada/);assert.match(text(tree),/usuario\s+7/);
});
test('403 clears private draft/token; month change invalidates asynchronous response',async()=>{
  let resolve:any;const h=harness(async(_url,init={})=>{if(init.method)return response({},403);return response(data);});h.render();await tick();let tree=h.render();button(tree,'Simular instalaciones').props.onClick();await tick();tree=h.render();assert.ok(!nodes(tree).some(n=>n.props['aria-label']==='Margen INSTALACIONES_RESTO'));assert.match(text(tree),/Operación no confirmada/);
 const late=harness(()=>new Promise(r=>{resolve=r;}));late.render();late.month('2026-12');late.render();resolve(response({...data,month:'2026-12'}));await tick();const t=late.render();assert.ok(text(t).includes('margen estimado'));
});
