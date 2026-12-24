#!/usr/bin/env python3
"""M1 content: real AdminMobileContent + React + compiled Tailwind + real CSS.

Run: python3 tests/m1-mobile-content.py [--repo PATH] [--output-dir PATH]
No Next server, sessions, roles, authentication, APIs, database, dependency changes,
Git operations, browser MCP, or modifications to application/A4 sources. Only
next/navigation.usePathname is stubbed. Fixture data and save handlers are local.
Generated builds are temporary. A nonzero result represents a genuine assertion
failure, harness error, or source drift; assertions never downgrade to warnings.
"""
from __future__ import annotations

import argparse
import datetime as dt
import functools
import hashlib
import http.server
import json
from pathlib import Path
import subprocess
import tempfile
import threading
import time
import traceback
from urllib.parse import urlencode

from playwright.sync_api import sync_playwright
from playwright.sync_api import TimeoutError as PlaywrightTimeoutError

WIDTHS = [390, 640, 768, 820, 1024, 1440]
SOURCES = [
    'components/admin/mobile/AdminMobileContent.tsx',
    'components/admin/mobile/admin-content-mobile.css',
    'components/admin/mobile/admin-shell-mobile.css',
    'components/io-ui/io-ui.css',
    'app/admin/facturacion/facturacion.css',
    'app/globals.css',
    'tailwind.config.ts',
]
ROUTES = {
    'billing': '/admin/facturacion',
    'crm': '/admin/crm/contactos',
    'actuations': '/admin/clientes/ggcc/draxton/actuaciones-facturables',
    'operational': '/admin/clientes/ggcc/draxton/actualizaciones',
    'fallback': '/admin/rentabilidad',
}

NAVIGATION = r'''
import {useSyncExternalStore} from 'react';
const subscribe = (listener) => {
  window.addEventListener('fixture-path', listener);
  return () => window.removeEventListener('fixture-path', listener);
};
export function usePathname() {
  return useSyncExternalStore(subscribe, () => window.__fixturePath, () => '/admin/facturacion');
}
'''

