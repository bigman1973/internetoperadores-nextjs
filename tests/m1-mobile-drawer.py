#!/usr/bin/env python3
"""M1: actual AdminSidebar/AdminHeader interactions in isolated Playwright WebKit.

Usage: python3 tests/m1-mobile-drawer.py [--repo PATH] [--output-dir PATH]
Requires existing Python Playwright+WebKit and repository Node dependencies.
Does not start Next, read credentials, contact staging, install dependencies,
modify application code/lockfiles, or authorize any real route. All fixtures are
synthetic. The only repository artifact is this test. Generated harness/build
files live in tempfile.TemporaryDirectory, never inside the repository.

The real SSR menu receives two synthetic links plus a native details group.
next/dynamic is modeled with React.lazy/Suspense and a manually released promise;
the heavy interactive catalog is replaced by the same real SSR menu fixture.
This tests drawer containment across lazy DOM replacement, not lazy ACL behavior.
"""
from __future__ import annotations

import argparse
import datetime as dt
import functools
import http.server
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
import time
import traceback
from urllib.parse import urlencode, urlparse

from playwright.sync_api import sync_playwright, expect


BUILD_JS = r'''
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const [repo, out] = process.argv.slice(2);
const req = createRequire(path.join(repo, 'package.json'));
const esbuild = createRequire(req.resolve('tsx'))('esbuild');
const postcss = req('postcss');
const tailwind = req('tailwindcss');
const absolute = p => path.join(repo, p);
const sources = {
  navigation: `
    export function usePathname() { return window.location.pathname; }
    export function useSearchParams() { return new URLSearchParams(window.location.search); }
    const router = { push(href) { window.__m1Navigations.push(href); } };
    export function useRouter() { return router; }
  `,
  link: `
    import React from 'react';
    export default function Link({prefetch, href, onClick, children, ...props}) {
      return <a href={href} {...props} onClick={event => {
        if (onClick) onClick(event);
        if (!event.defaultPrevented) {
          event.preventDefault(); window.__m1Navigations.push(String(href));
        }
      }}>{children}</a>;
    }
  `,
  session: `
    export function useSession() { return { data: { user: window.__m1User }, status:'authenticated' }; }
    export function signOut(options) { window.__m1Signouts.push(options); return Promise.resolve(); }
  `,
  role: `
    const params = new URLSearchParams(window.location.search);
    const superAdmin = params.get('admin') === '1';
    const viewing = params.get('viewing') === '1';
    const role = {
      isSuperAdmin: superAdmin, isViewingAs: viewing, isViewingAsUser: viewing,
      viewingUser: viewing ? {id:-2,nombre:params.get('spaced')==='1'?'Nombre sintético de previsualización largo '.repeat(10):'NombreSinteticoDePrevisualizacionExtremadamenteLargo'.repeat(5)} : null,
      activeRole: null, setViewAsRole() {}, setViewAsUser() {},
      permisosGranulares: [], surfacePermissions: [], permisosLoaded:true,
      permisosError:null, hasVerifiedActingSeed:true, effectiveUserId:-1,
    };
    export function useRole() { return role; }
    export const ROLES_DISPONIBLES = [
      {id:'SUPER_ADMIN',label:'Super Admin'},
      {id:'VISOR',label:'Rol de demostración sintético con un nombre muy largo'},
    ];
  `,
  actuation: `export function useActuation() {
    return { canStart:true, isActing:false };
  }`,
  previewLoader: `export function loadAdminUserPreviewSelector() {
    return Promise.resolve({default: () => null});
  }`,
  dynamic: `
    import React, {lazy, Suspense} from 'react';
    export default function dynamic(loader, options = {}) {
      const Lazy = lazy(() => {
        window.__m1LazyRequested = true;
        return new Promise(resolve => { window.__m1ReleaseLazy = () => resolve(loader()); });
      });
      return function IsolatedDynamic(props) {
        const Loading = options.loading;
        return <Suspense fallback={Loading ? <Loading /> : null}><Lazy {...props}/></Suspense>;
      };
    }
  `,
  lazyMenu: `
    import React from 'react';
    import AdminSidebarMenu from '${absolute('components/admin/server/AdminSidebarMenu.tsx')}';
    export default function FixtureLazyMenu({onNavigate}) {
      return <div data-m1-lazy-loaded className="flex min-h-0 flex-1" onClick={event => {
        if (event.target.closest('a[href]')) onNavigate?.();
      }}><AdminSidebarMenu navigation={window.__m1Navigation} user={window.__m1User}/></div>;
    }
  `,
};
const plugin = {
  name:'m1-isolated-fixture-only',
  setup(build) {
    build.onResolve({filter:/.*/}, args => {
      let id;
      if (args.path === 'next/navigation') id='navigation';
      else if (args.path === 'next/link') id='link';
      else if (args.path === 'next/dynamic') id='dynamic';
      else if (args.path === 'next-auth/react') id='session';
      else if (/\/?RoleContext$/.test(args.path)) id='role';
      else if (/ActuationProvider$/.test(args.path)) id='actuation';
      else if (/AdminUserPreviewSelectorLoader$/.test(args.path)) id='previewLoader';
      else if (/InteractiveAdminSidebarMenu$/.test(args.path)) id='lazyMenu';
      if (id) return {path:id, namespace:'m1-stub'};
      if (args.path.startsWith('@/')) {
        const base = absolute(args.path.slice(2));
        const file = ['', '.ts', '.tsx', '.js', '.jsx', '/index.ts', '/index.tsx'].map(ext=>base+ext).find(p=>fs.existsSync(p)&&fs.statSync(p).isFile());
        if (!file) throw new Error('Unresolved fixture alias: '+args.path);
        return {path:file};
      }
      if (/^(react|react-dom)(\/|$)/.test(args.path)) return {path:req.resolve(args.path)};
    });
    build.onLoad({filter:/.*/, namespace:'m1-stub'}, args => ({
      contents:sources[args.path], loader:'tsx', resolveDir:repo,
    }));
  },
};
(async () => {
  await esbuild.build({
    absWorkingDir:repo, entryPoints:[path.join(out,'fixture.tsx')],
    outfile:path.join(out,'bundle.js'), bundle:true, platform:'browser',
    format:'iife', jsx:'automatic', sourcemap:'inline', plugins:[plugin],
    define:{'process.env.NODE_ENV':'"development"'},
  });
  const config = req('tailwindcss/loadConfig')(absolute('tailwind.config.ts'));
  const cssInputs = [absolute('app/globals.css')];
  const mobileCss = ['components/admin/mobile/admin-shell-mobile.css', 'components/admin/mobile/admin-content-mobile.css'];
  cssInputs.push(...mobileCss.map(absolute));
  const css = cssInputs.map(p=>fs.readFileSync(p,'utf8')).join('\n');
  const result = await postcss([tailwind({ ...config, content:[...config.content, path.join(out,'fixture.tsx'), {raw:sources.lazyMenu, extension:'tsx'}] })]).process(css,{from:absolute('app/globals.css')});
  fs.writeFileSync(path.join(out,'styles.css'),result.css);
  fs.writeFileSync(path.join(out,'build-manifest.json'), JSON.stringify({cssInputs,stubs:Object.keys(sources),esbuildVersion:esbuild.version},null,2));
  const fonts = absolute('public/fonts');
  if (fs.existsSync(fonts)) fs.symlinkSync(fonts,path.join(out,'fonts'),'dir');
  console.log('Bundled real AdminSidebar, AdminHeader, SidebarProvider, AdminSidebarMenu and repository Tailwind/CSS.');
})().catch(error=>{console.error(error);process.exitCode=1;});
'''

