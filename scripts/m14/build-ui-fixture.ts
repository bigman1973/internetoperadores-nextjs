/**
 * UI sintética local: no inicia Next, no carga .env, sesión, API ni base de datos.
 * Ejecutar: node node_modules/tsx/dist/cli.mjs scripts/m14/build-ui-fixture.ts
 * --build-only construye y limpia; por defecto sirve 127.0.0.1:4174 durante 15 min.
 * Todos los archivos generados viven en un mkdtemp fuera del repositorio.
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve, sep } from 'node:path'

const root = resolve(__dirname, '../..')
const requireFromRepo = createRequire(join(root, 'package.json'))
// esbuild es transitivo de tsx: no se añade una dependencia directa.
const esbuild = createRequire(requireFromRepo.resolve('tsx/package.json'))('esbuild') as {
  build: (options: Record<string, unknown>) => Promise<{ metafile: { inputs: Record<string, unknown> } }>
}
const fixture = mkdtempSync(join(tmpdir(), 'm14-ui-'))
assert(fixture !== root && !fixture.startsWith(`${root}${sep}`), 'La fixture debe estar fuera del repo')
const generated = (name: string, content: string) => writeFileSync(join(fixture, name), content, { mode: 0o600 })
const source = (path: string) => JSON.stringify(join(root, path))
const fontCss: string[] = []

// next/font/local requiere un transformador de build, no un runtime de Next.
// Este adaptador compila exclusivamente su metadata real a @font-face locales;
// no sustituye ningún componente ni copia su UI. Las fuentes son las del repo.
const localFontsPlugin = {
  name: 'm14-compilar-fuentes-locales',
  setup(build: any) {
    build.onLoad({ filter: /[/\\]components[/\\]io-ui[/\\]fonts\.ts$/ }, (args: { path: string }) => {
      const ts = requireFromRepo('typescript') as typeof import('typescript')
      const text = readFileSync(args.path, 'utf8')
      const tree = ts.createSourceFile(args.path, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
      const edits: { start: number; end: number; replacement: string }[] = []
      tree.forEachChild(node => {
        if (ts.isImportDeclaration(node) && (node.moduleSpecifier as import('typescript').StringLiteral).text === 'next/font/local') {
          edits.push({ start: node.getStart(tree), end: node.end, replacement: '' })
        }
      })
      const visit = (node: import('typescript').Node) => {
        if (ts.isCallExpression(node) && node.expression.getText(tree) === 'localFont') {
          const object = node.arguments[0]
          assert(object && ts.isObjectLiteralExpression(object), 'Metadata de fuente no reconocida')
          const options: { variable?: string; display?: string; src: { path: string; weight?: string; style?: string }[] } = { src: [] }
          for (const prop of object.properties) {
            assert(ts.isPropertyAssignment(prop), 'Metadata de fuente no literal')
            const key = prop.name.getText(tree)
            if (key === 'variable' || key === 'display') {
              assert(ts.isStringLiteral(prop.initializer))
              options[key] = prop.initializer.text
            } else if (key === 'src') {
              assert(ts.isArrayLiteralExpression(prop.initializer))
              for (const element of prop.initializer.elements) {
                assert(ts.isObjectLiteralExpression(element))
                const item: Record<string, string> = {}
                for (const entry of element.properties) {
                  assert(ts.isPropertyAssignment(entry) && ts.isStringLiteral(entry.initializer))
                  item[entry.name.getText(tree)] = entry.initializer.text
                }
                assert(item.path && !item.path.includes('..'))
                options.src.push(item as { path: string; weight?: string; style?: string })
              }
            }
          }
          assert(options.variable && options.src.length)
          const className = `m14-font-${options.variable.replace(/[^a-zA-Z0-9_-]/g, '')}`
          const family = `M14 ${options.variable}`
          mkdirSync(join(fixture, 'fonts'), { recursive: true })
          for (const item of options.src) {
            const original = resolve(dirname(args.path), item.path)
            const filename = item.path.split('/').at(-1)!
            copyFileSync(original, join(fixture, 'fonts', filename))
            fontCss.push(`@font-face{font-family:'${family}';src:url('/fonts/${filename}') format('woff2');font-weight:${item.weight || '400'};font-style:${item.style || 'normal'};font-display:${options.display || 'swap'}}`)
          }
          fontCss.push(`.${className}{${options.variable}:'${family}'}`)
          edits.push({ start: node.getStart(tree), end: node.end, replacement: JSON.stringify({ variable: className }) })
        }
        ts.forEachChild(node, visit)
      }
      visit(tree)
      let contents = text
      for (const edit of edits.sort((a, b) => b.start - a.start)) contents = contents.slice(0, edit.start) + edit.replacement + contents.slice(edit.end)
      return { contents, loader: 'ts', resolveDir: dirname(args.path) }
    })
  },
}

const loginStubsPlugin = {
  name: 'm14-login-sin-autenticacion',
  setup(build: any) {
    build.onResolve({ filter: /^(next\/navigation|next-auth\/react)$/ }, (args: { path: string }) => ({ path: args.path, namespace: 'm14-login-stub' }))
    build.onLoad({ filter: /.*/, namespace: 'm14-login-stub' }, (args: { path: string }) => ({
      loader: 'js',
      contents: args.path === 'next/navigation'
        ? `export function useSearchParams(){return new URLSearchParams(window.location.search)}
           export function useRouter(){return {push(){throw Error('M14_NAVEGACION_REAL_BLOQUEADA')},replace(){throw Error('M14_NAVEGACION_REAL_BLOQUEADA')}}}`
        : `export async function signIn(){throw Error('M14_AUTH_REAL_BLOQUEADA')}`,
    }))
  },
}