FIXTURE = r'''
import React, {useState, useEffect} from 'react';
import {createRoot} from 'react-dom/client';
import AdminMobileContent from '__COMPONENT__';
import {usePathname} from 'next/navigation';
const params = new URLSearchParams(location.search);
const initialKind = params.get('kind') || 'billing';
const routes = {
  billing:'/admin/facturacion', crm:'/admin/crm/contactos',
  actuations:'/admin/clientes/ggcc/draxton/actuaciones-facturables',
  operational:'/admin/clientes/ggcc/draxton/actualizaciones', fallback:'/admin/rentabilidad',
};
window.__fixturePath = routes[initialKind];
const fakeName = 'Cliente ficticio de telecomunicaciones y servicios de Valencia';
// SINTÉTICO/NOauth dynamic host fixtures also exercise compiled utilities:
// min-h-10 line-clamp-2
function App() {
  const path = usePathname();
  const [kind, setKind] = useState(initialKind);
  const [revision, setRevision] = useState(0);
  const [dynamic, setDynamic] = useState(false);
  const [fields, setFields] = useState({query:'', month:'', status:'', name:'Persona de prueba', detail:'Detalle local', dynamic:'', calendar:'lunes'});
  const [events, setEvents] = useState({});
  const [saves, setSaves] = useState(0);
  const change = (key, value) => {
    setFields(old => ({...old, [key]:value}));
    setEvents(old => ({...old, [key]:(old[key] || 0)+1}));
  };
  useEffect(() => {
    window.fixture = {
      getState: () => ({fields, events, saves, dynamic, revision, kind, path}),
      rerender: () => setRevision(old => old + 1),
      dynamic: (value) => setDynamic(value),
      navigate: (next, nextKind) => {
        if (nextKind) setKind(nextKind);
        window.__fixturePath = next;
        window.dispatchEvent(new Event('fixture-path'));
      },
    };
    window.__fixtureReady = true;
  }, [fields, events, saves, dynamic, revision, kind, path]);
  const search = <input id="main-search" type="search" className="search w-full rounded border px-3 py-2" aria-label={kind === 'billing' ? 'Buscar facturas' : 'Buscar actuaciones'} value={fields.query} onChange={e => change('query', e.target.value)} />;
  const month = <select id="main-month" className="f rounded border px-3 py-2" aria-label="Mes" value={fields.month} onChange={e => change('month', e.target.value)}><option value="">Todos los meses</option><option value="12">Diciembre</option><option value="11">Noviembre</option></select>;
  const status = <select id="main-status" className="f rounded border px-3 py-2" aria-label="Estado" value={fields.status} onChange={e => change('status', e.target.value)}><option value="">Todos los estados</option><option value="PENDIENTE">Pendiente</option><option value="PAGADA">Pagada</option></select>;
  const dataTable = <table id="data-table" className={kind === 'fallback' ? 'w-full min-w-[960px] text-sm' : ''}>
    <caption className="sr-only">Facturas de prueba, no reales</caption>
    <thead><tr>{['Nº factura', 'Cliente', 'Fecha', 'Importe', 'Cobrado', 'Pendiente', 'Estado'].map(x => <th key={x} className="p-3 text-left">{x}</th>)}</tr></thead>
    <tbody>{[1,2,3].map(i => <tr key={i} className="rowclick" tabIndex={0} onClick={() => setRevision(old => old+1)} onKeyDown={e => {if (e.key === 'Enter') setRevision(old => old+1)}}><td className="num p-3">FAC-2026-00{i}</td><td className="cname p-3">{fakeName} {i}</td><td className="num p-3">24/12/2026</td><td className="n p-3">1.493,82 €</td><td className="n p-3">259,26 €</td><td className="n p-3">1.234,56 €</td><td className="p-3"><span className="st">Pendiente</span></td></tr>)}
    <tr id="hidden-row" hidden><td colSpan={7}><button type="button">Dato oculto no revelar</button></td></tr></tbody>
  </table>;
  const form = <form id="edit-form" className="grid gap-4 sm:grid-cols-2" onSubmit={e => {e.preventDefault(); setSaves(old => old+1)}}>
    <label className="block">Nombre<input id="form-name" className="block w-full rounded border px-3 py-2" value={fields.name} onChange={e => change('name', e.target.value)} /></label>
    <label className="block">Detalle<input id="form-detail" className="block w-full rounded border px-3 py-2" value={fields.detail} onChange={e => change('detail', e.target.value)} /></label>
    <label id="form-span" className="block sm:col-span-2">Observaciones<textarea className="block w-full rounded border px-3 py-2" defaultValue="Fixture sintética local, sin API" /></label>
    <div className="sm:col-span-2"><button id="save-button" type="submit" className="rounded border px-3 py-2">Guardar localmente</button></div>
  </form>;
  const calendar = <section aria-label="Calendario de prueba"><div id="calendar" className="grid grid-cols-7 gap-1">{['L','M','X','J','V','S','D'].map((day,i) => <button key={i} type="button" role="gridcell" className="border p-1">{day}</button>)}</div><label>Día de calendario<select id="calendar-select" className="block rounded border px-3 py-2" value={fields.calendar} onChange={e => change('calendar', e.target.value)}><option value="lunes">Lunes</option><option value="martes">Martes</option></select></label></section>;
  let content;
  if (kind === 'billing') content = <div className="io-ui"><div className="fac"><div className="wrap"><section className="view" id="v-facturas"><div className="panel"><div id="primary-filters" className="row">{search}{month}{status}</div><div id="table-scroll" className="tablewrap">{dataTable}</div></div></section></div></div></div>;
  else if (kind === 'actuations') content = <section aria-label="Filtros de actuaciones"><div id="primary-filters" className="grid gap-3 md:grid-cols-3">{search}{month}{status}</div></section>;
  else if (kind === 'operational') content = <section aria-label="Lectura de actualizaciones"><div id="primary-filters" className="grid gap-3 md:grid-cols-3"><label>Buscar{search}</label><label>Mes{month}</label><label>Estado{status}</label></div></section>;
  else if (kind === 'crm') content = <section className="rounded-xl border"><table id="crm-table" className="block w-full lg:table lg:min-w-full"><thead className="sr-only lg:not-sr-only lg:table-header-group"><tr><th>Contacto</th><th>Empresa</th><th>Acciones</th></tr></thead><tbody className="block lg:table-row-group">{[1,2].map(i => <tr key={i} className="block p-4 lg:table-row lg:p-0"><td className="block p-0 lg:table-cell lg:px-5 lg:py-4"><p className="truncate">Persona ficticia {i} · Departamento de operaciones y soporte de Valencia</p></td><td className="mt-3 block lg:table-cell lg:px-5 lg:py-4">Empresa de prueba</td><td className="mt-3 block lg:table-cell lg:px-5 lg:py-4"><button type="button" className="inline-flex min-h-11">Ver ficha {i}</button></td></tr>)}</tbody></table></section>;
  else content = <section id="bare-table-section">{dataTable}</section>;
  return <div data-admin-shell className="min-h-screen bg-white text-gray-900"><main id="io-admin-content" tabIndex={-1} className="min-w-0 px-3 py-4 sm:p-6 lg:p-8"><AdminMobileContent>
    <button id="tab-start" type="button" className="rounded border px-3 py-2">Inicio de prueba</button>
    {content}
    <section className="mt-6 space-y-4">{form}{calendar}</section>
    <div id="hidden-content" hidden><button type="button">Oculto de origen</button></div><input id="hidden-input" type="hidden" value="oculto" readOnly />
    <div id="small-scroll" className="tablewrap mt-6"><table id="small-table"><thead><tr><th>Uno</th><th>Dos</th></tr></thead><tbody><tr><td>1</td><td>2</td></tr></tbody></table></div>
    {dynamic && <section id="dynamic-filters" data-io-mobile-filter-group className="grid gap-3 sm:grid-cols-2"><label>Filtro dinámico<input id="dynamic-input" className="block w-full rounded border px-3 py-2" value={fields.dynamic} onChange={e => change('dynamic', e.target.value)} /></label><select aria-label="Estado dinámico" className="rounded border px-3 py-2"><option>Todos</option><option>Activos</option></select><div id="dynamic-hidden" hidden>Debe seguir oculto</div></section>}
    <output id="revision" className="sr-only">{revision}</output>
  </AdminMobileContent></main></div>;
}
createRoot(document.getElementById('app')).render(<App />);
'''

BUILD = r'''
const fs = require('node:fs');
const path = require('node:path');
const {createRequire} = require('node:module');
const [repo,out] = process.argv.slice(2);
const req = createRequire(path.join(repo,'package.json'));
const esbuild = createRequire(req.resolve('tsx'))('esbuild');
const postcss = req('postcss');
const tailwind = req('tailwindcss');
(async () => {
  const fixture = path.join(out,'fixture.tsx');
  const nav = path.join(out,'navigation.tsx');
  const configBuild = await esbuild.build({entryPoints:[path.join(repo,'tailwind.config.ts')],bundle:true,platform:'node',format:'cjs',write:false,nodePaths:[path.join(repo,'node_modules')]});
  const configPath = path.join(out,'tailwind-config.cjs');
  fs.writeFileSync(configPath,configBuild.outputFiles[0].text);
  const configModule = require(configPath);
  const config = configModule.default || configModule;
  config.content = [fixture, path.join(repo,'components/admin/mobile/AdminMobileContent.tsx')];
  const globalCSS = fs.readFileSync(path.join(repo,'app/globals.css'),'utf8');
  const compiled = await postcss([tailwind(config)]).process(globalCSS,{from:path.join(repo,'app/globals.css')});
  const cssFiles = ['components/io-ui/io-ui.css','app/admin/facturacion/facturacion.css','components/admin/mobile/admin-shell-mobile.css','components/admin/mobile/admin-content-mobile.css'];
  fs.writeFileSync(path.join(out,'fixture.css'), compiled.css+'\n'+cssFiles.map(p => fs.readFileSync(path.join(repo,p),'utf8')).join('\n'));
  await esbuild.build({entryPoints:[fixture],outfile:path.join(out,'bundle.js'),bundle:true,format:'iife',platform:'browser',jsx:'automatic',nodePaths:[path.join(repo,'node_modules')],define:{'process.env.NODE_ENV':'"production"'},plugins:[{name:'only-pathname-stub',setup(build){build.onResolve({filter:/^next\/navigation$/},() => ({path:nav}));}}]});
  fs.writeFileSync(path.join(out,'index.html'),'<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="fixture.css"></head><body><div id="app"></div><script src="bundle.js"></script></body></html>');
  const fontSource = path.join(repo,'public/fonts/RobotoLatin-VF.woff2');
  if (fs.existsSync(fontSource)) {fs.mkdirSync(path.join(out,'fonts'),{recursive:true});fs.copyFileSync(fontSource,path.join(out,'fonts/RobotoLatin-VF.woff2'));}
  console.log('Built real React component, real CSS and Tailwind; only next/navigation pathname stubbed.');
})().catch(e => { console.error(e);process.exit(1); });
'''