FIXTURE_TSX = r'''
import React from 'react';
import {createRoot} from 'react-dom/client';
import AdminSidebar from '__REPO__/components/admin/AdminSidebar';
import AdminHeader from '__REPO__/components/admin/AdminHeader';
import {SidebarProvider, useSidebar} from '__REPO__/components/admin/AdminSidebarContext';
import AdminSidebarMenu from '__REPO__/components/admin/server/AdminSidebarMenu';
const params = new URLSearchParams(window.location.search);
window.__m1Navigations = []; window.__m1Signouts = [];
const long = params.get('long') === '1';
window.__m1User = {name:'NombreSinteticoSinEspaciosExtremadamenteLargo'.repeat(6),email:'fixture@example.invalid',role:'VISOR'};
window.__m1Navigation = [
  {name:'Inicio sintético',href:'/admin/m1-fixture/inicio',icon:'home'},
  {name:'Segundo enlace sintético',href:'/admin/m1-fixture/segundo',icon:'folder'},
  {name:'Detalles sintéticos',icon:'folder',children:Array.from({length:long?70:3},(_,i)=>({
    name:`Detalle sintético ${i+1}`,href:`/admin/m1-fixture/detalle-${i+1}`,icon:'documentText',
  }))},
];
function Probe() {
  const {isOpen,setIsOpen} = useSidebar();
  window.__m1SetOpen = setIsOpen;
  window.__m1IsOpen = isOpen;
  return null;
}
const initialMenu = <AdminSidebarMenu navigation={window.__m1Navigation} user={window.__m1User}/>;
createRoot(document.getElementById('root')!).render(
  <SidebarProvider>
    <Probe/>
    <div data-admin-shell className="min-h-screen overflow-x-hidden bg-gray-50 text-gray-900">
      <AdminSidebar user={window.__m1User} initialMenu={initialMenu}
        initialMenuMode={params.get('lazy')==='1'?'unavailable':'seed'} initialPermissionSignature="::"/>
      <div className="min-w-0 lg:pl-64">
        <AdminHeader/>
        <main className="min-w-0 px-3 py-4 sm:p-6 lg:p-8">
          <button id="outside-focus" type="button">Control externo sintético</button>
          <p>Fixture M1 aislada, sin sesión real, permisos ni acceso a APIs.</p>
          <div className="h-[2000px]"/>
        </main>
      </div>
    </div>
  </SidebarProvider>
);
window.__m1Mounted = true;
'''

