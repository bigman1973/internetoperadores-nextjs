import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
const root=process.cwd();
const output=process.env.M16_QA_OUTPUT_DIR || path.join(root,'/tmp-m16-visual-qa');
const tools=createRequire(path.join(process.env.M16_QA_TOOLS_DIR || root,'package.json'));
const {chromium}=tools('playwright'),esbuild=tools('esbuild');
await fs.mkdir(output,{recursive:true});
const built=await esbuild.build({stdin:{contents:"import React from 'react';import {createRoot} from 'react-dom/client';import PanelAssistant from './components/admin/m16/PanelAssistant';createRoot(document.getElementById('root')).render(<main className='p-3 sm:p-6'><PanelAssistant /></main>);",resolveDir:root,loader:'tsx'},bundle:true,write:false,format:'iife',platform:'browser',jsx:'automatic',nodePaths:[path.join(root,'node_modules')],define:{'process.env.NODE_ENV':'"production"'}});
await fs.writeFile(path.join(output,'tailwind-input.css'),'@tailwind base;\n@tailwind components;\n@tailwind utilities;\n');
execFileSync('pnpm',['exec','tailwindcss','-i',path.join(output,'tailwind-input.css'),'-o',path.join(output,'ui.css'),'--content','components/admin/m16/PanelAssistant.tsx'],{cwd:root,stdio:'pipe'});
const css=await fs.readFile(path.join(output,'ui.css'),'utf8');
const html=`<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>M16 · QA sintética</title><style>${css}body{margin:0;background:#f8fafc;font-family:Arial,sans-serif}main{padding:12px}</style><div id="root"></div><script>${built.outputFiles[0].text}</script></html>`;
const result={respuesta:'Cliente sintético: 120,00 € pendientes de confirmación documental. [1]\nNo se asegura la ausencia de cobros sin importar. [1]',fuentes:[{n:1,titulo:'Facturas emitidas · evidencia sintética',url:'/admin/finanzas/facturas-emitidas',detalle:'Datos inventados SOLO para probar la interfaz; no son datos de staging ni de producción.'},{n:2,titulo:'Enlace externo debe rechazarse',url:'https://external.invalid/admin/fake',detalle:'La interfaz no debe generar un enlace externo.'}],generado:'2026-12-25T00:00:00.000Z',modo:'consultas',auditoriaId:'00000000-0000-4000-8000-000000000001'};
const browser=await chromium.launch({headless:true,args:['--no-sandbox']});
const findings=[];
try {
 for(const width of [1440,390]) {
  const context=await browser.newContext({viewport:{width,height:900}}),page=await context.newPage();
  let posts=0,history=0;
  const errors=[];page.on('pageerror',error=>errors.push(error.message));
  await page.route('https://m16.fixture.test/**',async route=>{
   const url=new URL(route.request().url());
   if(url.pathname==='/api/admin/preguntale-al-panel/auditoria'){history++;return route.fulfill({contentType:'application/json',body:JSON.stringify({preguntas:[{id:result.auditoriaId,fecha:result.generado,pregunta:'Pregunta sintética',respuesta:'Respuesta sintética',estado:'RESPUESTA'}]})});}
   if(url.pathname==='/api/admin/preguntale-al-panel'){posts++;if(route.request().method()!=='POST')throw Error('QA_EXPECTED_POST');const body=route.request().postDataJSON();if(typeof body.pregunta!=='string')throw Error('QA_BAD_PAYLOAD');await new Promise(r=>setTimeout(r,100));return route.fulfill({contentType:'application/json',body:JSON.stringify(result)});}
   return route.fulfill({contentType:'text/html',body:html});
  });
  await page.goto('https://m16.fixture.test/');
  await page.getByTestId('m16-assistant').waitFor();
  if(history!==0)throw Error('QA_AUDIT_FETCHED_WITHOUT_USER');
  await page.screenshot({path:path.join(output,`M16-${width}-inicial.png`),fullPage:true});
  await page.getByRole('button',{name:'¿qué me debe Draxton?',exact:true}).click();
  if(await page.getByLabel('Pregunta al panel',{exact:true}).inputValue()!=='¿qué me debe Draxton?')throw Error('QA_CHIP_INPUT');
  await page.getByRole('button',{name:'Preguntar',exact:true}).click();
  await page.getByRole('heading',{name:'Respuesta',exact:true}).waitFor();
  if(posts!==1)throw Error('QA_DUPLICATE_POST');
  if(await page.getByRole('link',{name:/Enlace externo/}).count())throw Error('QA_EXTERNAL_LINK');
  if(!await page.getByRole('link',{name:/Facturas emitidas/}).count())throw Error('QA_MISSING_CITATION');
  if(await page.getByLabel('Pregunta al panel',{exact:true}).inputValue()!=='¿qué me debe Draxton?')throw Error('QA_LOST_INPUT');
  await page.getByRole('button',{name:'Ver registro de preguntas',exact:true}).click();
  await page.getByText('Pregunta sintética',{exact:true}).waitFor();
  if(history!==1)throw Error('QA_AUDIT_FETCH_COUNT');
  const dimensions=await page.evaluate(()=>({width:innerWidth,scroll:document.documentElement.scrollWidth,buttons:[...document.querySelectorAll('button')].map(b=>b.getBoundingClientRect().height)}));
  if(dimensions.scroll>width)throw Error(`QA_HORIZONTAL_OVERFLOW_${width}_${dimensions.scroll}`);
  if(dimensions.buttons.some(h=>h<44))throw Error('QA_SMALL_TARGET');
  if(errors.length)throw Error(`QA_PAGE_ERROR_${errors.join(',')}`);
  await page.screenshot({path:path.join(output,`M16-${width}-respuesta-registro.png`),fullPage:true});
  findings.push({width,status:'PASS',posts,history,dimensions,errors,scope:'UI real React; respuestas sintéticas; no valida auth servidor ni datos staging'});
  await context.close();
 }
} finally {await browser.close();}
await fs.writeFile(path.join(output,'M16-visual-results.json'),JSON.stringify(findings,null,2)+'\n');
console.log(JSON.stringify(findings,null,2));
