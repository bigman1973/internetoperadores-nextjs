#!/usr/bin/env python3
"""Synthetic M1 /peticiones: real React, page, AdminMobileContent and CSS.

Only Next Link (plain anchor) and pathname (/peticiones) are stubbed. Fetch is
replaced in the browser with an in-memory two-request fixture; no APIs, sessions,
authentication, cookies, database, Git commands, MCP or remote navigation.
Run: python3 tests/m1-mobile-peticiones.py [--repo PATH] [--output-dir PATH]
All build artifacts are outside the repository. FAIL is never downgraded.
This is SYNTHETIC presentation/handler coverage, NOT authentication acceptance.
"""
from __future__ import annotations

import argparse
import datetime as dt
import functools
import hashlib
import http.server
import json
from pathlib import Path
import re
import subprocess
import tempfile
import threading
import traceback

from playwright.sync_api import sync_playwright

WIDTHS = [390, 640, 768, 820, 1024, 1440]
SOURCES = [
    'app/peticiones/page.tsx', 'lib/peticiones-filtros.ts',
    'components/admin/mobile/AdminMobileContent.tsx',
    'components/admin/mobile/admin-shell-mobile.css',
    'components/admin/mobile/admin-content-mobile.css',
    'app/globals.css', 'tailwind.config.ts', 'tsconfig.json',
    'package.json', 'package-lock.json',
]
PROTECTED = [
    'app/admin/layout.tsx', 'components/admin/AdminHeader.tsx',
    'components/admin/AdminSidebar.tsx',
    'tests/m1-mobile-content.py', 'tests/m1-mobile-drawer.py',
    'tests/area4LoginHome.synthetic.test.tsx',
    'tests/area4StageNavigation.synthetic.test.tsx',
]

BUILD = r'''
const fs = require('node:fs');
const path = require('node:path');
const {createRequire} = require('node:module');
const [repo,out] = process.argv.slice(2);
const req = createRequire(path.join(repo,'package.json'));
const esbuild = createRequire(req.resolve('tsx'))('esbuild');
(async () => {
  const compiledConfig = await esbuild.build({entryPoints:[path.join(repo,'tailwind.config.ts')],bundle:true,platform:'node',format:'cjs',write:false,nodePaths:[path.join(repo,'node_modules')]});
  fs.writeFileSync(path.join(out,'tailwind.cjs'),compiledConfig.outputFiles[0].text);
  const loaded=require(path.join(out,'tailwind.cjs')); const config=loaded.default || loaded;
  config.content=[path.join(repo,'app/peticiones/page.tsx'),path.join(repo,'components/admin/mobile/AdminMobileContent.tsx')];
  const css=await req('postcss')([req('tailwindcss')(config)]).process(fs.readFileSync(path.join(repo,'app/globals.css'),'utf8'),{from:path.join(repo,'app/globals.css')});
  fs.writeFileSync(path.join(out,'globals.css'),css.css);
  // CSS imports in the REAL page are bundled in their REAL order, after globals.
  await esbuild.build({entryPoints:[path.join(out,'fixture.tsx')],outfile:path.join(out,'bundle.js'),bundle:true,format:'iife',platform:'browser',jsx:'automatic',tsconfig:path.join(repo,'tsconfig.json'),nodePaths:[path.join(repo,'node_modules')],define:{'process.env.NODE_ENV':'"production"'},plugins:[{name:'only-two-next-stubs',setup(build){
    build.onResolve({filter:/^next\/navigation$/},()=>({path:path.join(out,'navigation.tsx')}));
    build.onResolve({filter:/^next\/link$/},()=>({path:path.join(out,'link.tsx')}));
  }}]});
  fs.writeFileSync(path.join(out,'index.html'),'<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="globals.css"><link rel="stylesheet" href="bundle.css"></head><body><div id="app"></div><script src="bundle.js"></script></body></html>');
  const font=path.join(repo,'public/fonts/RobotoLatin-VF.woff2');
  if(fs.existsSync(font)){fs.mkdirSync(path.join(out,'fonts'),{recursive:true});fs.copyFileSync(font,path.join(out,'fonts/RobotoLatin-VF.woff2'));}
  console.log('Real page + real React + real AdminMobileContent + compiled real Tailwind/CSS. Only next/link and next/navigation stubbed.');
})().catch(error=>{console.error(error);process.exit(1)});
'''