HTML = '''<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>M1 isolated UI fixture</title><link rel="stylesheet" href="/styles.css"></head><body><div id="root"></div><script>document.body.style.overflow=new URLSearchParams(location.search).get('overflow')||'';</script><script src="/bundle.js"></script></body></html>'''

# Independent test-side focusability model; excludes descendants of closed details.
FOCUSABLE_JS = r'''() => {
  const panel = document.querySelector('[data-mobile-drawer]');
  if (!panel) return [];
  const items = Array.from(panel.querySelectorAll('a[href],button,input,select,textarea,summary,[tabindex]')).filter(el=>{
    if(el.disabled || el.tabIndex<0 || !el.getClientRects().length || el.closest('[hidden],[inert]')) return false;
    let p=el.parentElement;
    while(p && p!==panel) {
      if(p.tagName==='DETAILS' && !p.open && !p.querySelector(':scope > summary')?.contains(el)) return false;
      p=p.parentElement;
    }
    return true;
  });
  items.forEach((el,i)=>el.dataset.m1FocusIndex=String(i));
  return items.map(el=>({name:el.getAttribute('aria-label')||el.textContent.trim(),tag:el.tagName,href:el.getAttribute('href')}));
}'''


class HarnessServer(http.server.SimpleHTTPRequestHandler):
    def log_message(self, format, *args):
        pass

    def do_GET(self):
        path = urlparse(self.path).path
        if path in ('/m1-fixture', '/m1-fixture/'):
            content = HTML.encode()
            self.send_response(200)
            self.send_header('Content-Type', 'text/html; charset=utf-8')
            self.send_header('Content-Length', str(len(content)))
            self.end_headers()
            self.wfile.write(content)
        elif path in ('/bundle.js', '/styles.css', '/fonts/RobotoLatin-VF.woff2'):
            super().do_GET()
        else:
            self.send_error(404, 'Only isolated fixture assets are served')


def check(condition, message):
    if not condition:
        raise AssertionError(message)


def geometry(locator):
    return locator.evaluate('el=>{const r=el.getBoundingClientRect(); return {x:r.x,y:r.y,width:r.width,height:r.height,right:r.right,bottom:r.bottom}}')


def focus_index(page):
    return page.evaluate('document.activeElement?.dataset.m1FocusIndex ?? null')


def trap_cycle(page, label):
    items = page.evaluate(FOCUSABLE_JS)
    check(items, f'{label}: no focusable controls')
    page.locator('[data-mobile-drawer-close]').focus()
    check(focus_index(page) == '0', f'{label}: close must be first focusable')
    sequence = []
    for step in range(1, len(items) + 2):
        page.keyboard.press('Tab')
        actual = focus_index(page)
        expected = str(step % len(items))
        sequence.append(actual)
        check(actual == expected, f'{label}: Tab step {step}, expected {expected}, actual {actual}; active={page.evaluate("document.activeElement?.outerHTML")}; controls={items}')
    page.locator('[data-mobile-drawer-close]').focus()
    reverse = []
    for step in range(1, len(items) + 2):
        page.keyboard.press('Shift+Tab')
        actual = focus_index(page)
        expected = str((-step) % len(items))
        reverse.append(actual)
        check(actual == expected, f'{label}: Shift+Tab step {step}, expected {expected}, actual {actual}; controls={items}')
    page.locator('#outside-focus').evaluate('el=>el.focus()')
    check(page.evaluate("document.querySelector('[data-mobile-drawer]').contains(document.activeElement)"), f'{label}: programmatic focus escaped to background')
    return {'controls': items, 'forward': sequence, 'reverse': reverse}