METRICS = r'''() => {
 const rect = e => {const r=e.getBoundingClientRect(); return {x:r.x,y:r.y,width:r.width,height:r.height,right:r.right,bottom:r.bottom};};
 const visible = e => !!e && !!e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden';
 const root = document.querySelector('[data-admin-mobile]');
 const group = document.querySelector('#primary-filters');
 const toggle = group?.querySelector('.io-mobile-filter-toggle');
 const fields = [...document.querySelectorAll('#main-search,#main-month,#main-status')];
 const form = document.querySelector('#edit-form');
 const calendar = document.querySelector('#calendar');
 const table = document.querySelector('#data-table');
 const scroller = document.querySelector('#table-scroll') || table?.closest('[data-admin-table-scroll]') || table;
 const small = document.querySelector('#small-scroll');
 const hidden = [...document.querySelectorAll('[hidden],input[type="hidden"]')].map(e => ({id:e.id,hidden:e.hasAttribute('hidden'),display:getComputedStyle(e).display,visible:visible(e)}));
 const leaks = [...root.querySelectorAll('button,input:not([type="hidden"]),select,textarea')].filter(visible).filter(e => !e.closest('.tablewrap,table')).map(e => ({id:e.id,rect:rect(e),overflow:getComputedStyle(e).overflowX,sw:e.scrollWidth,cw:e.clientWidth})).filter(e => e.rect.x < -2 || e.rect.right > innerWidth+2 || (['hidden','clip'].includes(e.overflow) && e.sw > e.cw+3));
 return {path:root.dataset.adminRoute, viewport:innerWidth,docWidth:document.documentElement.scrollWidth,bodyWidth:document.body.scrollWidth,
   group: group ? {mode:group.dataset.ioMobileFilters,toggleCount:group.querySelectorAll('.io-mobile-filter-toggle').length,toggleVisible:visible(toggle),expanded:toggle?.getAttribute('aria-expanded'),fields:fields.map(e => ({id:e.id,visible:visible(e),value:e.value,height:e.getBoundingClientRect().height,rect:rect(e)}))}:null,
   form:{columns:getComputedStyle(form).gridTemplateColumns,span:getComputedStyle(document.querySelector('#form-span')).gridColumn,toggles:form.querySelectorAll('.io-mobile-filter-toggle').length,rect:rect(form)},
   calendar:{columns:getComputedStyle(calendar).gridTemplateColumns,selectVisible:visible(document.querySelector('#calendar-select'))},
   crm:document.querySelector('#crm-table') ? {table:getComputedStyle(document.querySelector('#crm-table')).display,tbody:getComputedStyle(document.querySelector('#crm-table tbody')).display,row:getComputedStyle(document.querySelector('#crm-table tbody tr')).display,cell:getComputedStyle(document.querySelector('#crm-table tbody td')).display,tabindex:document.querySelector('#crm-table').getAttribute('tabindex')}:null,
   table:table ? {scrollWidth:scroller.scrollWidth,clientWidth:scroller.clientWidth,tabindex:scroller.getAttribute('tabindex'),overflow:getComputedStyle(scroller).overflowX,display:getComputedStyle(table).display,firstPosition:getComputedStyle(table.querySelector('tbody tr > :first-child')).position,firstRect:rect(table.querySelector('tbody tr > :first-child'))}:null,
   small:{scrollWidth:small.scrollWidth,clientWidth:small.clientWidth,tabindex:small.getAttribute('tabindex')},hidden,leaks};
}'''

INIT = r'''
window.__observerStats = {instances:0, callbacks:0, records:0};
const OriginalObserver = window.MutationObserver;
window.MutationObserver = class extends OriginalObserver {
 constructor(callback) {window.__observerStats.instances++; super((records, observer) => {window.__observerStats.callbacks++; window.__observerStats.records += records.length; callback(records, observer);});}
};
'''


def fingerprint(repo):
    return {p:{'sha256':hashlib.sha256((repo/p).read_bytes()).hexdigest(), 'mtime_ns':(repo/p).stat().st_mtime_ns} for p in SOURCES}


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