INIT = r'''
(() => {
 const impersonating = new URLSearchParams(location.search).get('fixture') === 'impersonating';
 const base = {seccion:'panel_admin',prioridad:'normal',captura:null,notasAdmin:null,usuarioEmail:'solicitante@example.invalid',usuarioNombre:'Solicitante sintético',resueltaPor:null,fechaResolucion:null,feedbackSatisfecho:null,fechaFeedback:null,fechaCierre:null,createdAt:'2026-12-24T10:00:00Z',updatedAt:'2026-12-24T10:00:00Z'};
 const fixtures = [
  {...base,id:1701,tipo:'mejora',estado:'pendiente',titulo:'Mejora sintética pendiente',descripcion:'Fixture local para probar los filtros y la edición sin servicios.',mensajes:[{id:1901,autorEmail:'equipo@example.invalid',autorNombre:'Equipo sintético',autorTipo:'admin',tipo:'comentario',mensaje:'Conversación local pendiente legible.',createdAt:base.createdAt}]},
  {...base,id:1702,tipo:'error',estado:'pendiente_validacion',titulo:'Incidencia sintética entregada',descripcion:'Fixture local para lectura y validación; ningún dato real.',mensajes:[{id:1902,autorEmail:'equipo@example.invalid',autorNombre:'Equipo sintético',autorTipo:'admin',tipo:'comentario',mensaje:'Entrega sintética lista para revisión.',createdAt:base.createdAt}]}
 ];
 const clone = x => JSON.parse(JSON.stringify(x));
 window.__localFetch={calls:[],mutations:[],fixtures:clone(fixtures),isImpersonating:impersonating};
 // NEVER call the original window.fetch, including for unexpected URLs.
 window.fetch=async (input,init={})=>{
  const url=typeof input==='string'?input:input.url;
  const method=(init.method || input?.method || 'GET').toUpperCase();
  const call={url,method,body:init.body ? JSON.parse(init.body):null};
  window.__localFetch.calls.push(call);
  if(!/^\/api\/peticiones(?:\?|$)/.test(url)) throw new Error('Unexpected local fetch: '+url);
  if(method==='GET') return new Response(JSON.stringify({peticiones:clone(fixtures),isImpersonating:impersonating,usuarioEmail:base.usuarioEmail}),{status:200,headers:{'Content-Type':'application/json'}});
  window.__localFetch.mutations.push(call);
  const item=fixtures.find(x=>x.id===call.body?.id) || fixtures[0];
  return new Response(JSON.stringify({success:true,peticion:clone(item)}),{status:200,headers:{'Content-Type':'application/json'}});
 };
})();
'''

METRICS = r'''() => {
 const visible=e=>!!e && !!e.getClientRects().length && getComputedStyle(e).visibility!=='hidden';
 const measure=e=>{const r=e.getBoundingClientRect(),s=getComputedStyle(e);return {tag:e.tagName,id:e.id,text:(e.innerText||e.getAttribute('aria-label')||'').slice(0,100),height:r.height,width:r.width,left:r.left,right:r.right,fontSize:parseFloat(s.fontSize),overflowX:s.overflowX,scrollWidth:e.scrollWidth,clientWidth:e.clientWidth,visible:visible(e)}};
 const group=document.querySelector('[data-io-mobile-filter-group]');
 const fields=[document.getElementById('peticiones-estado'),document.getElementById('peticiones-tipo')];
 const toggle=group?.querySelector('.io-mobile-filter-toggle');
 const controls=[...document.querySelectorAll('[data-admin-mobile] button,[data-admin-mobile] select,[data-admin-mobile] input:not([type=hidden]),[data-admin-mobile] textarea,[data-admin-mobile] a[href]')].filter(visible).map(measure);
 const hidden=[...document.querySelectorAll('[hidden],input[type=hidden]')].map(e=>({id:e.id,hidden:e.hasAttribute('hidden'),visible:visible(e),display:getComputedStyle(e).display}));
 return {viewport:innerWidth,docWidth:document.documentElement.scrollWidth,bodyWidth:document.body.scrollWidth,route:document.querySelector('[data-admin-mobile]')?.dataset.adminRoute,rootCount:document.querySelectorAll('[data-admin-mobile]').length,mainCount:document.querySelectorAll('main#io-requests-content').length,toggleCount:group?.querySelectorAll('.io-mobile-filter-toggle').length,toggle:toggle?{...measure(toggle),expanded:toggle.getAttribute('aria-expanded')}:null,fields:fields.map(e=>({...measure(e),value:e.value})),count:document.querySelector('[aria-live=polite]')?.textContent,articles:document.querySelectorAll('article').length,controls,hidden,leaks:controls.filter(e=>e.left < -2 || e.right > innerWidth+2 || (['hidden','clip'].includes(e.overflowX) && e.scrollWidth>e.clientWidth+3)),identity:window.__nodes ? window.__nodes.every(e=>e.isConnected && (e.id?document.getElementById(e.id)===e:document.querySelector(e.matches('[aria-live]')?'[aria-live=polite]':'[data-io-mobile-filter-group]')===e)):null};
}'''