class Suite:
    def __init__(self, browser, playwright, base_url, out, logger):
        self.browser, self.playwright, self.base_url, self.out, self.log = browser, playwright, base_url, out, logger
        self.results = []
        self.blocked_requests = []
        self.console_errors = []
        self.page_errors = []

    def run(self, name, viewport, fn, params=None, mobile=False):
        started = time.monotonic()
        options = {'viewport': {'width': viewport[0], 'height': viewport[1]}, 'service_workers': 'block', 'color_scheme': 'light'}
        if mobile:
            options.update(self.playwright.devices['iPhone 14'])
            options['viewport'] = {'width': viewport[0], 'height': viewport[1]}
            options['service_workers'] = 'block'
            options['color_scheme'] = 'light'
        context = self.browser.new_context(**options)
        blocked = []
        page_errors = []
        console_errors = []
        def route_request(route):
            url = urlparse(route.request.url)
            if url.scheme in ('http', 'https') and f'{url.scheme}://{url.netloc}' == self.base_url:
                route.continue_()
            else:
                blocked.append(route.request.url)
                route.abort('blockedbyclient')
        context.route('**/*', route_request)
        page = context.new_page()
        page.set_default_timeout(3500)
        page.on('pageerror', lambda error: page_errors.append(str(error)))
        page.on('console', lambda msg: console_errors.append(msg.text) if msg.type == 'error' else None)
        result = {'name': name, 'viewport': list(viewport), 'emulation': 'iPhone 14' if mobile else 'WebKit responsive', 'status': 'FAIL'}
        try:
            query = urlencode(params or {})
            page.goto(self.base_url + '/m1-fixture?' + query, wait_until='networkidle')
            page.wait_for_function('window.__m1Mounted && typeof window.__m1SetOpen === "function"')
            result['evidence'] = fn(page) or {}
            check(not blocked, f'Unexpected network request(s), blocked: {blocked}')
            check(not page_errors, f'Runtime errors: {page_errors}')
            check(not console_errors, f'Browser console errors: {console_errors}')
            result['status'] = 'PASS'
        except Exception as error:
            result['error'] = f'{type(error).__name__}: {error}'
            result['traceback'] = traceback.format_exc()
            try:
                result['failure_diagnostics'] = page.evaluate('''() => {
                  const panel=document.querySelector('[data-mobile-drawer]');
                  const selector='a[href], button:not([disabled]), select:not([disabled]), input:not([disabled]), textarea:not([disabled]), summary, [tabindex="0"]';
                  return {
                    activeElement:document.activeElement?.outerHTML,
                    bodyOverflow:document.body.style.overflow,
                    productFocusCandidates:panel?Array.from(panel.querySelectorAll(selector)).filter(e=>e.tabIndex>=0&&e.getClientRects().length>0&&!e.closest('[hidden],[inert]')).map(e=>({
                      tag:e.tagName,href:e.getAttribute('href'),text:e.textContent.trim(),
                      testFocusIndex:e.dataset.m1FocusIndex??null,
                      insideClosedDetails:!!e.closest('details:not([open])')&&e.tagName!=='SUMMARY',
                      rects:e.getClientRects().length,
                    })):[],
                    headerControls:Array.from(document.querySelectorAll('header button,header select,header a[href]')).filter(e=>e.getClientRects().length).map(e=>{const r=e.getBoundingClientRect();return {label:e.getAttribute('aria-label')||e.textContent.trim(),x:r.x,right:r.right,width:r.width}}),
                  };
                }''')
            except Exception:
                pass
            screenshot = self.out / f'drawer-fail-{len(self.results)+1:03d}.png'
            try:
                page.screenshot(path=str(screenshot), full_page=False)
                result['screenshot'] = str(screenshot)
            except Exception:
                pass
        finally:
            result['seconds'] = round(time.monotonic() - started, 3)
            result['blocked_requests'] = blocked
            result['page_errors'] = page_errors
            result['console_errors'] = console_errors
            self.blocked_requests.extend(blocked)
            self.page_errors.extend(page_errors)
            self.console_errors.extend(console_errors)
            self.results.append(result)
            self.log(f"{result['status']} {name} {viewport[0]}x{viewport[1]} ({result['seconds']}s)" + (f" — {result.get('error')}" if result.get('error') else ''))
            context.close()


def hamburger(page):
    return page.get_by_role('button', name='Abrir menú', exact=True, include_hidden=True)


def open_drawer(page):
    button = hamburger(page)
    expect(button).to_be_visible()
    expect(button).to_be_enabled()
    # WebKit touch clicks do not necessarily focus buttons; model the keyboard
    # opener explicitly for focus-return assertions instead of relying on click.
    button.focus()
    button.click()
    expect(page.locator('[data-mobile-drawer]')).to_be_visible()
    expect(button).to_have_attribute('aria-expanded', 'true')
    return page.locator('[data-mobile-drawer]')


