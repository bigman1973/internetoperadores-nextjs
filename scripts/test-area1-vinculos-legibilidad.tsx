import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import vm from 'node:vm'
import { renderToStaticMarkup } from 'react-dom/server'
import { createElement } from 'react'

// Regresión de presentación con componentes reales. No autoriza acciones ni
// reemplaza la prueba autenticada: no hay BD, HTTP, confirmaciones ni servicios.
const requireLocal = createRequire(import.meta.url)
const { transformSync } = createRequire(requireLocal.resolve('tsx/package.json'))('esbuild')
const root = resolve(new URL('..', import.meta.url).pathname)
const source = (path: string) => readFileSync(resolve(root, path), 'utf8')
let passed = 0
function check(name: string, callback: () => void) { callback(); passed++; console.log(`PASS ${name}`) }
function load(path: string, dependencies: Record<string, unknown>) {
  const code = transformSync(source(path), { loader: 'tsx', format: 'cjs', platform: 'node', target: 'es2022', jsx: 'automatic' }).code
  const module = { exports: {} as any }
  vm.runInNewContext(code, {
    module, exports: module.exports,
    require: (id: string) => {
      if (Object.hasOwn(dependencies, id)) return dependencies[id]
      if (id === 'react' || id === 'react/jsx-runtime') return requireLocal(id)
      throw new Error(`DEPENDENCIA_NO_PERMITIDA:${id}`)
    },
    process: { env: { VERCEL_ENV: 'preview' } },
    URL, Request, Headers,
    fetch: () => { throw new Error('HTTP_NO_PERMITIDO') },
  }, { filename: path })
  return module.exports.default
}
function descendants(element: any): any[] {
  if (!element || typeof element !== 'object') return []
  const children = element.props?.children
  return [element, ...(Array.isArray(children) ? children : [children]).flatMap(descendants)]
}
function luminance(hex: string) {
  const channels = hex.slice(1).match(/../g)!.map(v => parseInt(v, 16) / 255)
    .map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
  return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722
}

async function main() {
  const Panel = load('components/admin/CrmIspVinculosBloquePanel.tsx', {})
  const html = renderToStaticMarkup(createElement(Panel, { production: false, puedeConfirmar: false }))
  const reviewButton = html.match(/<button\b[^>]*>Revisar coincidencias<\/button>/)![0]
  check('el botón real declara color y fondo propios frente al color heredado de io-ui', () => {
    assert.match(reviewButton, /style="[^"]*color:#FFFFFF;[^"]*background-color:#2D2A26/)
    assert.match(source('components/io-ui/io-ui.css'), /\.io-ui button,\.io-ui select,\.io-ui input\{font:inherit;color:inherit\}/)
  })
  check('contraste de los colores explícitos superior a 7:1', () => {
    const ratio = (luminance('#FFFFFF') + 0.05) / (luminance('#2D2A26') + 0.05)
    assert.ok(ratio >= 7, `Contraste insuficiente: ${ratio}`)
    console.log(`Contraste calculado=${ratio.toFixed(2)}:1; no es medición de pantalla`)
  })
  check('tamaño táctil, ancho móvil y foco se conservan; SSR no confirma ni revisa', () => {
    assert.match(reviewButton, /min-h-11/)
    assert.match(reviewButton, /w-full/)
    assert.match(reviewButton, /sm:w-auto/)
    assert.match(reviewButton, /focus-visible:outline/)
    assert.doesNotMatch(html, /type="checkbox"|Se confirmaron/)
    assert.match(source('components/admin/CrmIspVinculosBloquePanel.tsx'), /method: 'GET'/)
    assert.match(source('components/admin/CrmIspVinculosBloquePanel.tsx'), /if \(!puedeConfirmar \|\| !simulacion\) return/)
  })
  check('el panel anidado anula los márgenes negativos y la altura mínima de io-ui', () => {
    const section = html.match(/<section\b[^>]*>/)![0]
    assert.match(section, /style="[^"]*margin:0;[^"]*min-height:0/)
    // El estilo inline vence las reglas comunes en móvil y ambos breakpoints.
    // Es una regresión de CSS/SSR, no una medición de geometría en el navegador.
    for (const path of ['components/io-ui/io-ui.css', 'components/io-ui/io-ui.extra.css']) {
      const css = source(path)
      assert.match(css, /\.io-ui\{margin:-12px -12px 0;min-height:70vh/)
      assert.match(css, /min-width:640px[^\n]*\.io-ui\{margin:-24px -24px 0/)
      assert.match(css, /min-width:1024px[^\n]*\.io-ui\{margin:-32px -32px 0/)
    }
  })
  const Page = load('app/admin/crm/isp/vinculos-bloque/page.tsx', {
    'next/link': { __esModule: true, default: 'FixtureLink' },
    'next/navigation': { notFound: () => { throw new Error('NO_AUTORIZADO') } },
    'next/headers': { headers: async () => new Headers() },
    '@/lib/prisma': { __esModule: true, default: Object.freeze({ synthetic: true }) },
    '@/lib/area4/live-admin': { requireArea4Owner: async () => ({ ok: false }) },
    '@/lib/area4/crm-vinculos-review': { requireArea4VinculosReview: async () => ({ ok: true }) },
    '@/lib/area4/crm-vinculos-production': { area4VinculosBloqueProductionEnabled: () => false },
    '@/lib/area4/crm-staging-import': { area4CrmStagingImportEnabled: () => true },
    '@/components/io-ui/kit': { IoShell: 'FixtureShell' },
    '@/components/admin/CrmIspVinculosBloquePanel': { __esModule: true, default: 'FixturePanel' },
    '@/components/admin/CrmIspRevisionVinculos': { __esModule: true, default: 'FixtureReview' },
  })
  const tree = await Page()
  const all = descendants(tree)
  check('la cabecera propia tiene flujo de rejilla y h1 legible, sin selector global header', () => {
    const heading = all.find(e => e.props?.className === 'area1-vinculos-heading')
    assert.equal(heading.type, 'div')
    assert.equal(heading.props.style.display, 'grid')
    assert.equal(heading.props.style.gap, 8)
    assert.equal(all.some(e => e.type === 'header'), false)
    const title = descendants(heading).find(e => e.type === 'h1')
    assert.equal(title.props.style.fontSize, 26)
    assert.equal(title.props.style.fontWeight, 700)
    assert.equal(title.props.children, 'Revisar vínculos de clientes')
  })
  check('conserva el enlace CRM y la consulta sin permiso de confirmar', () => {
    assert.equal(all.find(e => e.type === 'FixtureLink').props.href, '/admin/crm')
    assert.equal(all.find(e => e.type === 'FixturePanel').props.puedeConfirmar, false)
    assert.equal(all.filter(e => e.type === 'FixtureReview').length, 1)
  })
  console.log(`${passed}/${passed} PASS · estilos propios; sin BD, red ni acciones. Móvil y aceptación real siguen pendientes.`)
}
main().catch(error => { console.error(error); process.exitCode = 1 })