class Runner:
    def __init__(self, output):
        self.output = output
        self.results = []
        self.current = {}
        self.errors = []

    def check(self, name, condition, details=None):
        item = {**self.current,'check':name,'status':'PASS' if condition else 'FAIL'}
        if details is not None:
            item['details'] = details
        self.results.append(item)
        if not condition:
            print('FAIL',self.current,name,json.dumps(details,ensure_ascii=False)[:950],flush=True)
        return bool(condition)

    def step(self, name, action):
        try:
            action()
        except Exception as exc:
            self.check(name,False,{'error':str(exc)})

    def metrics(self, page):
        return page.evaluate(METRICS)

    def quiet(self,page,label):
        page.wait_for_timeout(180)
        first = page.evaluate('({...window.__observerStats})')
        page.wait_for_timeout(250)
        second = page.evaluate('({...window.__observerStats})')
        page.wait_for_timeout(250)
        third = page.evaluate('({...window.__observerStats})')
        self.check(label, second['callbacks'] == first['callbacks'] and third['callbacks'] == second['callbacks'], {'first':first,'second':second,'third':third})

    def hidden_and_bounds(self,page,label):
        m = self.metrics(page)
        self.check(label+': hidden attributes never revealed',all(not x['visible'] for x in m['hidden']),m['hidden'])
        self.check(label+': no document horizontal overflow',max(m['docWidth'],m['bodyWidth']) <= m['viewport']+2,{k:m[k] for k in ['docWidth','bodyWidth','viewport']})
        self.check(label+': no flagrantly clipped/off-page controls',not m['leaks'],m['leaks'])
        return m

    def tabs(self,page,group,label):
        toggle = group.locator('.io-mobile-filter-toggle')
        page.locator('#tab-start').focus()
        page.keyboard.press('Tab')
        self.check(label+': closed tab order skips concealed controls',page.evaluate("document.activeElement?.classList.contains('io-mobile-filter-toggle')"),page.evaluate('document.activeElement?.outerHTML'))
        toggle.click()
        page.wait_for_timeout(70)
        page.locator('#main-search').focus()
        order=[]
        for _ in range(3):
            page.keyboard.press('Tab')
            order.append(page.evaluate("document.activeElement?.id || document.activeElement?.className"))
        self.check(label+': open native field tab order retained',order[:2] == ['main-month','main-status'] and 'io-mobile-filter-toggle' in order[2],order)
        toggle.click()
        page.wait_for_timeout(70)

    def filters(self,page,width):
        group=page.locator('#primary-filters')
        if not group.count():
            return
        toggle=group.locator('.io-mobile-filter-toggle')
        self.check('one real portal toggle discovered',toggle.count()==1,{'count':toggle.count()})
        if toggle.count()!=1:
            return
        mobile=width<1024
        initial=self.metrics(page)['group']
        self.check('initial aria-expanded false',initial['expanded']=='false',initial)
        self.check('toggle visibility follows lg breakpoint',initial['toggleVisible']==mobile,initial)
        self.check('initial filters hidden only below lg',all(x['visible']==(not mobile) for x in initial['fields']),initial)
        page.evaluate("window.__fieldNodes = ['main-search','main-month','main-status'].map(id => document.getElementById(id))")
        if mobile:
            self.step('keyboard navigation through filters',lambda:self.tabs(page,group,'filters'))
            if toggle.get_attribute('aria-expanded') != 'true':
                toggle.click()
            page.wait_for_timeout(60)
            opened=self.metrics(page)['group']
            self.check('open toggle aria-expanded true and fields visible',opened['expanded']=='true' and all(x['visible'] for x in opened['fields']),opened)
        page.locator('#main-search').fill('FAC-PRUEBA-42')
        page.locator('#main-month').select_option('12')
        page.locator('#main-status').select_option('PENDIENTE')
        state=page.evaluate('window.fixture.getState()')
        self.check('real controlled React fields receive their native handlers',state['fields']['query']=='FAC-PRUEBA-42' and state['fields']['month']=='12' and state['fields']['status']=='PENDIENTE' and all(state['events'].get(x,0)>0 for x in ['query','month','status']),state)
        if mobile:
            toggle.click()
            page.wait_for_timeout(60)
            closed=self.metrics(page)['group']
            self.check('close toggle aria-expanded false and fields concealed',closed['expanded']=='false' and all(not x['visible'] for x in closed['fields']),closed)
        page.evaluate('window.fixture.rerender()')
        page.wait_for_timeout(70)
        self.check('closing and controlled rerender preserve actual DOM nodes and values',page.evaluate("window.__fieldNodes.every(e => document.getElementById(e.id)===e) && document.getElementById('main-search').value==='FAC-PRUEBA-42' && document.getElementById('main-month').value==='12' && document.getElementById('main-status').value==='PENDIENTE'"),page.evaluate('window.fixture.getState()'))
        if mobile:
            page.set_viewport_size({'width':1024,'height':1000})
            page.wait_for_timeout(110)
            desktop=self.metrics(page)['group']
            self.check('closed mobile filters become visible at 1024; toggle hidden',not desktop['toggleVisible'] and all(x['visible'] for x in desktop['fields']),desktop)
            page.locator('#main-search').fill('MODIFICADO-DESKTOP')
            self.check('resize keeps same inputs and functional handler',page.evaluate("window.__fieldNodes.every(e=>document.getElementById(e.id)===e) && window.fixture.getState().fields.query==='MODIFICADO-DESKTOP'"),page.evaluate('window.fixture.getState()'))
            page.set_viewport_size({'width':width,'height':1000})
            page.wait_for_timeout(100)
            back=self.metrics(page)['group']
            self.check('resize back retains closed mobile state and values',back['expanded']=='false' and all(not x['visible'] for x in back['fields']) and back['fields'][0]['value']=='MODIFICADO-DESKTOP',back)
            toggle.click()
            page.wait_for_timeout(70)
            page.set_viewport_size({'width':1024,'height':1000})
            page.wait_for_timeout(100)
            open_desktop=self.metrics(page)['group']
            self.check('open mobile filters also visible at desktop; toggle hidden',not open_desktop['toggleVisible'] and all(x['visible'] for x in open_desktop['fields']),open_desktop)
            page.set_viewport_size({'width':width,'height':1000})
            page.wait_for_timeout(100)
            self.check('resize back retains expanded mobile state',toggle.get_attribute('aria-expanded')=='true' and page.locator('#main-search').is_visible(),self.metrics(page)['group'])
        else:
            page.set_viewport_size({'width':390,'height':1000})
            page.wait_for_timeout(90)
            narrow=self.metrics(page)['group']
            self.check('desktop-to-mobile resize exposes toggle and conceals closed filters',narrow['toggleVisible'] and all(not x['visible'] for x in narrow['fields']),narrow)
            page.set_viewport_size({'width':width,'height':1000})
            page.wait_for_timeout(90)
        self.hidden_and_bounds(page,'filter interaction')

    def table(self,page,width,kind):
        m=self.metrics(page)
        if kind=='crm':
            c=m['crm']; target='block' if width<1024 else 'table'
            self.check('CRM retains block cards until lg and real table thereafter',c['table']==target and c['row']==('block' if width<1024 else 'table-row') and c['cell']==('block' if width<1024 else 'table-cell'),c)
            self.check('CRM card table is never converted to focusable scroller',c['tabindex'] is None,c)
        if not m['table']:
            return
        table=m['table']; overflow=table['scrollWidth']>table['clientWidth']+2
        self.check('table tabindex exists only when actually overflowing',table['tabindex']==('0' if overflow else None),table)
        # The real seven-column billing table fits naturally at 768/820: fitting
        # is not a failure. Its narrow variants and the explicit 960px fallback
        # must scroll locally; other widths are evaluated by measured overflow.
        if width<1024 and (kind=='fallback' or width<768):
            self.check('genuinely wide mobile fixture scrolls locally',overflow,table)
        if overflow:
            selector='#table-scroll' if kind=='billing' else '[data-admin-table-scroll]:has(> #data-table)'
            scroll=page.locator(selector) if page.locator(selector).count() else page.locator('#data-table')
            self.check('overflow has a genuine local scroll container',table['overflow'] in ['auto','scroll'],table)
            scroll.scroll_into_view_if_needed()
            before=page.locator('#data-table tbody tr > :first-child').first.evaluate('(e)=>e.getBoundingClientRect().left')
            value=scroll.evaluate('(e)=>{e.scrollLeft=240;return e.scrollLeft}')
            page.wait_for_timeout(80)
            after=page.locator('#data-table tbody tr > :first-child').first.evaluate('(e)=>e.getBoundingClientRect().left')
            self.check('real scrollLeft changes without moving document',value>20 and page.evaluate('scrollX')==0,{'scrollLeft':value,'windowX':page.evaluate('scrollX')})
            if width<1024:
                self.check('identifier first column remains sticky during real scroll',abs(after-before)<=2 and table['firstPosition']=='sticky',{'before':before,'after':after,'table':table})
                hit=page.locator('#data-table tbody tr > :first-child').first.evaluate('(e)=>{const r=e.getBoundingClientRect();const x=Math.max(1,Math.min(innerWidth-1,r.left+Math.min(35,r.width/2)));const y=r.top+r.height/2;const hit=document.elementFromPoint(x,y);return {hit:!!hit && (e===hit||e.contains(hit)),width:r.width,viewport:innerWidth,element:hit?.outerHTML?.slice(0,180)}}')
                self.check('first identifier column is visible and not covered',hit['hit'] and hit['width']<table['clientWidth']*.8,hit)
            scroll.evaluate('(e)=>e.scrollLeft=0')
            scroll.focus()
            for _ in range(4):
                page.keyboard.press('ArrowRight')
            page.wait_for_timeout(350)
            self.check('keyboard ArrowRight produces genuine horizontal table scroll',scroll.evaluate('(e)=>e.scrollLeft')>0,{'scrollLeft':scroll.evaluate('(e)=>e.scrollLeft'),'active':page.evaluate('document.activeElement?.id')})
            scroll.evaluate('(e)=>e.scrollLeft=0')
        small=m['small']
        self.check('non-overflowing small table is not a redundant tab stop',small['scrollWidth']<=small['clientWidth']+2 and small['tabindex'] is None,small)

    def form_calendar(self,page,width):
        m=self.metrics(page)
        self.check('seven-column calendar never collapses',len(m['calendar']['columns'].split())==7,m['calendar'])
        self.check('calendar select is not accidentally concealed as search filter',m['calendar']['selectVisible'],m['calendar'])
        self.check('form is never given a filter portal',m['form']['toggles']==0,m['form'])
        # Billing's responsive CSS intentionally does not target arbitrary forms.
        # The real CRM/Draxton/rentabilidad form contract collapses through 767.
        billing=self.current['fixture']=='billing'
        expected=(1 if width<640 else 2) if billing else (1 if width<768 else 2)
        self.check('sm:grid-cols-2 form has correct real breakpoint columns',len(m['form']['columns'].split())==expected,m['form'])
        if width<768 and not billing:
            self.check('sm:col-span-2 resets when form collapses',m['form']['span']=='auto',m['form'])
        page.locator('#form-name').fill('Nombre cambiado en WebKit')
        page.locator('#save-button').click()
        self.check('non-portal local save preserves field state and native React handler',page.evaluate("window.fixture.getState().saves===1 && window.fixture.getState().fields.name==='Nombre cambiado en WebKit' && window.fixture.getState().events.name>0"),page.evaluate('window.fixture.getState()'))
        self.check('save stays in original form, not in filter portal',page.locator('#save-button').evaluate("e=>e.closest('form')?.id==='edit-form' && !e.closest('[data-io-mobile-filters]')"))
        page.locator('#calendar-select').select_option('martes')
        self.check('calendar select handler remains functional',page.evaluate("window.fixture.getState().fields.calendar==='martes'"))
        self.hidden_and_bounds(page,'form and calendar')

    def dynamic(self,page,width):
        page.evaluate('window.fixture.dynamic(true)')
        page.wait_for_timeout(120)
        group=page.locator('#dynamic-filters'); toggle=group.locator('.io-mobile-filter-toggle')
        self.check('MutationObserver discovers newly rendered React controls',toggle.count()==1,{'count':toggle.count()})
        if toggle.count()!=1:
            return
        actual={'aria_expanded':toggle.get_attribute('aria-expanded'),'mode':group.get_attribute('data-io-mobile-filters'),'input_visible':page.locator('#dynamic-input').is_visible(),'primary_expanded':page.locator('#primary-filters .io-mobile-filter-toggle').get_attribute('aria-expanded') if page.locator('#primary-filters .io-mobile-filter-toggle').count() else None}
        self.check('dynamic group gets exactly one initial collapsed toggle',actual['aria_expanded']=='false' and actual['mode']=='closed',actual)
        self.check('dynamic fields visibility respects breakpoint',actual['input_visible']==(width>=1024),actual)
        if width<1024 and toggle.get_attribute('aria-expanded')!='true':
            toggle.click()
        page.locator('#dynamic-input').fill('CONTROL-DINAMICO')
        page.evaluate('window.__dynamicNode=document.getElementById("dynamic-input");window.__oldDynamic=document.getElementById("dynamic-filters");window.fixture.rerender()')
        page.wait_for_timeout(90)
        self.check('dynamic rerender preserves input DOM/value/handler without duplicate portals',page.evaluate("window.__dynamicNode===document.getElementById('dynamic-input') && window.fixture.getState().fields.dynamic==='CONTROL-DINAMICO' && window.fixture.getState().events.dynamic>0") and toggle.count()==1)
        self.check('hidden dynamic child stays hidden even when group expanded',not page.locator('#dynamic-hidden').is_visible() and page.locator('#dynamic-hidden').get_attribute('hidden') is not None)
        self.quiet(page,'observer settles after dynamic render')
        page.evaluate('window.fixture.dynamic(false)')
        # React passive-effect cleanup can be scheduled after the next frame.
        # Wait for the SAME assertion condition; timeout remains a hard failure.
        page.wait_for_function("!document.getElementById('dynamic-filters') && !window.__oldDynamic.hasAttribute('data-io-mobile-filters')", timeout=2000)
        self.check('removed React group cleans portal-owned attributes',page.evaluate("!document.getElementById('dynamic-filters') && !window.__oldDynamic.hasAttribute('data-io-mobile-filters')"))
        self.quiet(page,'observer settles after removing dynamic group')

    def host_ownership(self,page,width):
        """SINTÉTICO/NOauth: host-owned DOM, real observer and React portals."""
        label='SINTÉTICO/NOauth host ownership'
        page.evaluate(r'''() => {
          const root=document.querySelector('[data-admin-mobile]');
          window.__hostCases=['original','foreign'].map(kind => {
            const group=document.createElement('section');
            group.id='host-'+kind;
            group.setAttribute('data-io-mobile-filter-group','');
            group.setAttribute('data-io-mobile-filters','host-original');
            group.innerHTML='<input aria-label="Host '+kind+'" type="text"><select aria-label="Host estado '+kind+'"><option value="all">Todos</option><option value="active">Activos</option></select>';
            const fields=[...group.querySelectorAll('input,select')];
            const counts={input:0,change:0};
            fields.forEach(field => ['input','change'].forEach(type => field.addEventListener(type,()=>counts[type]++)));
            return {kind,group,fields,counts};
          });
          window.__hostObserverBefore={...window.__observerStats};
          window.__hostCases.forEach(item=>root.append(item.group));
        }''')
        try:
            page.wait_for_function("window.__hostCases.every(x=>x.group.querySelectorAll('.io-mobile-filter-toggle').length===1 && x.group.getAttribute('data-io-mobile-filters')==='closed')",timeout=2000)
            self.check(label+': existing observer discovers both host groups and creates one real portal each',page.evaluate("window.__hostCases.every(x=>x.group.querySelector('.io-mobile-filter-toggle')?.getAttribute('aria-expanded')==='false') && window.__observerStats.instances===window.__hostObserverBefore.instances && window.__observerStats.callbacks>window.__hostObserverBefore.callbacks"),page.evaluate('({...window.__observerStats})'))
            # Desktop portals are intentionally hidden: exercise actual mobile
            # clicks at 390, then return to the requested matrix viewport.
            if width>=1024:
                page.set_viewport_size({'width':390,'height':1000})
            for index,kind in enumerate(['original','foreign']):
                group=page.locator('#host-'+kind);toggle=group.locator('.io-mobile-filter-toggle')
                toggle.click()
                group.locator('input').fill('HOST-'+kind)
                group.locator('select').select_option('active')
                toggle.click()
                page.wait_for_function('(i)=>window.__hostCases[i].group.getAttribute("data-io-mobile-filters")==="closed"',arg=index,timeout=2000)
                # Text inputs commit native change on blur when closing. Snapshot
                # AFTER that legitimate event, not before clicking the toggle.
                counts=page.evaluate('(i)=>({...window.__hostCases[i].counts})',index)
                self.check(label+': '+kind+' close conceals inputs without replacing nodes',page.evaluate('(i)=>{const x=window.__hostCases[i];return x.group.getAttribute("data-io-mobile-filters")==="closed" && x.fields.every(e=>!e.getClientRects().length && x.group.contains(e))}',index))
                toggle.click()
                page.wait_for_function('(i)=>window.__hostCases[i].group.getAttribute("data-io-mobile-filters")==="open"',arg=index,timeout=2000)
                self.check(label+': '+kind+' reopen retains exact inputs, values and native counters',page.evaluate('(i)=>{const x=window.__hostCases[i];return x.fields.every((e,j)=>e===x.group.querySelectorAll("input,select")[j] && e.getClientRects().length>0) && x.fields[0].value==="HOST-"+x.kind && x.fields[1].value==="active" && x.counts.input>0 && x.counts.change>0}',index) and page.evaluate('(i)=>({...window.__hostCases[i].counts})',index)==counts,counts)
                if kind=='foreign':
                    page.evaluate('(i)=>window.__hostCases[i].group.setAttribute("data-io-mobile-filters","foreign-latest")',index)
                page.evaluate('(i)=>window.__hostCases[i].group.remove()',index)
                expected='host-original' if kind=='original' else 'foreign-latest'
                started=time.monotonic();timed_out=False
                try:
                    page.wait_for_function('([i,value])=>{const x=window.__hostCases[i];return !x.group.isConnected && !x.group.querySelector(".io-mobile-filter-toggle") && x.group.getAttribute("data-io-mobile-filters")===value}',arg=[index,expected],timeout=2000)
                except PlaywrightTimeoutError:
                    timed_out=True
                details=page.evaluate('(i)=>{const x=window.__hostCases[i];return {connected:x.group.isConnected,attr:x.group.getAttribute("data-io-mobile-filters"),portals:x.group.querySelectorAll(".io-mobile-filter-toggle").length,fieldsRetained:x.fields.every(e=>x.group.contains(e)),counts:x.counts}}',index)
                details.update({'wait_ms':round((time.monotonic()-started)*1000),'timeout_ms':2000,'timed_out':timed_out})
                self.check(label+': detached '+kind+' cleanup restores previous only when owned; expected '+expected,not timed_out and not details['connected'] and details['attr']==expected and details['portals']==0 and details['fieldsRetained'],details)
        finally:
            page.evaluate('window.__hostCases.forEach(x=>x.group.remove())')
            if width>=1024:
                page.set_viewport_size({'width':width,'height':1000})

    def hidden_display_rules(self,page,width):
        """SINTÉTICO/NOauth: dynamic host DOM matching explicit display rules."""
        label='SINTÉTICO/NOauth explicit display hidden'
        page.evaluate(r'''() => {
          const host=document.createElement('section');host.id='host-hidden-display';
          host.className='io-ui area3-conciliar';
          host.innerHTML=`<button id="host-tab-before" type="button">Inicio sintético</button>
            <a id="host-hidden-btn" hidden role="button" class="btn" href="#synthetic">Oculto btn</a>
            <a id="host-hidden-min" hidden class="min-h-10" href="#synthetic">Oculto min</a>
            <p id="host-hidden-clamp" hidden class="line-clamp-2"><button type="button">Oculto clamp</button></p>
            <div class="tablewrap"><table id="host-real-table"><thead><tr><th>Visible</th><th id="host-hidden-th" hidden class="hide-sm"><button type="button">Oculto th</button></th></tr></thead><tbody><tr><td>Visible</td><td id="host-hidden-td" hidden class="hide-sm"><a href="#synthetic">Oculto td</a></td></tr></tbody></table></div>
            <div class="tablewrap"><table id="host-hidden-table" hidden><tbody><tr><td><button type="button">Oculta tabla real</button></td></tr></tbody></table></div>
            <button id="host-tab-after" type="button">Fin sintético</button>`;
          document.querySelector('[data-admin-mobile]').append(host);
          window.__hiddenDisplayHost=host;
          window.__hiddenDisplayNodes=[...host.querySelectorAll('[hidden]')];
        }''')
        try:
            data=page.evaluate(r'''() => ({
              route:document.querySelector('[data-admin-mobile]').dataset.adminRoute,
              tableDisplay:getComputedStyle(document.getElementById('host-real-table')).display,
              nodes:window.__hiddenDisplayNodes.map(e=>({id:e.id,display:getComputedStyle(e).display,rects:e.getClientRects().length,hidden:e.hidden,controls:[...e.querySelectorAll('a,button')].map(x=>({rects:x.getClientRects().length}))})),
              matches:{btn:document.getElementById('host-hidden-btn').matches('.io-ui a[role="button"].btn[href]'),min:document.getElementById('host-hidden-min').matches('.io-ui.area3-conciliar a[class~="min-h-10"]'),clamp:document.getElementById('host-hidden-clamp').matches('[data-admin-mobile]:is([data-admin-route^="/admin/crm"],[data-admin-route^="/admin/clientes/ggcc/draxton"]) .line-clamp-2'),th:document.getElementById('host-hidden-th').matches('.io-ui .tablewrap > table th.hide-sm'),td:document.getElementById('host-hidden-td').matches('.io-ui .tablewrap > table td.hide-sm'),table:document.getElementById('host-hidden-table').matches('.tablewrap > table:not(.block)')}
            })''')
            self.check(label+': fixtures match real link/cell/table selectors and retain a real table',all(data['matches'][k] for k in ['btn','min','th','td','table']) and data['tableDisplay']=='table',data)
            if self.current['fixture'] in ['crm','actuations','operational']:
                self.check(label+': line-clamp-2 matches actual CRM/Draxton route selector',data['matches']['clamp'],data['route'])
            for node in data['nodes']:
                self.check(label+': '+node['id']+' computed display none and no client rects',node['hidden'] and node['display']=='none' and node['rects']==0 and all(x['rects']==0 for x in node['controls']),node)
            page.locator('#host-tab-before').focus();page.keyboard.press('Tab')
            forward=page.evaluate('document.activeElement?.id')
            page.keyboard.press('Shift+Tab')
            backward=page.evaluate('document.activeElement?.id')
            self.check(label+': real Tab and Shift+Tab skip every invisible link/control',forward=='host-tab-after' and backward=='host-tab-before',{'forward':forward,'backward':backward})
            focus=page.evaluate(r'''() => {
              const before=document.getElementById('host-tab-before');const attempts=[];
              for(const target of window.__hiddenDisplayNodes.flatMap(e=>[e,...e.querySelectorAll('a,button')])) {
                before.focus();target.focus();attempts.push({id:target.id,stayed:document.activeElement===before});
              }
              return attempts;
            }''')
            self.check(label+': hidden nodes and descendants cannot acquire focus',all(x['stayed'] for x in focus),focus)
        finally:
            page.evaluate('window.__hiddenDisplayHost.remove()')

    def spa(self,page,width):
        group=page.locator('#primary-filters')
        if not group.count():
            return
        page.evaluate('window.__spaGroup=document.getElementById("primary-filters"); window.__spaInput=document.getElementById("main-search"); window.fixture.navigate("/admin/clientes/ggcc/draxton/otra-ruta")')
        page.wait_for_timeout(160)
        self.check('SPA pathname updates real component route attribute',page.locator('[data-admin-mobile]').get_attribute('data-admin-route')=='/admin/clientes/ggcc/draxton/otra-ruta')
        self.check('operational-only filters removed on unrelated SPA pathname',group.locator('.io-mobile-filter-toggle').count()==0 and group.get_attribute('data-io-mobile-filters') is None and page.locator('#main-search').is_visible())
        page.evaluate('window.fixture.navigate("/admin/clientes/ggcc/draxton/contrato-guardias")')
        page.wait_for_timeout(160)
        toggle=group.locator('.io-mobile-filter-toggle')
        self.check('second recognized operational SPA route rediscovers same DOM group',toggle.count()==1 and page.evaluate('window.__spaInput===document.getElementById("main-search")'))
        if toggle.count()==1:
            self.check('SPA route starts fresh collapsed aria state without changing values',toggle.get_attribute('aria-expanded')=='false' and page.locator('#main-search').input_value() in ['FAC-PRUEBA-42','MODIFICADO-DESKTOP'])
        self.quiet(page,'observer settles after SPA pathname cleanup/rebind')


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--repo',default='/home/ubuntu/internetoperadores-nextjs')
    parser.add_argument('--output-dir',default='/home/ubuntu/m1-work')
    parser.add_argument('--output-name',default='content-webkit-results.json')
    parser.add_argument('--widths',nargs='+',type=int,choices=WIDTHS,default=WIDTHS)
    args=parser.parse_args()
    repo=Path(args.repo).resolve(); output=Path(args.output_dir).resolve(); output.mkdir(parents=True,exist_ok=True)
    runner=Runner(output)
    start=dt.datetime.now(dt.timezone.utc).isoformat()
    initial=fingerprint(repo)
    result={'suite':'M1 real AdminMobileContent WebKit','started_at':start,'widths':args.widths,'routes':ROUTES,'source_before':initial,'notes':['SINTÉTICO/NOauth: presentation fixture only; no authentication, roles or API coverage.','Only next/navigation.usePathname stubbed; real production React component and CSS.','Real shell content spacing and shell CSS; overflow-x-hidden deliberately absent so document overflow cannot be masked.','No application, A4 test, dependency, Git, or database changes.']}
    source_changes=[]
    server=None
    try:
        with tempfile.TemporaryDirectory(prefix='m1-content-') as temp:
            build_dir=Path(temp)
            (build_dir/'fixture.tsx').write_text(FIXTURE.replace('__COMPONENT__',str(repo/SOURCES[0])))
            (build_dir/'navigation.tsx').write_text(NAVIGATION)
            (build_dir/'build.cjs').write_text(BUILD)
            build=subprocess.run(['node',str(build_dir/'build.cjs'),str(repo),temp],cwd=repo,text=True,capture_output=True,timeout=120)
            result['build']={'returncode':build.returncode,'stdout':build.stdout,'stderr':build.stderr}
            if build.returncode:
                raise RuntimeError('Fixture build failed: '+build.stderr)
            built=fingerprint(repo);result['source_after_build']=built
            source_changes.extend(p for p in SOURCES if initial[p]!=built[p])
            server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(QuietHandler,directory=temp))
            thread=threading.Thread(target=server.serve_forever,daemon=True);thread.start()
            base=f'http://127.0.0.1:{server.server_address[1]}/index.html'
            with sync_playwright() as p:
                browser=p.webkit.launch(headless=True)
                result['browser']={'engine':'webkit','version':browser.version}
                for width in args.widths:
                    for kind in ROUTES:
                        runner.current={'width':width,'fixture':kind}
                        print(f'RUN WebKit {width}px {kind}',flush=True)
                        context=browser.new_context(viewport={'width':width,'height':1000},device_scale_factor=1,locale='es-ES',color_scheme='light',reduced_motion='reduce')
                        context.add_init_script(INIT)
                        external=[];page_errors=[]
                        def route_request(route):
                            if route.request.url.startswith(f'http://127.0.0.1:{server.server_address[1]}/'):
                                route.continue_()
                            else:
                                external.append(route.request.url);route.abort()
                        context.route('**/*',route_request)
                        page=context.new_page();page.set_default_timeout(2200)
                        page.on('pageerror',lambda error:page_errors.append(str(error)))
                        try:
                            page.goto(base+'?'+urlencode({'kind':kind}),wait_until='networkidle')
                            page.wait_for_function('window.__fixtureReady === true')
                            page.wait_for_timeout(120)
                            runner.check('fixture path supplied through only navigation stub',page.locator('[data-admin-mobile]').get_attribute('data-admin-route')==ROUTES[kind])
                            runner.hidden_and_bounds(page,'initial')
                            runner.step('filters interaction completes',lambda:runner.filters(page,width))
                            runner.step('table behavior completes',lambda:runner.table(page,width,kind))
                            runner.step('form and calendar behavior completes',lambda:runner.form_calendar(page,width))
                            runner.step('dynamic control lifecycle completes',lambda:runner.dynamic(page,width))
                            runner.step('SINTÉTICO/NOauth host ownership lifecycle completes',lambda:runner.host_ownership(page,width))
                            runner.step('SINTÉTICO/NOauth explicit hidden display completes',lambda:runner.hidden_display_rules(page,width))
                            if kind=='operational':
                                runner.step('SPA pathname lifecycle completes',lambda:runner.spa(page,width))
                            runner.quiet(page,'no continuous MutationObserver DOM loop at idle')
                            runner.check('no React/browser runtime errors',not page_errors,page_errors)
                            runner.check('no authentication or external network/API requests',not external,external)
                            result.setdefault('final_metrics',[]).append({**runner.current,**runner.metrics(page)})
                        except Exception as exc:
                            runner.check('fixture execution',False,{'error':str(exc),'trace':traceback.format_exc()})
                        finally:
                            current_sources=fingerprint(repo)
                            changed=[name for name in SOURCES if current_sources[name]!=built[name]]
                            if changed:
                                source_changes.extend(changed)
                                print('SOURCE DRIFT during run: '+', '.join(changed),flush=True)
                            context.close()
                browser.close()
    except Exception as exc:
        result['harness_error']={'error':str(exc),'trace':traceback.format_exc()}
        print(traceback.format_exc(),flush=True)
    finally:
        if server:
            server.shutdown();server.server_close()
        final=fingerprint(repo)
        result['source_after']=final
        source_changes.extend(p for p in SOURCES if initial[p]!=final[p])
        result['sources_changed_midrun']=sorted(set(source_changes))
        result['checks']=runner.results
        failed=[r for r in runner.results if r['status']=='FAIL']
        result['summary']={'passed':len(runner.results)-len(failed),'failed':len(failed),'total':len(runner.results),'source_drift':bool(result['sources_changed_midrun']),'harness_error':bool(result.get('harness_error'))}
        result['status']='FAIL' if failed or result.get('harness_error') or source_changes else 'PASS'
        result['finished_at']=dt.datetime.now(dt.timezone.utc).isoformat()
        target=output/args.output_name
        target.write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n')
        print(json.dumps({'status':result['status'],'summary':result['summary'],'sources_changed_midrun':result['sources_changed_midrun'],'output':str(target)},ensure_ascii=False),flush=True)
    return 0 if result['status']=='PASS' else 1


if __name__=='__main__':
    raise SystemExit(main())