def closed(page):
    expect(page.locator('[data-mobile-drawer]')).to_have_count(0)
    expect(hamburger(page)).to_have_attribute('aria-expanded', 'false')
    page.wait_for_function('window.__m1IsOpen === false')


def case_mobile_a11y(page):
    button = hamburger(page)
    expect(button).to_have_attribute('aria-expanded', 'false')
    expect(button).to_have_attribute('aria-haspopup', 'dialog')
    initial_controls = button.get_attribute('aria-controls')
    check(initial_controls in (None, 'io-admin-mobile-menu'), f'Invalid collapsed aria-controls: {initial_controls}')
    panel = open_drawer(page)
    expect(button).to_have_attribute('aria-controls', panel.get_attribute('id'))
    expect(panel).to_have_attribute('role', 'dialog')
    expect(panel).to_have_attribute('aria-modal', 'true')
    expect(panel).to_have_attribute('aria-label', 'Navegación del panel')
    close = panel.get_by_role('button', name='Cerrar menú', exact=True)
    expect(close).to_have_count(1)
    expect(close).to_be_visible()
    expect(close).to_be_focused()
    box = geometry(close)
    check(box['x'] >= 0 and box['right'] <= page.viewport_size['width'] and box['y'] >= 0 and box['bottom'] <= page.viewport_size['height'], f'Close outside viewport: {box}')
    check(box['width'] >= 44 and box['height'] >= 44, f'Close target smaller than 44px: {box}')
    panel_box = geometry(panel)
    check(panel_box['right'] < page.viewport_size['width'], f'Backdrop has no visible strip: {panel_box}')
    close.click()
    closed(page)
    expect(button).to_be_focused()
    return {'hamburger_name':'Abrir menú', 'expanded_transitions':[False,True,False], 'open_controls':'io-admin-mobile-menu', 'close_geometry':box,'panel_geometry':panel_box,'focus_returned':True}


def case_interior_backdrop(page):
    panel = open_drawer(page)
    panel.get_by_text('Menú del panel', exact=True).click()
    expect(panel).to_be_visible()
    # 300,300 is deliberately INSIDE the 343.2px/352px drawer.
    page.mouse.click(300,300)
    expect(panel).to_be_visible()
    page.mouse.click(380,300)
    closed(page)
    expect(hamburger(page)).to_be_focused()
    return {'interior_click':[300,300], 'interior_remains_open':True,'backdrop_click':[380,300],'backdrop_closed':True}


def case_escape(page):
    panel = open_drawer(page)
    panel.locator('summary').click()
    expect(panel.locator('details')).to_have_attribute('open','')
    panel.get_by_role('link', name='Detalle sintético 3', exact=True).focus()
    page.keyboard.press('Escape')
    closed(page)
    expect(hamburger(page)).to_be_focused()
    return {'escape_from_details_child':True,'focus_returned_to_hamburger':True}


def case_details_trap(page):
    panel = open_drawer(page)
    phase = page.evaluate("new URLSearchParams(location.search).get('phase') || 'collapsed'")
    if phase in ('expanded', 'recollapsed'):
        panel.locator('summary').click()
        expect(panel.locator('details')).to_have_attribute('open','')
    if phase == 'recollapsed':
        panel.locator('summary').click()
        expect(panel.locator('details')).not_to_have_attribute('open','')
    cycle = trap_cycle(page,'details-'+phase)
    expected_count = 8 if phase == 'expanded' else 5
    check(len(cycle['controls']) == expected_count, f"Expected {expected_count} focusable controls, got {cycle['controls']}")
    page.keyboard.press('Escape')
    closed(page)
    return {'phase':phase,'cycle':cycle}


def case_lazy_trap(page):
    panel = open_drawer(page)
    expect(panel.locator('[data-admin-sidebar-placeholder]')).to_be_visible()
    check(page.evaluate('window.__m1LazyRequested === true'), 'Lazy loader was not requested')
    pending = trap_cycle(page,'lazy-pending')
    check(len(pending['controls'])==1, f'Expected close-only pending state, got {pending}')
    phase = page.evaluate("new URLSearchParams(location.search).get('phase') || 'loaded'")
    loaded = None
    if phase != 'pending':
        page.evaluate('window.__m1ReleaseLazy()')
        expect(panel.locator('[data-m1-lazy-loaded]')).to_be_visible()
        if phase == 'expanded':
            panel.locator('summary').click()
            expect(panel.locator('details')).to_have_attribute('open','')
        loaded = trap_cycle(page,'lazy-'+phase)
    page.keyboard.press('Escape')
    closed(page)
    expect(hamburger(page)).to_be_focused()
    return {'phase':phase,'pending':pending,'loaded':loaded,'lazy_scope':'next/dynamic and catalog stub; real SSR menu and drawer focus logic'}