def fingerprint(repo):
    return {name: {'sha256': hashlib.sha256((repo/name).read_bytes()).hexdigest(),
                   'mtime_ns': (repo/name).stat().st_mtime_ns}
            for name in SOURCES + PROTECTED if (repo/name).exists()}


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


class Runner:
    def __init__(self):
        self.checks = []
        self.current = {}

    def check(self, name, condition, details=None):
        row = {**self.current, 'check':name, 'status':'PASS' if condition else 'FAIL'}
        if details is not None:
            row['details'] = details
        self.checks.append(row)
        if not condition:
            print('FAIL', json.dumps(row, ensure_ascii=False)[:1800], flush=True)
        return bool(condition)

    def step(self, name, function):
        try:
            function()
        except Exception as exc:
            self.check(name, False, {'error':str(exc), 'trace':traceback.format_exc()})

    def metrics(self, page):
        return page.evaluate(METRICS)

    def bounds(self, page, label):
        m = self.metrics(page)
        self.check(label+': no document overflow', max(m['docWidth'],m['bodyWidth']) <= m['viewport']+2, {k:m[k] for k in ['viewport','docWidth','bodyWidth']})
        self.check(label+': controls not clipped or off-document', not m['leaks'], m['leaks'])
        self.check(label+': original hidden nodes never revealed',len(m['hidden']) >= 2 and all(not h['visible'] for h in m['hidden']),m['hidden'])
        return m

    def touch(self, page, width, label):
        if width >= 1024:
            return
        controls = self.metrics(page)['controls']
        bad = [c for c in controls if c['height'] < 43.5 or c['width'] < 43.5]
        self.check(label+': every visible mobile control has 44px target',not bad,bad)
        selects = [c for c in controls if c['tag']=='SELECT']
        self.check(label+': mobile selects use at least 16px',bool(selects) and all(c['fontSize']>=16 for c in selects),selects)

    def filters(self, page, width):
        state = page.locator('#peticiones-estado')
        kind = page.locator('#peticiones-tipo')
        toggle = page.locator('[data-io-mobile-filter-group] .io-mobile-filter-toggle')
        m = self.metrics(page)
        mobile = width < 1024
        self.check('exactly one real filter portal',m['toggleCount']==1,m)
        self.check('initial toggle collapsed and correctly visible',m['toggle'] is not None and m['toggle']['expanded']=='false' and m['toggle']['visible']==mobile,m['toggle'])
        self.check('filters initially hidden only below lg',all(f['visible']==(not mobile) for f in m['fields']),m['fields'])
        self.check('initial real result count is two fixtures',m['count']=='2 de 2 peticiones' and m['articles']==2,m['count'])
        page.evaluate("window.__nodes=[document.getElementById('peticiones-estado'),document.getElementById('peticiones-tipo'),document.querySelector('[data-io-mobile-filter-group]'),document.querySelector('[aria-live=polite]')]")
        if mobile:
            # From the preceding existing action, concealed controls cannot enter tab order.
            preceding=page.get_by_role('button',name='Nueva petición',exact=True)
            if not preceding.count():
                preceding=page.locator('a[href="/empleado"]')
            preceding.focus()
            page.keyboard.press('Tab')
            self.check('closed filters skipped in native tab order',toggle.evaluate('e=>document.activeElement===e'),page.evaluate('document.activeElement?.outerHTML'))
            page.keyboard.press('Space')
            page.wait_for_timeout(50)
            self.check('keyboard Space opens toggle and preserves focus',toggle.get_attribute('aria-expanded')=='true' and toggle.evaluate('e=>document.activeElement===e'))
            focus=toggle.evaluate('e=>({visible:e.matches(":focus-visible"),outline:getComputedStyle(e).outlineStyle,shadow:getComputedStyle(e).boxShadow})')
            self.check('keyboard focus has a visible indicator',focus['visible'] and (focus['outline'] not in ['none','hidden'] or focus['shadow']!='none'),focus)
        self.check('opened/native desktop selects visible',state.is_visible() and kind.is_visible())
        state.select_option('pendiente')
        self.check('Estado onChange filters real list',page.locator('[aria-live=polite]').inner_text()=='1 de 2 peticiones' and page.locator('article').count()==1 and page.get_by_role('heading',name='Mejora sintética pendiente').count()==1)
        kind.select_option('error')
        self.check('Tipo onChange combines filters and reports zero',page.locator('[aria-live=polite]').inner_text()=='0 de 2 peticiones' and page.locator('article').count()==0 and page.get_by_text('No hay peticiones con estos filtros.',exact=True).is_visible())
        state.select_option('pendiente_validacion')
        self.check('combined selectors restore the matching real fixture',page.locator('[aria-live=polite]').inner_text()=='1 de 2 peticiones' and page.get_by_role('heading',name='Incidencia sintética entregada').count()==1)
        clear=page.get_by_role('button',name='Limpiar filtros',exact=True)
        state.focus();page.keyboard.press('Tab')
        self.check('native tab order Estado then Tipo',kind.evaluate('e=>document.activeElement===e'))
        page.keyboard.press('Tab')
        self.check('native tab order Tipo then enabled clear',clear.evaluate('e=>document.activeElement===e'))
        self.touch(page,width,'filters open')
        if mobile:
            toggle.click();page.wait_for_timeout(50)
            m=self.metrics(page)
            self.check('fold preserves DOM identity, values, count and hides selects',m['identity'] and all(not f['visible'] for f in m['fields']) and [f['value'] for f in m['fields']]==['pendiente_validacion','error'] and m['count']=='1 de 2 peticiones',m)
        # Preserve reference identity and both selection values across lg in both directions.
        target=1024 if mobile else 390
        page.set_viewport_size({'width':target,'height':1000});page.wait_for_timeout(70)
        m=self.metrics(page)
        self.check('resize preserves DOM/value/count and correct desktop visibility',m['identity'] and [f['value'] for f in m['fields']]==['pendiente_validacion','error'] and m['count']=='1 de 2 peticiones' and all(f['visible']==(target>=1024) for f in m['fields']) and m['toggle']['visible']==(target<1024),m)
        page.set_viewport_size({'width':width,'height':1000});page.wait_for_timeout(70)
        if mobile:
            toggle.click();page.wait_for_timeout(50)
        m=self.metrics(page)
        self.check('reopen preserves actual nodes, selected values and result count',m['identity'] and all(f['visible'] for f in m['fields']) and [f['value'] for f in m['fields']]==['pendiente_validacion','error'] and m['count']=='1 de 2 peticiones',m)
        self.bounds(page,'after fold/reopen/resize')
        clear.click()
        m=self.metrics(page)
        self.check('real clear handler resets both values and two-item result count',m['identity'] and [f['value'] for f in m['fields']]==['',''] and m['count']=='2 de 2 peticiones' and m['articles']==2,m)
        self.check('presentation/filter actions never mutate local data',page.evaluate('window.__localFetch.mutations.length')==0)

    def ordinary(self, page, width):
        button=page.get_by_role('button',name='Nueva petición',exact=True)
        self.check('ordinary Nueva petición present and visible',button.count()==1 and button.is_visible())
        self.check('ordinary edit/delete/comment handlers exposed for applicable fixtures',page.get_by_role('button',name='Editar',exact=True).count()==1 and page.get_by_role('button',name='Eliminar',exact=True).count()==1 and page.get_by_role('button',name='Enviar comentario',exact=True).count()==1)
        button.click()
        overlay=page.locator('div.fixed.inset-0').filter(has=page.get_by_role('heading',name='Nueva petición',exact=True))
        self.check('real new-petition UI opens without filter portal',overlay.count()==1 and overlay.locator('.io-mobile-filter-toggle').count()==0 and page.locator('[data-io-mobile-filter-group] .io-mobile-filter-toggle').count()==1)
        title=overlay.get_by_placeholder('Describe brevemente el problema o mejora')
        description=overlay.get_by_placeholder('Explica con detalle lo que ocurre o lo que necesitas...')
        title.fill('Petición sintética WebKit')
        description.fill('Sólo fixture local; sin autenticación ni servicios externos.')
        overlay.get_by_role('button',name='Error / Incidencia',exact=True).click()
        overlay.get_by_role('button',name='Web pública',exact=True).click()
        page.evaluate("window.__formNodes=[document.querySelector('.fixed input[type=text]'),document.querySelector('.fixed textarea')]")
        page.set_viewport_size({'width':820 if width==390 else 390,'height':1000});page.wait_for_timeout(40)
        page.set_viewport_size({'width':width,'height':1000});page.wait_for_timeout(40)
        self.check('modal controls and form values survive resize',page.evaluate("window.__formNodes.every(e=>e.isConnected) && window.__formNodes[0]===document.querySelector('.fixed input[type=text]') && window.__formNodes[1]===document.querySelector('.fixed textarea')") and title.input_value()=='Petición sintética WebKit' and description.input_value().startswith('Sólo fixture local'))
        self.touch(page,width,'new petition modal')
        self.bounds(page,'new petition modal')
        overlay.get_by_role('button',name='Enviar petición',exact=True).click()
        page.wait_for_function('window.__localFetch.mutations.length > 0')
        page.wait_for_timeout(90)
        calls=page.evaluate('window.__localFetch')
        mutations=calls['mutations']
        self.check('one submit action produces exactly one local POST',len(mutations)==1 and mutations[0]['method']=='POST' and mutations[0]['url']=='/api/peticiones',mutations)
        body=mutations[0]['body'] if mutations else {}
        self.check('real type/section/text handlers reach submitted payload',body.get('tipo')=='error' and body.get('seccion')=='web_publica' and body.get('titulo')=='Petición sintética WebKit' and body.get('descripcion')=='Sólo fixture local; sin autenticación ni servicios externos.',body)
        self.check('successful local submit closes form and reloads two fixtures',overlay.count()==0 and page.locator('[aria-live=polite]').inner_text()=='2 de 2 peticiones' and len([c for c in calls['calls'] if c['method']=='GET'])==2,calls['calls'])

    def impersonating(self, page):
        self.check('impersonating fixture really selected by local GET',page.evaluate('window.__localFetch.isImpersonating') and page.get_by_role('heading',name='Peticiones de Solicitante sintético',exact=True).is_visible())
        for name in ['Nueva petición','Editar','Eliminar','Enviar comentario','Sí, cumple mis requisitos','Necesita ajustes']:
            self.check('read-only DOM contains no '+name,page.get_by_role('button',name=name,exact=True).count()==0)
        self.check('read-only text and delivered conversation remain readable',page.get_by_text('Entrega sintética lista para revisión.',exact=True).is_visible() and page.get_by_text('Modo lectura: el comentario debe enviarlo el solicitante desde su propia sesión.',exact=True).is_visible())
        article=page.locator('article').filter(has=page.get_by_role('heading',name='Mejora sintética pendiente'))
        article.get_by_role('button',name='Abrir conversación (1)',exact=True).click()
        self.check('read-only conversation expansion works without composer',article.get_by_text('Conversación local pendiente legible.',exact=True).is_visible() and page.locator('textarea').count()==0)
        self.check('read-only interactions issue no POST/PUT/PATCH/DELETE',page.evaluate('window.__localFetch.mutations.length')==0,page.evaluate('window.__localFetch.calls'))


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--repo',default='/home/ubuntu/internetoperadores-nextjs')
    parser.add_argument('--output-dir',default='/home/ubuntu/m1-work')
    args=parser.parse_args()
    repo=Path(args.repo).resolve();out=Path(args.output_dir).resolve();out.mkdir(parents=True,exist_ok=True)
    runner=Runner();before=fingerprint(repo);server=None;drift=[]
    result={'suite':'M1 peticiones REAL page synthetic WebKit','label':'SINTÉTICO — NO aceptación auth','started_at':dt.datetime.now(dt.timezone.utc).isoformat(),'widths':WIDTHS,'source_before':before,'notes':['Only next/link and next/navigation pathname are stubbed.','Real production React, real page, real filtering helper, real mobile component, real Tailwind and imported CSS.','Every fetch is local in-memory; GET returns exactly two synthetic fixtures. Mutations counted locally only.','No auth/session/cookie/database/API acceptance. No remote navigation. No Git commands or MCP in this script.','Only new test is written in repo; builds and results are outside repo. Source drift is a FAIL.']}
    try:
        source=(repo/'app/peticiones/page.tsx').read_text()
        for handler in ['handleSubmit','handleFeedback','handleComentario']:
            runner.check(handler+' has real read-only early return',bool(re.search(r'async function '+handler+r'\([^)]*\)\s*\{\s*if \(isImpersonating(?: \|\| !feedbackForm)?\) return',source)))
        runner.check('edit/delete rendering has real impersonation guard',"!isImpersonating && peticion.estado === 'pendiente'" in source)
        with tempfile.TemporaryDirectory(prefix='m1-peticiones-') as temp:
            builddir=Path(temp)
            (builddir/'fixture.tsx').write_text("import React from 'react'; import {createRoot} from 'react-dom/client'; import PeticionesPage from "+json.dumps(str(repo/'app/peticiones/page.tsx'))+"; createRoot(document.getElementById('app')).render(<PeticionesPage />);\n")
            (builddir/'navigation.tsx').write_text("export function usePathname(){ return '/peticiones'; }\n")
            (builddir/'link.tsx').write_text("import React from 'react'; export default function Link({href,children,...props}){return <a href={href} {...props}>{children}</a>}\n")
            (builddir/'build.cjs').write_text(BUILD)
            build=subprocess.run(['node',str(builddir/'build.cjs'),str(repo),temp],cwd=repo,text=True,capture_output=True,timeout=90)
            result['build']={'returncode':build.returncode,'stdout':build.stdout,'stderr':build.stderr}
            if build.returncode:
                raise RuntimeError('Real fixture build failed: '+build.stderr)
            built=fingerprint(repo);result['source_after_build']=built
            drift += [name for name in before if before[name]!=built[name]]
            server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(QuietHandler,directory=temp))
            threading.Thread(target=server.serve_forever,daemon=True).start()
            origin=f'http://127.0.0.1:{server.server_address[1]}/'
            with sync_playwright() as p:
                browser=p.webkit.launch(headless=True)
                result['browser']={'engine':'webkit','version':browser.version}
                runner.check('required WebKit version is 27.2',browser.version=='27.2',browser.version)
                for width in WIDTHS:
                    for fixture in ['ordinary','impersonating']:
                        runner.current={'width':width,'fixture':fixture}
                        print(f'RUN WebKit {browser.version} {width}px {fixture}',flush=True)
                        ctx=browser.new_context(viewport={'width':width,'height':1000},locale='es-ES',color_scheme='light',reduced_motion='reduce',service_workers='block')
                        ctx.add_init_script(INIT)
                        blocked=[];errors=[];navigations=[]
                        def intercept(route):
                            url=route.request.url
                            allowed={origin+'index.html?fixture='+fixture,origin+'globals.css',origin+'bundle.css',origin+'bundle.js',origin+'fonts/RobotoLatin-VF.woff2'}
                            if url in allowed:
                                route.continue_()
                            else:
                                blocked.append(url);route.abort()
                        ctx.route('**/*',intercept)
                        page=ctx.new_page();page.set_default_timeout(1600)
                        page.on('pageerror',lambda error:errors.append(str(error)))
                        page.on('framenavigated',lambda frame:navigations.append(frame.url) if frame==page.main_frame else None)
                        try:
                            page.goto(origin+'index.html?fixture='+fixture,wait_until='networkidle')
                            page.wait_for_function("document.querySelector('[aria-live=polite]')?.textContent==='2 de 2 peticiones' && document.querySelector('.io-mobile-filter-toggle')")
                            page.wait_for_timeout(70)
                            # Hidden sentinels test the real filter CSS, not a mocked component.
                            page.evaluate("""() => {const group=document.querySelector('[data-io-mobile-filter-group]');const hidden=document.createElement('div');hidden.id='fixture-original-hidden';hidden.hidden=true;hidden.innerHTML='<button type="button">No revelar fixture</button>';group.appendChild(hidden);const input=document.createElement('input');input.id='fixture-hidden-input';input.type='hidden';group.appendChild(input)}""")
                            m=runner.bounds(page,'initial')
                            runner.check('real root route marker and main landmark',m['route']=='/peticiones' and m['rootCount']==1 and m['mainCount']==1,m)
                            skip=page.locator('a.io-admin-skip-link')
                            runner.check('real skiplink points at focusable real main',skip.count()==1 and skip.get_attribute('href')=='#io-requests-content' and page.locator('main').get_attribute('tabindex')=='-1')
                            page.keyboard.press('Tab')
                            runner.check('first keyboard Tab reaches skiplink',skip.evaluate('e=>document.activeElement===e'))
                            page.keyboard.press('Enter')
                            runner.check('activating skiplink focuses main',page.locator('main').evaluate('e=>document.activeElement===e'))
                            runner.step('filter interaction completes',lambda:runner.filters(page,width))
                            if fixture=='ordinary':
                                runner.step('real new-petition flow completes',lambda:runner.ordinary(page,width))
                            else:
                                runner.step('read-only fixture completes',lambda:runner.impersonating(page))
                            runner.bounds(page,'final')
                            runner.check('no browser runtime errors',not errors,errors)
                            runner.check('no network/API/staging navigation escaped allowlist',not blocked,blocked)
                            runner.check('navigation remains localhost fixture/hash only',all(url.split('#')[0]==origin+'index.html?fixture='+fixture for url in navigations),navigations)
                            calls=page.evaluate('window.__localFetch')
                            result.setdefault('fixtures',[]).append({**runner.current,'final_metrics':runner.metrics(page),'local_fetch':calls,'blocked_requests':blocked,'page_errors':errors})
                        except Exception as exc:
                            runner.check('fixture execution',False,{'error':str(exc),'trace':traceback.format_exc()})
                        finally:
                            current=fingerprint(repo)
                            changed=[name for name in built if built[name]!=current[name]]
                            drift+=changed
                            if changed:
                                print('SOURCE DRIFT: '+', '.join(changed),flush=True)
                            ctx.close()
                browser.close()
    except Exception as exc:
        result['harness_error']={'error':str(exc),'trace':traceback.format_exc()}
        print(traceback.format_exc(),flush=True)
    finally:
        if server:
            server.shutdown();server.server_close()
        after=fingerprint(repo)
        drift += [name for name in before if before[name]!=after[name]]
        result['source_after']=after
        result['sources_changed_midrun']=sorted(set(drift))
        result['checks']=runner.checks
        failed=[r for r in runner.checks if r['status']=='FAIL']
        result['summary']={'passed':len(runner.checks)-len(failed),'failed':len(failed),'total':len(runner.checks),'source_drift':bool(drift),'harness_error':bool(result.get('harness_error'))}
        result['status']='FAIL' if failed or drift or result.get('harness_error') else 'PASS'
        result['finished_at']=dt.datetime.now(dt.timezone.utc).isoformat()
        target=out/'peticiones-webkit-results.json'
        target.write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n')
        print(json.dumps({'status':result['status'],'summary':result['summary'],'source_drift':result['sources_changed_midrun'],'output':str(target)},ensure_ascii=False),flush=True)
    return 0 if result['status']=='PASS' else 1


if __name__=='__main__':
    raise SystemExit(main())