const commonOptions = {
  absWorkingDir: root,
  bundle: true,
  jsx: 'automatic',
  tsconfig: join(root, 'tsconfig.json'),
  nodePaths: [join(root, 'node_modules')],
  metafile: true,
  logLevel: 'warning',
  define: { 'process.env.NODE_ENV': '"production"' },
}

function assertNoNativeIo(inputs: Record<string, unknown>) {
  for (const path of Object.keys(inputs)) {
    if (path === 'm14-login-stub:next-auth/react') continue
    assert(!/(?:@prisma|[/\\]prisma[/\\]|dashboard-server|dashboard-readers\.(?:ts|js)|next-auth[/\\]|[/\\]dotenv[/\\]|[/\\](?:pg|undici)[/\\])/.test(path), `Dependencia IO no permitida: ${path}`)
  }
}

function html(title: string, body: string, interactive = false) {
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title><link rel="icon" href="data:,"><link rel="stylesheet" href="/fixture.css"></head><body><div data-m14-fixture="synthetic-local" data-m14-mode="${interactive ? 'interactivo-sin-auth' : 'estatico-sin-auth'}">${body}</div>${interactive ? '<script src="/login.js" defer></script>' : ''}</body></html>`
}

async function buildFixture() {
  generated('login-entry.tsx', `import React from 'react';
import {createRoot} from 'react-dom/client';
import LoginPage from ${source('app/login/page.tsx')};
createRoot(document.getElementById('login-root')!).render(<LoginPage/>);
`)
  const login = await esbuild.build({ ...commonOptions, entryPoints: [join(fixture, 'login-entry.tsx')], outfile: join(fixture, 'login.js'), platform: 'browser', format: 'iife', plugins: [loginStubsPlugin] })
  assertNoNativeIo(login.metafile.inputs)

  generated('static-entry.tsx', `import React from 'react';
import assert from 'node:assert/strict';
import {renderToStaticMarkup} from 'react-dom/server';
import {DashboardView} from ${source('components/admin/dashboard/DashboardView.tsx')};
import AdminSidebarMenu from ${source('components/admin/server/AdminSidebarMenu.tsx')};
import {loadDashboardModel,dashboardPreview} from ${source('lib/area4/dashboard-model.ts')};
import {AREA4_DRAXTON_TECHNICAL_MENU,area4SectionByKey,area4RegisteredSurface} from ${source('lib/area4/section-registry.ts')};
import {filterAuthorizedSidebarNavigation,sidebarAuthorizedHomeItems} from ${source('components/admin/sidebar-navigation.ts')};
import {hasAccess} from ${source('components/admin/sidebar-access-evaluator.ts')};
export async function renderFixture(){
  // Lectores vacíos que fallan localmente: nunca se ejecuta IO nativo.
  const unavailable=async()=>{throw Error('M14_FUENTE_SINTETICA_NO_DISPONIBLE')};
  const base=await loadDashboardModel({principal:{id:900001,rol:'VENTAS',activo:true,roles:[]},name:'Persona sintética M14',profile:'Comercial',owner:false,acting:false,now:new Date('2026-11-25T11:00:00Z'),canRead:()=>false},{finance:unavailable,clients:unavailable,contracts:unavailable,crm:unavailable,rentabilidad:unavailable});
  const model=dashboardPreview(base,'comercial');
  assert(model.kpis.length>0 && model.kpis.every(k=>k.value==='sin dato'&&!k.href));
  assert(model.columns.flat().every(b=>b.state==='unavailable'&&!b.href&&!b.rows&&!b.points));
  const grants=AREA4_DRAXTON_TECHNICAL_MENU.map(item=>({codigo:area4SectionByKey(item.section)!.areaCode,lectura:true,escritura:false}));
  const navigation=filterAuthorizedSidebarNavigation('staging',section=>hasAccess({section,effectiveRole:'VISOR',isSuperAdmin:false,isArea4Owner:false,isViewingAs:false,isViewingAsUser:false,viewAsRole:null,userRoles:[],viewingUser:null,permisosGranulares:grants,tienePermisosGranulares:true}),true,'historico',href=>area4RegisteredSurface(href,'page')?.baseline===true);
  const links=sidebarAuthorizedHomeItems(navigation);
  const expected=AREA4_DRAXTON_TECHNICAL_MENU.map(item=>item.href).sort();
  assert.deepEqual(links.map(item=>item.href).sort(),expected);
  const menu=renderToStaticMarkup(<AdminSidebarMenu navigation={navigation} user={{name:'Técnico sintético M14',email:'m14-tecnico@example.invalid',role:'VISOR'}} financeEnvironment="staging" restricted homePath={links[0]!.href}/>);
  const dashboard=renderToStaticMarkup(<DashboardView model={model}/>);
  return {menu,dashboard,expectedTechnicalLinks:expected,kpiCount:model.kpis.length,blockCount:model.columns.flat().length};
}
`)
  const statics = await esbuild.build({ ...commonOptions, entryPoints: [join(fixture, 'static-entry.tsx')], outfile: join(fixture, 'static.cjs'), platform: 'node', target: 'node22', format: 'cjs', plugins: [localFontsPlugin] })
  assertNoNativeIo(statics.metafile.inputs)
  const views = await requireFromRepo(join(fixture, 'static.cjs')).renderFixture() as { menu: string; dashboard: string; expectedTechnicalLinks: string[]; kpiCount: number; blockCount: number }
  generated('login.html', html('Login sintético local M14', '<div id="login-root"></div>', true))
  const label = '<p data-m14-static-label class="bg-gray-100 px-6 py-3 text-sm text-gray-700">Fixture sintética local · render estático · sin autenticación · sin datos reales</p>'
  generated('menu.html', html('Menú técnico sintético local M14', label + views.menu))
  // IoShell compensa con márgenes negativos el padding de app/admin/layout.tsx.
  // Conservamos ese contexto de espaciado, no su shell autenticado ni su sidebar.
  generated('dashboard.html', html('Dashboard preview sintético local M14', label + `<div data-m14-layout-context class="min-w-0 px-3 py-4 sm:p-6 lg:p-8">${views.dashboard}</div>`))

  // Compilador y configuración Tailwind reales; input y output nunca se escriben en repo.
  generated('tailwind-input.css', readFileSync(join(root, 'app/globals.css'), 'utf8'))
  execFileSync('pnpm', ['exec', 'tailwindcss', '--config', join(root, 'tailwind.config.ts'), '--input', join(fixture, 'tailwind-input.css'), '--output', join(fixture, 'tailwind.css'), '--content', [join(root, 'app/login/page.tsx'), join(root, 'components/admin/server/AdminSidebarMenu.tsx'), join(root, 'components/admin/dashboard/DashboardView.tsx'), join(fixture, 'menu.html'), join(fixture, 'dashboard.html')].join(','), '--minify'], {
    cwd: root,
    timeout: 120_000,
    stdio: ['ignore', 'ignore', 'pipe'],
    // Evita que pnpm/Browserslist intenten buscar actualizaciones por red.
    env: { PATH: process.env.PATH, HOME: tmpdir(), NODE_ENV: 'test', CI: '1', BROWSERSLIST_IGNORE_OLD_DATA: 'true', npm_config_offline: 'true', pnpm_config_verify_deps_before_run: 'false', npm_config_verify_deps_before_run: 'false' },
  })
  const dashboardCss = readFileSync(join(fixture, 'static.css'), 'utf8')
  assert(!/@import\s+(?:url\()?['"]?https?:/i.test(dashboardCss), 'CSS remoto no permitido')
  generated('fixture.css', [readFileSync(join(fixture, 'tailwind.css'), 'utf8'), fontCss.join('\n'), dashboardCss].join('\n'))
  // globals.css referencia esta fuente real además de las de io-ui.
  const globalFont = join(root, 'public/fonts/RobotoLatin-VF.woff2')
  assert(existsSync(globalFont), 'Falta la fuente local de globals.css')
  copyFileSync(globalFont, join(fixture, 'fonts/RobotoLatin-VF.woff2'))
  generated('manifest.json', JSON.stringify({ schema: 'io.m14.ui.synthetic-local.v1', noAuth: true, noNativeIo: true, loginInteractive: true, dashboardStatic: true, menuStatic: true, ...{ expectedTechnicalLinks: views.expectedTechnicalLinks, kpiCount: views.kpiCount, blockCount: views.blockCount } }, null, 2))
  console.log(`[M14 UI] Construida fuera del repo: ${fixture}; login interactivo; menú/dashboard estáticos; ${views.expectedTechnicalLinks.length} enlaces técnicos; ${views.kpiCount} KPIs sin dato; ${views.blockCount} bloques preview.`)
}

async function main() {
  await buildFixture()
  if (process.argv.includes('--build-only')) {
    rmSync(fixture, { recursive: true, force: true })
    console.log('[M14 UI] Build verificado; fixture temporal eliminada.')
    return
  }
  const routes = new Map<string, string>([
    ['/', 'login.html'], ['/login', 'login.html'], ['/menu/tecnico', 'menu.html'], ['/dashboard/preview', 'dashboard.html'],
    ['/login.js', 'login.js'], ['/fixture.css', 'fixture.css'], ['/manifest.json', 'manifest.json'],
    ...['RobotoLatin.woff2', 'RobotoCondensedLatin.woff2', 'RobotoMonoLatin.woff2', 'RobotoLatin-VF.woff2'].map(name => [`/fonts/${name}`, `fonts/${name}`] as [string, string]),
  ])
  const server = createServer((req, res) => {
    const host = req.headers.host
    if (!['127.0.0.1:4174', 'localhost:4174'].includes(host || '') || !['GET', 'HEAD'].includes(req.method || '')) {
      res.writeHead(403); res.end('M14_REQUEST_BLOQUEADA'); return
    }
    const pathname = new URL(req.url || '/', 'http://127.0.0.1:4174').pathname
    const filename = routes.get(pathname)
    if (!filename && pathname !== '/healthz') { res.writeHead(404); res.end('M14_RUTA_NO_DISPONIBLE'); return }
    const type = pathname === '/healthz' || filename?.endsWith('.json') ? 'application/json' : filename?.endsWith('.js') ? 'text/javascript' : filename?.endsWith('.css') ? 'text/css' : filename?.endsWith('.woff2') ? 'font/woff2' : 'text/html'
    res.writeHead(200, {
      'Content-Type': `${type}${type === 'font/woff2' ? '' : '; charset=utf-8'}`,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data:; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'",
      'Referrer-Policy': 'no-referrer',
    })
    res.end(req.method === 'HEAD' ? undefined : pathname === '/healthz' ? '{"status":"ready","syntheticLocal":true}' : readFileSync(join(fixture, filename!)))
  })
  let closing = false
  const cleanup = () => rmSync(fixture, { recursive: true, force: true })
  const stop = () => {
    if (closing) return
    closing = true
    clearTimeout(expiry)
    server.close(() => { cleanup(); console.log('[M14 UI] Servidor detenido; fixture temporal eliminada.') })
    server.closeAllConnections()
  }
  const expiry = setTimeout(stop, 15 * 60_000)
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
  process.once('exit', cleanup)
  server.on('error', error => { clearTimeout(expiry); cleanup(); console.error('[M14 UI] No se pudo iniciar el servidor:', error.message); process.exitCode = 1 })
  server.listen(4174, '127.0.0.1', () => console.log('[M14 UI] Ready http://127.0.0.1:4174/healthz · TTL 15 min · sin auth/DB/red externa'))
}
main().catch(error => { rmSync(fixture, { recursive: true, force: true }); console.error('[M14 UI] Build fallido:', error); process.exitCode = 1 })