def overflow_case(initial):
    def test(page):
        check(page.evaluate('document.body.style.overflow')==initial, f'Closed mount changed initial overflow {initial!r}')
        for cycle in range(2):
            open_drawer(page)
            check(page.evaluate('document.body.style.overflow')=='hidden','Open drawer did not lock body')
            page.keyboard.press('Escape')
            closed(page)
            actual=page.evaluate('document.body.style.overflow')
            check(actual==initial, f'Cycle {cycle+1}: expected overflow {initial!r}, actual {actual!r}')
        return {'initial':initial,'while_open':'hidden','after_close':initial,'cycles':2}
    return test


def case_closed_retains_lock(page):
    page.evaluate("document.body.style.overflow='hidden'")
    # Re-render the real Header without opening the drawer; the closed sidebar
    # must not claim or clear a body lock owned by another component.
    page.get_by_role('button',name='Previsualizar usuario',exact=True).click()
    page.get_by_role('button',name='Previsualizar usuario',exact=True).click()
    page.evaluate('window.__m1SetOpen(false)')
    page.wait_for_timeout(100)
    closed(page)
    actual=page.evaluate('document.body.style.overflow')
    check(actual=='hidden', f'Closed drawer erased external overflow lock: {actual!r}')
    return {'external_lock':'hidden','after_closed_rerender':actual}


def case_resize(page):
    open_drawer(page)
    check(page.evaluate('document.body.style.overflow')=='hidden','Missing open lock')
    page.set_viewport_size({'width':1023,'height':1000})
    expect(page.locator('[data-mobile-drawer]')).to_be_visible()
    check(page.evaluate('document.body.style.overflow')=='hidden','Lock released before lg breakpoint')
    page.set_viewport_size({'width':1024,'height':1000})
    closed(page)
    check(page.evaluate('document.body.style.overflow')=='auto','Desktop resize failed to restore initial overflow auto')
    expect(hamburger(page)).not_to_be_visible()
    page.set_viewport_size({'width':390,'height':844})
    expect(hamburger(page)).to_be_visible()
    closed(page)
    check(page.evaluate('document.body.style.overflow')=='auto','Returning mobile changed restored body overflow')
    return {'width_sequence':[390,1023,1024,390], 'open_sequence':[True,True,False,False], 'restored_overflow':'auto'}


def case_long_menu(page):
    panel=open_drawer(page)
    panel.locator('summary').click()
    root=panel.locator('[data-admin-sidebar-ssr]')
    metrics=root.evaluate('el=>({clientHeight:el.clientHeight,scrollHeight:el.scrollHeight,overflowY:getComputedStyle(el).overflowY})')
    check(metrics['scrollHeight']>metrics['clientHeight']+500,f'Long menu does not scroll: {metrics}')
    check(metrics['overflowY'] in ('auto','scroll'),f'Long menu not a scroll container: {metrics}')
    before=geometry(panel.locator('[data-mobile-drawer-close]'))
    root.evaluate('el=>{el.scrollTop=el.scrollHeight}')
    check(root.evaluate('el=>el.scrollTop')>0,'Long menu scrollTop stayed zero')
    last=panel.get_by_role('link',name='Detalle sintético 70',exact=True)
    expect(last).to_be_visible()
    last_box=geometry(last)
    check(last_box['y']>=0 and last_box['bottom']<=page.viewport_size['height'],f'Last item cannot be reached: {last_box}')
    after=geometry(panel.locator('[data-mobile-drawer-close]'))
    check(abs(before['y']-after['y'])<1 and after['bottom']<=page.viewport_size['height'],f'Close scrolled away: before={before}, after={after}')
    panel.locator('[data-mobile-drawer-close]').click()
    closed(page)
    return {'menu_metrics':metrics,'last_item_geometry':last_box,'close_before':before,'close_after':after}


def case_header(page):
    logout=page.get_by_role('button',name='Cerrar sesión',exact=True)
    expect(logout).to_be_visible()
    expect(logout).to_have_attribute('title','Cerrar sesión')
    metrics=page.locator('header').evaluate('el=>{const r=el.getBoundingClientRect();return {left:r.left,right:r.right,width:r.width,clientWidth:el.clientWidth,scrollWidth:el.scrollWidth}}')
    width=page.viewport_size['width']
    check(metrics['left']>=0 and metrics['right']<=width+1 and metrics['scrollWidth']<=metrics['clientWidth']+1,f'Header horizontal overflow: {metrics}, viewport={width}')
    controls=page.locator('header').evaluate('el=>Array.from(el.querySelectorAll("button,select,a[href]")).filter(e=>e.getClientRects().length).map(e=>{const r=e.getBoundingClientRect();return {label:e.getAttribute("aria-label")||e.textContent.trim(),x:r.x,right:r.right,y:r.y,bottom:r.bottom,width:r.width,height:r.height}})')
    for item in controls:
        check(item['x']>=-1 and item['right']<=width+1,f'Header control outside viewport: {item}')
        check(item['height']>=44,f'Header control target less than 44px high: {item}')
    # Hidden overflow on the real shell must not mask overlapping controls.
    for i,a in enumerate(controls):
        for b in controls[i+1:]:
            overlap=min(a['right'],b['right'])-max(a['x'],b['x'])
            vertical=min(a['bottom'],b['bottom'])-max(a['y'],b['y'])
            check(not(overlap>1 and vertical>1),f'Header controls overlap: {a} and {b}')
    logout.click()
    check(page.evaluate('window.__m1Signouts')==[{'callbackUrl':'/login'}],'Logout did not call stub signOut with /login')
    return {'header':metrics,'controls':controls,'logout_accessible_name':'Cerrar sesión','synthetic_name_length':page.evaluate('window.__m1User.name.length'),'signout_stub_calls':page.evaluate('window.__m1Signouts')}


def case_desktop(page):
    expect(hamburger(page)).not_to_be_visible()
    expect(page.locator('[data-mobile-drawer]')).to_have_count(0)
    expect(page.locator('[data-admin-sidebar-ssr]')).to_be_visible()
    check(page.evaluate('document.body.style.overflow')=='auto','Closed desktop changed overflow')
    # A stale state update above lg must settle closed without taking a lock.
    page.evaluate('window.__m1SetOpen(true)')
    page.wait_for_function('window.__m1IsOpen === false')
    expect(page.locator('[data-mobile-drawer]')).to_have_count(0)
    check(page.evaluate('document.body.style.overflow')=='auto','Desktop rejected open changed overflow')
    return {'hamburger_visible':False,'sidebar_visible':True,'stale_open_rejected':True,'body_overflow':'auto'}


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--repo',default=str(Path(__file__).resolve().parents[1]))
    parser.add_argument('--output-dir',default='/home/ubuntu/m1-work')
    args=parser.parse_args()
    repo=Path(args.repo).resolve()
    out=Path(args.output_dir).resolve(); out.mkdir(parents=True,exist_ok=True)
    log_path=out/'drawer-webkit.log'
    result_path=out/'drawer-webkit-results.json'
    report={'suite':'M1 real AdminSidebar + AdminHeader','started_at':dt.datetime.now(dt.timezone.utc).isoformat(),'repo':str(repo),'browser':'WebKit','results':[],'status':'ERROR','scope':{'actual_components':['AdminSidebar.tsx','AdminHeader.tsx','AdminSidebarContext.tsx','server/AdminSidebarMenu.tsx','presentation/AdminSidebarPlaceholder.tsx'],'synthetic_only':True,'live_staging':False,'network':'loopback-only; all other requests aborted','lazy':'controlled React.lazy/Suspense + real SSR menu fixture; no real lazy catalog/ACL test','data':'invented names, fixture@example.invalid, empty permissions/surface arrays','application_files_modified':False}}
    files=['components/admin/AdminSidebar.tsx','components/admin/AdminHeader.tsx','components/admin/AdminSidebarContext.tsx','components/admin/server/AdminSidebarMenu.tsx','app/globals.css','tailwind.config.ts','components/admin/mobile/admin-shell-mobile.css','components/admin/mobile/admin-content-mobile.css']
    before={name:(repo/name).read_bytes() for name in files if (repo/name).exists()}
    protected={str(p.relative_to(repo)):(p.stat().st_size,p.stat().st_mtime_ns) for folder in ('tests','scripts') for p in (repo/folder).rglob('*') if p.is_file() and p.resolve()!=Path(__file__).resolve()}
    with log_path.open('w',encoding='utf-8') as log_file:
        def log(message):
            print(message,flush=True); log_file.write(message+'\n'); log_file.flush()
        try:
            with tempfile.TemporaryDirectory(prefix='m1-drawer-') as temp:
                work=Path(temp)
                (work/'build.cjs').write_text(BUILD_JS,encoding='utf-8')
                (work/'fixture.tsx').write_text(FIXTURE_TSX.replace('__REPO__',str(repo)),encoding='utf-8')
                build=subprocess.run(['node',str(work/'build.cjs'),str(repo),str(work)],cwd=repo,text=True,capture_output=True,timeout=90)
                log(build.stdout); log(build.stderr)
                check(build.returncode==0,f'Harness build failed with exit code {build.returncode}')
                report['build']=json.loads((work/'build-manifest.json').read_text())
                report['source_files']=[{'path':str(repo/name),'bytes':len(content)} for name,content in before.items()]
                handler=functools.partial(HarnessServer,directory=str(work))
                server=http.server.ThreadingHTTPServer(('127.0.0.1',0),handler)
                thread=threading.Thread(target=server.serve_forever,daemon=True); thread.start()
                try:
                    with sync_playwright() as playwright:
                        browser=playwright.webkit.launch(headless=True)
                        report['browser_version']=browser.version
                        suite=Suite(browser,playwright,f'http://127.0.0.1:{server.server_port}',out,log)
                        mobile_viewports=[(390,844),(768,1024),(820,1180),(1023,1000)]
                        for viewport in mobile_viewports:
                            emulated=viewport==(390,844)
                            suite.run('mobile-accessibility-close',viewport,case_mobile_a11y,mobile=emulated)
                            suite.run('interior-does-not-close-backdrop-closes',viewport,case_interior_backdrop,mobile=emulated)
                            suite.run('escape-and-focus-return',viewport,case_escape,mobile=emulated)
                            for phase in ('collapsed','expanded','recollapsed'):
                                suite.run('tab-shift-tab-native-details-'+phase,viewport,case_details_trap,{'phase':phase},mobile=emulated)
                            for phase in ('pending','loaded','expanded'):
                                suite.run('tab-shift-tab-controlled-lazy-'+phase,viewport,case_lazy_trap,{'lazy':'1','phase':phase},mobile=emulated)
                            suite.run('long-menu-local-scroll-fixed-close',viewport,case_long_menu,{'long':'1'},mobile=emulated)
                        for initial in ('auto','hidden',''):
                            suite.run(f'overflow-restore-{initial or "empty"}',(390,844),overflow_case(initial),{'overflow':initial},mobile=True)
                        suite.run('closed-drawer-retains-external-lock',(390,844),case_closed_retains_lock,{'admin':'1'},mobile=True)
                        suite.run('resize-390-1023-1024-390',(390,844),case_resize,{'overflow':'auto'},mobile=True)
                        for viewport in [(390,844),(768,1024),(820,1180),(1023,1000),(1024,1000),(1440,1000)]:
                            suite.run('header-long-name-superadmin',viewport,case_header,{'admin':'1'},mobile=viewport==(390,844))
                            suite.run('header-long-name-user-preview',viewport,case_header,{'admin':'1','viewing':'1'},mobile=viewport==(390,844))
                        for viewport in [(768,1024),(820,1180)]:
                            suite.run('header-long-spaced-name-user-preview',viewport,case_header,{'admin':'1','viewing':'1','spaced':'1'})
                        for viewport in [(1024,1000),(1440,1000)]:
                            suite.run('desktop-and-lg-boundary',viewport,case_desktop,{'overflow':'auto'})
                        report['results']=suite.results
                        report['network_blocked_requests']=suite.blocked_requests
                        report['console_errors']=suite.console_errors
                        report['page_errors']=suite.page_errors
                        browser.close()
                finally:
                    server.shutdown();server.server_close();thread.join(timeout=5)
                changed=[name for name,content in before.items() if (repo/name).read_bytes()!=content]
                protected_changed=[name for name,stat in protected.items() if not (repo/name).exists() or ((repo/name).stat().st_size,(repo/name).stat().st_mtime_ns)!=stat]
                report['application_source_changes_during_run']=changed
                report['existing_test_script_changes_during_run']=protected_changed
                counts={status:sum(r['status']==status for r in report['results']) for status in ('PASS','FAIL')}
                report['summary']={'total':len(report['results']),'passed':counts['PASS'],'failed':counts['FAIL']}
                report['status']='PASS' if counts['FAIL']==0 and not changed and not protected_changed else 'FAIL'
                if changed or protected_changed:
                    log(f'Concurrent source/test changes detected: application={changed}, protected={protected_changed}; rebuild/re-run required.')
                log(f"SUMMARY {report['status']}: {counts['PASS']} PASS, {counts['FAIL']} FAIL / {len(report['results'])} tests")
        except Exception as error:
            report['harness_error']=f'{type(error).__name__}: {error}'
            report['traceback']=traceback.format_exc()
            log(report['traceback'])
        finally:
            report['finished_at']=dt.datetime.now(dt.timezone.utc).isoformat()
            report['log_path']=str(log_path)
            result_path.write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
            log(f'Results: {result_path}\nLog: {log_path}')
    return 0 if report['status']=='PASS' else 1


if __name__=='__main__':
    sys.exit(main())
