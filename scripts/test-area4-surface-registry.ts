import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join, relative, dirname } from 'node:path'
import test from 'node:test'
import {
  AREA4_DRAXTON_TECHNICAL_MENU,
  AREA4_GROUPED_MENU,
  AREA4_MENU_GROUPS,
  AREA4_SECTION_REGISTRY,
  area4RegisteredSurface,
  area4RegisteredSurfaceArea,
  area4RegisteredSurfacePaths,
  area4SectionByKey,
} from '../lib/area4/section-registry'
import { area4CommandBodyLimit, area4RequestCapabilities } from '../lib/area4/request-policy'
import * as registryOwnPdf from '../lib/area4/section-registry'
import * as ownPdfContract from '../lib/area4/draxton-page-contract'
import * as ownPdfVm from 'node:vm'
import * as ownPdfTs from 'typescript'
import { execFileSync as ownPdfExecFileSync } from 'node:child_process'
import { ESTADO_PANEL_SECTIONS } from '../lib/estado-panel/registry'
import { createHash as ownPdfCreateHash } from 'node:crypto'
import { gunzipSync as ownPdfGunzip } from 'node:zlib'

const root = process.cwd()

function files(directory: string, name: RegExp): string[] {
  const absolute = join(root, directory)
  const walk = (current: string): string[] => readdirSync(current, { withFileTypes: true }).flatMap(entry => {
    const next = join(current, entry.name)
    if (entry.isDirectory()) return walk(next)
    return name.test(entry.name) ? [next] : []
  })
  return walk(absolute)
}

function surfacePaths(directory: string, name: RegExp, prefix: string): string[] {
  return files(directory, name).map(file => {
    const nested = relative(join(root, directory), dirname(file)).replaceAll('\\', '/')
    return nested ? `${prefix}/${nested}` : prefix
  }).sort()
}

function matchesRegisteredPage(path: string, pattern: string): boolean {
  const expected = pattern.split('/').filter(Boolean)
  const received = path.split('/').filter(Boolean)
  return expected.length === received.length && expected.every((segment, index) => /^\[[^/]+\]$/.test(segment) || segment === received[index])
}

function leaves(): Array<{ name: string; href: string; section: string }> {
  return AREA4_MENU_GROUPS.flatMap(group => AREA4_GROUPED_MENU[group].flatMap(item => [item, ...(item.subitems || [])]))
}

test('cada página y API del panel, portal y peticiones propias figura exactamente una vez', () => {
  const discoveredPages = [
    ...surfacePaths('app/admin', /^page\.(?:tsx?|jsx?)$/, '/admin'),
    ...surfacePaths('app/empleado', /^page\.(?:tsx?|jsx?)$/, '/empleado'),
    ...surfacePaths('app/peticiones', /^page\.(?:tsx?|jsx?)$/, '/peticiones'),
  ].sort()
  const discoveredApis = [
    ...surfacePaths('app/api/admin', /^route\.(?:tsx?|jsx?)$/, '/api/admin'),
    ...surfacePaths('app/api/empleado', /^route\.(?:tsx?|jsx?)$/, '/api/empleado'),
    ...surfacePaths('app/api/peticiones', /^route\.(?:tsx?|jsx?)$/, '/api/peticiones'),
  ].sort()
  // Sin Set: una ruta duplicada también debe hacer fallar esta prueba.
  assert.deepEqual([...area4RegisteredSurfacePaths('page')].sort(), discoveredPages)
  assert.deepEqual([...area4RegisteredSurfacePaths('api')].sort(), discoveredApis)
  const keys = AREA4_SECTION_REGISTRY.map(section => section.key)
  assert.equal(new Set(keys).size, keys.length, 'las claves de sección también son únicas')
})

test('el resolvedor obtiene el área específica de cada superficie y prioriza literales sobre fichas', () => {
  for (const section of AREA4_SECTION_REGISTRY) {
    for (const surface of section.surfaces) {
      const concretePath = surface.path.replace(/\[[^/]+\]/g, '123')
      assert.equal(area4RegisteredSurfaceArea(concretePath, surface.kind), section.areaCode, concretePath)
    }
  }
  assert.equal(area4RegisteredSurfaceArea('/admin/empleados/nominas', 'page'), 'admin.empleados.nominas')
  assert.equal(area4RegisteredSurfaceArea('/admin/empleados/123', 'page'), 'admin.empleados')
  assert.equal(area4RegisteredSurfaceArea('/api/admin/no-existe', 'api'), null)
  assert.equal(area4RegisteredSurfaceArea('/admin/rentabilidad', 'api'), null)
})

test('CRM, Rentabilidad y Subida de precios incorporan las superficies reales de staging', () => {
  const expected: Array<[string, 'page' | 'api', string]> = [
    ['/admin/crm/isp', 'page', 'admin.crm'],
    ['/api/admin/crm/isp/importar', 'api', 'admin.crm'],
    ['/api/admin/crm/isp/vinculos', 'api', 'admin.crm'],
    ['/admin/crm/pipelines', 'page', 'admin.crm'],
    ['/api/admin/crm/pipelines', 'api', 'admin.crm'],
    ['/api/admin/crm/pipelines/123', 'api', 'admin.crm'],
    ['/api/admin/crm/pipelines/123/negocios', 'api', 'admin.crm'],
    ['/api/admin/crm/pipelines/buscar', 'api', 'admin.crm'],
    ['/api/admin/crm/pipelines/negocios/123', 'api', 'admin.crm'],
    ['/api/admin/crm/leads/soluciones/123', 'api', 'admin.crm'],
    ['/admin/crm/contactos', 'page', 'admin.crm.contactos'],
    ['/api/admin/crm/contactos/123/actividades', 'api', 'admin.crm.contactos'],
    ['/admin/crm/empresas', 'page', 'admin.crm.empresas'],
    ['/api/admin/crm/empresas/sync', 'api', 'admin.crm.empresas'],
    ['/admin/crm/listas', 'page', 'admin.crm.listas'],
    ['/admin/crm/partners', 'page', 'admin.crm.partners'],
    ['/admin/rentabilidad', 'page', 'admin.rentabilidad'],
    ['/api/admin/rentabilidad', 'api', 'admin.rentabilidad'],
    ['/api/admin/rentabilidad/exceptions', 'api', 'admin.rentabilidad'],
    ['/api/admin/rentabilidad/external-costs', 'api', 'admin.rentabilidad'],
    ['/api/admin/rentabilidad/recalculate', 'api', 'admin.rentabilidad'],
    ['/api/admin/rentabilidad/rules', 'api', 'admin.rentabilidad'],
    ['/api/admin/rentabilidad/sync', 'api', 'admin.rentabilidad'],
    ['/admin/subida-precios', 'page', 'admin.subida_precios'],
    ['/api/admin/subida-precios/dataset', 'api', 'admin.subida_precios'],
    ['/api/admin/subida-precios/escenarios', 'api', 'admin.subida_precios'],
    ['/api/admin/subida-precios/escenarios/123', 'api', 'admin.subida_precios'],
    ['/api/admin/subida-precios/escenarios/123/aprobar', 'api', 'admin.subida_precios'],
    ['/api/admin/subida-precios/escenarios/123/export', 'api', 'admin.subida_precios'],
    ['/api/admin/subida-precios/tipo-cliente', 'api', 'admin.subida_precios'],
    ['/admin/sistemas', 'page', 'admin.sistemas'],
    ['/api/admin/sistemas/servicios', 'api', 'admin.sistemas'],
    ['/api/admin/sistemas/estado-vivo', 'api', 'admin.sistemas'],
    ['/api/admin/sistemas/costes', 'api', 'admin.sistemas'],
    ['/api/admin/sistemas/incidencias', 'api', 'admin.sistemas'],
    ['/api/admin/sistemas/tasas', 'api', 'admin.sistemas'],
    ['/admin/finanzas/impuestos', 'page', 'admin.finanzas.impuestos'],
    ['/api/admin/finanzas/impuestos', 'api', 'admin.finanzas.impuestos'],
    ['/api/admin/finanzas/impuestos/presentados', 'api', 'admin.finanzas.impuestos'],
    ['/admin/finanzas/presupuesto', 'page', 'admin.finanzas.presupuesto'],
    ['/api/admin/finanzas/presupuesto/versiones', 'api', 'admin.finanzas.presupuesto'],
    ['/api/admin/finanzas/presupuesto/versiones/123', 'api', 'admin.finanzas.presupuesto'],
    ['/api/admin/finanzas/presupuesto/versiones/123/lineas', 'api', 'admin.finanzas.presupuesto'],
    ['/api/admin/finanzas/presupuesto/versiones/123/aprobar', 'api', 'admin.finanzas.presupuesto'],
    ['/api/admin/finanzas/presupuesto/versiones/123/seguimiento', 'api', 'admin.finanzas.presupuesto'],
  ]
  for (const [path, kind, area] of expected) assert.equal(area4RegisteredSurfaceArea(path, kind), area, path)
  // La rentabilidad financiera anterior no se reclasifica como el nuevo módulo aislado.
  assert.equal(area4RegisteredSurfaceArea('/api/admin/finanzas/rentabilidad', 'api'), 'admin.finanzas')
})

test('la API de estimación de instalaciones conserva el contrato Stage de imputaciones, sin baseline ni permisos nuevos', () => {
  const path = '/api/admin/rentabilidad/imputaciones/instalaciones'
  const parent = area4RegisteredSurface('/api/admin/rentabilidad/imputaciones', 'api')!
  const match = area4RegisteredSurface(path, 'api')!
  assert.ok(match)
  assert.equal(match.section, parent.section)
  assert.equal(match.section.areaCode, 'admin.rentabilidad')
  assert.equal(match.baseline, false)
  assert.equal(match.surface.baselineDescriptor, undefined)
  assert.deepEqual(match.surface, { ...parent.surface, path })
  assert.deepEqual(match.surface.actions, ['V', 'E', 'C'])
  assert.deepEqual(match.surface.availability, { stagingOnly: true })
  assert.equal(area4RegisteredSurfacePaths('api').filter(candidate => candidate === path).length, 1)
  assert.equal(area4CommandBodyLimit(path, 'POST'), 65536)
  assert.deepEqual(area4RequestCapabilities({ path, method: 'GET' }), ['lectura'])
  assert.deepEqual(area4RequestCapabilities({ path, method: 'POST', action: 'SIMULAR' }), ['lectura', 'escritura'])
  assert.deepEqual(area4RequestCapabilities({ path, method: 'POST', action: 'GUARDAR' }), ['lectura', 'escritura', 'confirmar'])
  assert.equal(area4RegisteredSurface(`${path}/no-existe`, 'api'), null)
})

test('la guardia global de páginas/APIs usa el registro y evalúa V/E/C/X antes de high-risk', () => {
  const middleware = readFileSync(join(root, 'proxy.js'), 'utf8')
  const start = middleware.indexOf('async function area4RegisteredAdminApiBoundary(request, permissionDatabase)')
  const end = middleware.indexOf('export async function proxy(request)')
  assert.ok(start >= 0 && end > start, 'la guardia global debe existir')
  const boundary = middleware.slice(start, end)
  assert.match(boundary, /pathname === '\/admin' \|\| pathname\.startsWith\('\/admin\/'\)/)
  assert.match(boundary, /pathname\.startsWith\('\/api\/admin\/'\)/)
  assert.match(boundary, /area4RegisteredSurfaceArea\(pathname, isApi \? 'api' : 'page'\)/)
  assert.match(boundary, /if \(!codigoArea\).*Superficie administrativa no registrada/)
  assert.match(boundary, /isArea4OwnerOnlyArea\(codigoArea\)/)
  assert.match(boundary, /area4CanReadOwnPermissionSnapshot/)
  assert.match(boundary, /effectiveId: userId/)
  assert.match(boundary, /if \(!marker\?\.permisosArea4Vivos\) return surfaceMatch\.baseline \? null : privateBoundary/)
  assert.match(boundary, /isArea4MissingAdoptionColumn\(error\)/)
  assert.doesNotMatch(boundary, /includes\('permisos_area4_vivos'\)/)
  assert.ok(boundary.indexOf('if (!surfaceMatch.baseline)') < boundary.indexOf('let marker;'), 'las superficies nuevas se cierran antes de leer el marcador o admitir compatibilidad')
  assert.match(boundary, /readArea4SurfaceAccessUser\(prisma, userId\)/)
  assert.match(boundary, /validateArea4NewSurfaceConsent\(prisma, surfaceUser, surfaceMatch, capability/)
  assert.ok(boundary.indexOf('isArea4OwnerOnlyArea(codigoArea)') < boundary.indexOf('if (!marker?.permisosArea4Vivos)'), 'las áreas de control se protegen incluso antes de adopción')
  assert.match(boundary, /area4RequestCapabilities/)
  assert.match(boundary, /for \(const capability of capabilities\)/)
  assert.match(boundary, /evaluateArea4Capability\(\{ principal: user, grants, codigoArea, capability, isImpersonating, permissionsAdopted: true,[\s\S]*newSurfaceConsent: consent, requireExactGrant: !surfaceMatch\.baseline/)
  assert.match(boundary, /area4FinanceModuleAllows\(\{ principal, codigoArea, capability, isImpersonating \}\)/)
  assert.ok(boundary.indexOf('area4FinanceModuleAllows') < boundary.indexOf('if (!marker?.permisosArea4Vivos)'), 'las restricciones E preceden a la compatibilidad pre-migración')
  assert.match(boundary, /if \(pathname === '\/api\/admin\/actuar-como'\) return null/)
  assert.doesNotMatch(boundary, /pathname\.startsWith\('\/api\/admin\/finanzas/)
  const dispatch = middleware.slice(end)
  const area4Call = dispatch.indexOf('await area4RegisteredAdminApiBoundary(request, permissionDatabase)')
  const highRiskCall = dispatch.indexOf('await highRiskApiBoundary(request, permissionDatabase)')
  assert.ok(area4Call >= 0 && highRiskCall > area4Call, 'Área 4 debe evaluarse antes de high-risk')
  assert.match(dispatch, /if \(area4RegisteredDenied\) return area4RegisteredDenied/)
})

test('el menú conserva siete grupos y solo enlaza páginas existentes sin ampliar permisos', () => {
  assert.deepEqual(Object.keys(AREA4_GROUPED_MENU), [...AREA4_MENU_GROUPS])
  for (const item of leaves()) {
    const section = area4SectionByKey(item.section)
    assert.ok(section, `${item.name} referencia una sección inexistente: ${item.section}`)
    const href = item.href.split('?')[0]
    const registered = area4RegisteredSurfacePaths('page').some(pattern => matchesRegisteredPage(href, pattern))
    assert.ok(registered, `${item.name} cambia o inventa la URL ${item.href}`)
    // Una variante CRM por query y las normas de la página [norma] tienen áreas
    // ya existentes distintas del patrón físico compartido; no duplicamos páginas.
    if (item.section === 'crm.particulares' || item.section === 'certificaciones.iso_27001' || item.section === 'certificaciones.tisax') continue
    assert.equal(area4RegisteredSurfaceArea(href, 'page'), section.areaCode, item.name)
  }
})

test('Finanzas agrupadas usa Conciliar y Para pedir sin duplicar flujos heredados', () => {
  const finance = AREA4_GROUPED_MENU.Finanzas.flatMap(item => [item, ...(item.subitems || [])])
  const hrefs = finance.map(item => item.href)
  assert.ok(hrefs.includes('/admin/finanzas/conciliar'))
  assert.ok(hrefs.includes('/admin/finanzas/para-pedir'))
  assert.ok(hrefs.includes('/admin/rentabilidad'))
  assert.ok(!hrefs.includes('/admin/finanzas/modo-facil'))
  assert.ok(!hrefs.includes('/admin/finanzas/conciliacion'))
  assert.ok(!hrefs.includes('/admin/finanzas/conciliacion-v2'))
})

test('las ocho áreas técnicas tienen enlaces concretos y no incluyen roots ni Proyectos singulares', () => {
  const expected = ['actualizaciones', 'contrato_guardias', 'informes', 'kpis', 'organigrama', 'personal', 'proyectos', 'seguimiento']
  const actual = AREA4_DRAXTON_TECHNICAL_MENU.map(item => {
    const section = area4SectionByKey(item.section)
    assert.ok(section)
    assert.equal(area4RegisteredSurfaceArea(item.href, 'page'), section.areaCode, item.href)
    assert.ok(section.surfaces.some(surface => surface.kind === 'api'), `${section.key} carece de API registrada`)
    return section.areaCode.split('.').at(-1)
  }).sort()
  assert.deepEqual(actual, expected.sort())
  assert.equal(area4RegisteredSurfaceArea('/admin/clientes/ggcc/draxton/proyectos-singulares', 'page'), 'admin.clientes.ggcc.draxton.proyectos_singulares')
})

test('las peticiones propias nunca se confunden con la lista administrativa', () => {
  assert.equal(area4RegisteredSurfaceArea('/peticiones', 'page'), 'empleado.peticiones')
  assert.equal(area4RegisteredSurfaceArea('/api/peticiones', 'api'), 'empleado.peticiones')
  assert.equal(area4RegisteredSurfaceArea('/admin/peticiones', 'page'), 'admin.peticiones')
  assert.equal(area4RegisteredSurfaceArea('/api/admin/peticiones', 'api'), 'admin.peticiones')
})

test('Sistemas usa solo su URL real y Finanzas exige las URLs reales de Presupuesto e Impuestos', () => {
  for (const path of ['/admin/sistemas-servicios', '/admin/sistemas-y-servicios', '/admin/presupuesto', '/admin/impuestos', '/admin/impuestos/presupuesto', '/admin/finanzas/impuesto', '/admin/finanzas/presupuestos']) {
    assert.equal(area4RegisteredSurfaceArea(path, 'page'), null, path)
  }
  assert.equal(area4RegisteredSurfaceArea('/admin/aapp/hacienda', 'page'), 'admin.aapp')
  assert.equal(area4RegisteredSurfaceArea('/admin/finanzas/impuestos', 'page'), 'admin.finanzas.impuestos')
  assert.equal(area4RegisteredSurfaceArea('/admin/finanzas/presupuesto', 'page'), 'admin.finanzas.presupuesto')
})

// Causal A5 inventory addition: own document metadata is NOT a historical grant.
test('PDF propio de nóminas: Portal V no-baseline y delegación Stage exacta sin permiso padre', async () => {
  const template = '/api/empleado/nominas/documento/[fileId]'
  const concrete = '/api/empleado/nominas/documento/AbC_1234-~!'
  const match = registryOwnPdf.area4RegisteredSurface(concrete, 'api')!
  assert.ok(match)
  assert.equal(match.section.key, 'portal-empleado')
  assert.equal(match.section.areaCode, 'empleado.portal')
  assert.equal(match.surface.path, template)
  assert.deepEqual(match.surface.actions, ['V'])
  assert.equal(match.baseline, false)
  assert.equal(match.surface.baselineDescriptor, undefined)
  assert.equal(registryOwnPdf.area4RegisteredSurfacePaths('api').filter(path => path === template).length, 1)
  const descriptor = JSON.parse(match.descriptor)
  assert.deepEqual(descriptor.slice(1, 8), ['portal-empleado', 'empleado.portal', 'api', template, ['V'], [['V', 'lectura']], null])
  assert.deepEqual(area4RequestCapabilities({ path: concrete, method: 'GET' }), ['lectura'])
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
    assert.ok(area4RequestCapabilities({ path: concrete, method }).includes('escritura'), method)
  }
  for (const path of [`${concrete}/extra`, '/api/empleado/nominas/documentos/AbC_1234', '/api/empleado/nominas/Documento/AbC_1234']) {
    assert.equal(registryOwnPdf.area4RegisteredSurface(path, 'api'), null, path)
  }
  // Removing precisely the new metadata must restore EVERY old byte, not a
  // regenerated baseline: no parent actions, identity, hashes or admin changes.
  const newSurface = '      {\n        path: "/api/empleado/nominas/documento/[fileId]",\n        kind: "api",\n        actions: ["V"],\n      },\n'
  const m16ActualRegistry = readFileSync(join(root, 'lib/area4/section-registry.ts'), 'utf8')
  const m16Import = "import { M16_SECTIONS } from '@/lib/m16/registry'\n"
  const m16Spread = '  ...M16_SECTIONS,\n'
  assert.equal(m16ActualRegistry.split(m16Import).length, 2)
  assert.equal(m16ActualRegistry.split(m16Spread).length, 2)
  const registryText = m16ActualRegistry.replace(m16Import, '').replace(m16Spread, '')
  // M9: quitar SOLO estas tres superficies exactas debe conservar todo el registro anterior.
  const m9Surfaces = `      {
        path: "/admin/finanzas/facturas/entrada-auto",
        kind: "page",
        actions: ["V"],
        availability: { stagingOnly: true },
      },
      {
        path: "/api/admin/finanzas/facturas/entrada-auto",
        kind: "api",
        actions: ["V", "E"],
        request: { commandBodyLimit: 8192, requiredActions: { GET: ["V"], POST: ["V", "E"] } },
        availability: { stagingOnly: true },
      },
      {
        path: "/api/admin/finanzas/facturas/entrada-auto/exportar",
        kind: "api",
        actions: ["V", "E", "X"],
        request: { commandBodyLimit: 8192, requiredActions: { POST: ["V", "E", "X"] } },
        availability: { stagingOnly: true },
      },
`
  assert.equal(registryText.split(m9Surfaces).length, 2)
  const registryWithoutM9 = registryText.replace(m9Surfaces, '')
  for (const [path, kind] of [['/admin/finanzas/facturas/entrada-auto', 'page'], ['/api/admin/finanzas/facturas/entrada-auto', 'api'], ['/api/admin/finanzas/facturas/entrada-auto/exportar', 'api']] as const) {
    const match = registryOwnPdf.area4RegisteredSurface(path, kind)!
    assert.equal(match.section.areaCode, 'admin.finanzas.facturas')
    assert.equal(match.baseline, false)
    assert.equal(match.surface.baselineDescriptor, undefined)
    assert.deepEqual(match.surface.availability, { stagingOnly: true })
  }
  assert.deepEqual(area4RequestCapabilities({ path: '/api/admin/finanzas/facturas/entrada-auto', method: 'GET' }), ['lectura'])
  assert.deepEqual(area4RequestCapabilities({ path: '/api/admin/finanzas/facturas/entrada-auto', method: 'POST', action: 'LEER' }), ['lectura', 'escritura'])
  assert.deepEqual(area4RequestCapabilities({ path: '/api/admin/finanzas/facturas/entrada-auto/exportar', method: 'POST', action: 'DESCARGAR' }), ['lectura', 'escritura', 'exportar'])
  // M10 añade solo import + spread; retirarlos restaura el texto anterior exacto.
  const m10Import = "import { M10_SECTIONS } from '@/lib/m10/registry'\n"
  const m10Spread = '  ...M10_SECTIONS,\n'
  assert.equal(registryText.split(m10Import).length, 2)
  assert.equal(registryText.split(m10Spread).length, 2)
  const registryWithoutM10 = registryWithoutM9.replace(m10Import, '').replace(m10Spread, '')
  // M13: excluir únicamente sus dos adiciones literales; el oráculo M3 sigue intacto.
  const m13Import = "import { M13_SECTIONS } from '@/lib/m13/registry'\n"
  const m13Spread = '  ...M13_SECTIONS,\n'
  assert.equal(registryText.split(m13Import).length, 2)
  assert.equal(registryText.split(m13Spread).length, 2)
  const registryWithoutM13 = registryWithoutM10.replace(m13Import, '').replace(m13Spread, '')
  // M12: retirar sólo sus dos adiciones, una vez, antes del oráculo histórico.
  const m12Import = "import { M12_SECTIONS } from '@/lib/m12/sections'\n"
  const m12Spread = '  ...M12_SECTIONS,\n'
  assert.equal(registryText.split(m12Import).length, 2)
  assert.equal(registryText.split(m12Spread).length, 2)
  const registryWithoutM12 = registryWithoutM13.replace(m12Import, '').replace(m12Spread, '')
  // M17: dos adiciones exactas; ningún byte histórico se cambia ni se regenera.
  const m17Import = "import { M17_SECTIONS } from '@/lib/m17/registry'\n"
  const m17Spread = '  ...M17_SECTIONS,\n'
  assert.equal(registryText.split(m17Import).length, 2)
  assert.equal(registryText.split(m17Spread).length, 2)
  const registryWithoutM17 = registryWithoutM12.replace(m17Import, '').replace(m17Spread, '')
  // M3: quitar únicamente sus dos literales recupera la base a971 completa, con M5 y M4.
  const m3Import = "import { ESTADO_PANEL_SECTIONS } from '@/lib/estado-panel/registry'\n"
  const m3Spread = '  ...ESTADO_PANEL_SECTIONS,\n'
  assert.equal(registryText.split(m3Import).length, 2)
  assert.equal(registryText.split(m3Spread).length, 2)
  const registryWithoutM3 = registryWithoutM17.replace(m3Import, '').replace(m3Spread, '')
    .replace("import { M15_SECTIONS } from '@/lib/m15/registry'\n", '').replace('  ...M15_SECTIONS,\n', '')
  // Oráculo original a9712542, blob b992ca3e; independiente del historial parcial del clon.
  const m3Frozen = readFileSync(join(root, 'scripts/fixtures/area4-section-registry-a9712542.txt.gz'))
  assert.equal(ownPdfCreateHash('sha256').update(m3Frozen).digest('hex'), '0a9d372a1344b0033f0c766fbb87c7d07e3a16d29b66c04f3a19767dd4ff0548')
  const m3ParentBytes = ownPdfGunzip(m3Frozen)
  assert.equal(ownPdfCreateHash('sha256').update(m3ParentBytes).digest('hex'), '37f491b41fe5aa6452b833bd974e08ebf0eff61b21262aa7fbd03fdfedf98ebb')
  const m3Parent = m3ParentBytes.toString('utf8')
  assert.equal(registryWithoutM3, m3Parent, 'Retirar sólo M3 conserva M5, M4 y todos los bytes de la base vigente')
  assert.equal(registryText.split(newSurface).length, 2)
  // Original canónico 0b9ea5a9817b37c3f1eb3e034651841a9f4c6fba, blob 50c5ab0344a313e8038b71b16f4242806421a493.
  // Los bytes esperados no dependen del historial parcial del clon de despliegue.
  const frozenBase = readFileSync(join(root, 'scripts/fixtures/area4-section-registry-0b9ea5a.txt.gz'))
  assert.equal(ownPdfCreateHash('sha256').update(frozenBase).digest('hex'), 'af58f9661fe0ec728fa404770865d41d3b72b40f179964c522fb55bdabe2a3d5')
  const baseBytes = ownPdfGunzip(frozenBase)
  assert.equal(ownPdfCreateHash('sha256').update(baseBytes).digest('hex'), '265057e4dad992f8a13609ad9876d5b08b8b69c472ac38b4aff5843e57847d60')
  const base = baseBytes.toString('utf8')
  // FinanceUI retira sólo esta aparición antigua; todo otro byte anterior sigue protegido.
  const retiredFinanceMenu = '        menu: [{"id":"finanzas-draxton:0:0","label":"Finanzas Draxton","icon":"buildingOffice","appearances":[{"presentation":"agrupado","order":8,"parent":"clientes.ggcc.draxton:0:0"},{"presentation":"historico","order":8,"parent":"clientes.ggcc.draxton:0:0"}]}],\n'
  assert.equal(base.split(retiredFinanceMenu).length, 2)
  assert.equal(registryText.includes(retiredFinanceMenu), false)
  // M5: admitir únicamente estos dos literales y este módulo exacto, una vez.
  const m5Import = "import { RENOVACIONES_SECTIONS } from '../renovaciones/registry'\n"
  const m5Spread = "  ...RENOVACIONES_SECTIONS,\n"
  assert.equal(registryText.split(m5Import).length, 2)
  assert.equal(registryText.split(m5Spread).length, 2)
  assert.equal(readFileSync(join(root, 'lib/renovaciones/registry.ts'), 'utf8'), "import type { Area4Section } from '@/lib/area4/section-registry'\n/** Registro de superficies, nunca concesión de permisos. M5 integra esta adición tras revisión A4. */\nexport const RENOVACIONES_SECTIONS: readonly Area4Section[] = [{\n  key: 'renovaciones', areaCode: 'admin.finanzas.renovaciones', label: 'Renovaciones y próximas facturas', group: 'Finanzas',\n  surfaces: [\n    { path: '/admin/renovaciones', kind: 'page', actions: ['V'], availability: { stagingOnly: true },\n      menu: [{ id: 'renovaciones:principal', label: 'Renovaciones y próximas facturas', icon: 'calendarDays', appearances: [{ presentation: 'agrupado', order: 20 }, { presentation: 'historico', order: 20, parent: 'container:finanzas' }] }] },\n    { path: '/api/admin/renovaciones', kind: 'api', actions: ['V'], availability: { stagingOnly: true }, request: { requiredActions: { GET: ['V'], HEAD: ['V'] } } },\n  ],\n}]\n")
  const m5Section = registryOwnPdf.area4SectionByKey('renovaciones')!
  assert.ok(m5Section)
  assert.equal(m5Section.group, 'Finanzas')
  assert.equal(m5Section.areaCode, 'admin.finanzas.renovaciones')
  assert.equal(m5Section.surfaces.length, 2)
  for (const [path, kind] of [['/admin/renovaciones', 'page'], ['/api/admin/renovaciones', 'api']] as const) {
    const m5Match = registryOwnPdf.area4RegisteredSurface(path, kind)!
    assert.ok(m5Match)
    assert.equal(m5Match.baseline, false)
    assert.equal(m5Match.surface.baselineDescriptor, undefined)
    assert.deepEqual(m5Match.surface.actions, ['V'])
    assert.deepEqual(m5Match.surface.availability, { stagingOnly: true })
    assert.equal(registryOwnPdf.area4RegisteredSurfacePaths(kind).filter(p => p === path).length, 1)
  }
  assert.deepEqual(m5Section.surfaces[1].request, { requiredActions: { GET: ['V'], HEAD: ['V'] } })
  assert.equal(m5Section.surfaces[0].menu?.length, 1)
  assert.equal(m5Section.surfaces[0].menu?.[0].appearances.length, 2)
  assert.equal(m5Section.baselineIdentity, undefined)
  assert.equal(m5Section.delegatedReads, undefined)
  // M4: retirar únicamente sus dos adiciones restaura la base M5 íntegra.
  const m4Import = "import { TESORERIA_SECTIONS } from '@/lib/tesoreria/registry'\n"
  const m4Spread = '  ...TESORERIA_SECTIONS,\n'
  assert.equal(registryText.split(m4Import).length, 2)
  assert.equal(registryText.split(m4Spread).length, 2)
  assert.equal(readFileSync(join(root, 'lib/tesoreria/registry.ts'), 'utf8'), "import type { Area4Section } from '@/lib/area4/section-registry'\n\n/** New surfaces have no baseline identity or grants. The live Treasury guard\n * remains owner-only even if an unrelated finance grant exists. */\nexport const TESORERIA_SECTIONS: readonly Area4Section[] = [\n  {\n    key: 'finanzas-tesoreria', areaCode: 'admin.finanzas.tesoreria', group: 'Finanzas', label: 'Tesorería',\n    surfaces: [\n      {\n        path: '/admin/finanzas/tesoreria', kind: 'page', actions: ['V'],\n        availability: { stagingOnly: true, needsFinance: true },\n        menu: [{ id: 'finanzas-tesoreria:0:0', label: 'Tesorería', icon: 'banknotes', appearances: [\n          { presentation: 'agrupado', order: 16, parent: 'finanzas:0:0' },\n          { presentation: 'historico', order: 20, parent: 'container:finanzas' },\n        ] }],\n      },\n      {\n        path: '/api/admin/finanzas/tesoreria', kind: 'api', actions: ['V'],\n        availability: { stagingOnly: true, needsFinance: true },\n      },\n    ],\n  },\n]\n")
  const withoutM4 = registryWithoutM3.replace(m4Import, '').replace(m4Spread, '')
  // Oráculo original 23d0a224, blob efb7c02f; no depende del historial parcial del clon.
  const m4Frozen = readFileSync(join(root, 'scripts/fixtures/area4-section-registry-23d0a224.txt.gz'))
  assert.equal(ownPdfCreateHash('sha256').update(m4Frozen).digest('hex'), '6123ac36709bebe0b36e531f937ee718069f7beb4daa60eae94a633727bc442e')
  const m4ParentBytes = ownPdfGunzip(m4Frozen)
  assert.equal(ownPdfCreateHash('sha256').update(m4ParentBytes).digest('hex'), '9d9965cf17e921a7d6b0c9f603159c009ca292a9bf5d3420991d556425e4415e')
  const m4Parent = m4ParentBytes.toString('utf8')
  assert.equal(withoutM4, m4Parent, 'Retirar sólo M4 conserva M5 y cada byte de la base vigente')
  for (const [path, kind] of [['/admin/finanzas/tesoreria', 'page'], ['/api/admin/finanzas/tesoreria', 'api']] as const) {
    const m4Match = registryOwnPdf.area4RegisteredSurface(path, kind)!
    assert.ok(m4Match)
    assert.equal(m4Match.baseline, false)
    assert.equal(m4Match.surface.baselineDescriptor, undefined)
    assert.deepEqual(m4Match.surface.actions, ['V'])
    assert.deepEqual(m4Match.surface.availability, { stagingOnly: true, needsFinance: true })
    assert.equal(m4Match.section.baselineIdentity, undefined)
    assert.equal(m4Match.section.delegatedReads, undefined)
    assert.equal(registryOwnPdf.area4RegisteredSurfacePaths(kind).filter(p => p === path).length, 1)
  }
  assert.equal(withoutM4.replace(m5Import, '').replace(m5Spread, '').replace(newSurface, ''), base.replace(retiredFinanceMenu, ''))

  // Execute the complete REAL registered boundary. Only its native IO is
  // doubled; an unexpected auth/SQL import cannot silently become a success.
  const proxyText = readFileSync(join(root, 'proxy.js'), 'utf8')
  const start = proxyText.indexOf('async function area4RegisteredAdminApiBoundary(request, permissionDatabase)')
  const end = proxyText.indexOf('export async function proxy(request)', start)
  assert.ok(start >= 0 && end > start)
  const boundary = proxyText.slice(start, end)
  const serverText = readFileSync(join(root, 'lib/area4/draxton-page-server.ts'), 'utf8')
  const stageStart = serverText.indexOf('export function draxtonOwnStageRequest(request: NextRequest): boolean {')
  const stageEnd = serverText.indexOf('\nexport async function authorizeDraxtonOwnRequest', stageStart)
  assert.ok(stageStart >= 0 && stageEnd > stageStart)
  const stageSource = serverText.slice(stageStart, stageEnd).replace('export function', 'function')
  const compiled = ownPdfTs.transpileModule(`${stageSource}\n${boundary}\nglobalThis.runOwnPdfBoundary = area4RegisteredAdminApiBoundary;`, {
    compilerOptions: { module: ownPdfTs.ModuleKind.CommonJS, target: ownPdfTs.ScriptTarget.ES2022 },
  }).outputText
  const env = { VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'staging', FINANCE_STAGING_SANDBOX: '1',
    DATABASE_URL: 'postgresql://io_staging_finanzas:synthetic@yamanote.proxy.rlwy.net:34880/io_staging_finanzas?sslmode=require' }
  let nativeImports = 0
  let context: any
  context = ownPdfVm.createContext({ process: { env }, URL, URLSearchParams,
    draxtonStageEnvironment: ownPdfContract.draxtonStageEnvironment,
    privateBoundary: (body: unknown, status = 403) => ({ status, body }),
    require: (name: string) => {
      if (name === '@/lib/area4/section-registry') return registryOwnPdf
      if (name === '@/lib/area4/draxton-page-contract') return ownPdfContract
      if (name === '@/lib/area4/draxton-page-server') return { draxtonOwnStageRequest: context.draxtonOwnStageRequest }
      nativeImports++
      throw new Error(`Unexpected native IO: ${name}`)
    },
  })
  ownPdfVm.runInContext(compiled, context)
  const run = async (path = concrete, method = 'GET', origin = 'https://staging.internetoperadores.com', headers = new Headers()) => {
    const request = { nextUrl: new URL(path, origin), method, headers,
      clone: () => { throw new Error('Body must not be read') },
      json: () => { throw new Error('Body must not be read') } }
    return await context.runOwnPdfBoundary(request, undefined)
  }
  assert.equal(await run(), null, 'only handler delegation; NOT auth/ownership success')
  for (const method of ['HEAD', 'POST', 'PUT', 'PATCH', 'DELETE']) assert.equal((await run(concrete, method)).status, 403, method)
  for (const query of ['?as=5', '?offset=0', '?_rsc=abc', '?action=pdf', '?x=1&x=2']) assert.equal((await run(`${concrete}${query}`)).status, 403, query)
  assert.equal((await run(concrete, 'GET', 'https://another-preview.invalid')).status, 403)
  assert.equal((await run(concrete, 'GET', undefined, new Headers({ 'next-action': 'synthetic' }))).status, 403)
  for (const delta of [{ VERCEL_ENV: 'production' }, { VERCEL_GIT_COMMIT_REF: 'main' }, { FINANCE_STAGING_SANDBOX: '0' },
    { IO_PRODUCTION_READ_ONLY: '1' }, { FINANCE_DEPLOYMENT_READ_ONLY: '1' },
    { DATABASE_URL: 'postgresql://postgres:synthetic@yamanote.proxy.rlwy.net:34880/railway' }]) {
    const saved = { ...context.process.env }
    Object.assign(context.process.env, delta)
    assert.equal((await run()).status, 403, JSON.stringify(Object.keys(delta)))
    context.process.env = saved
  }
  assert.equal(await run('/api/empleado/nominas'), null, 'old baseline portal path remains unchanged')
  assert.equal(nativeImports, 0, 'no new SQL/auth authority in metadata delegation')
  // Administrative payroll is outside the branch: it still enters native ACL.
  assert.notEqual(await run('/api/admin/nominas/download/AbC_1234'), null)
  assert.ok(nativeImports > 0)
  assert.equal(registryOwnPdf.area4RegisteredSurface(concrete, 'page'), null)
  assert.equal(ownPdfContract.draxtonOwnPayrollRequestAllowed(`${concrete}\n`, 'GET', new URLSearchParams()), false)
})

// M3: adición V cerrada en Stage; ningún descriptor histórico ni grant se amplía.
test('M3 Estado del panel conserva dos superficies nuevas de lectura Stage y propietario', () => {
  const section = ESTADO_PANEL_SECTIONS[0]
  assert.deepEqual(ESTADO_PANEL_SECTIONS, [{
    key: 'estado-panel', areaCode: 'admin.sistemas.estado_panel',
    label: 'Estado del panel', group: 'Operación',
    surfaces: [
      { path: '/admin/estado-panel', kind: 'page', actions: ['V'], availability: { stagingOnly: true },
        menu: [{ id: 'estado-panel:0:0', label: 'Estado del panel', icon: 'signal', appearances: [
          { presentation: 'agrupado', order: 6 }, { presentation: 'historico', order: 25 },
        ] }] },
      { path: '/api/admin/estado-panel', kind: 'api', actions: ['V'], availability: { stagingOnly: true } },
    ],
  }])
  for (const [path, kind] of [['/admin/estado-panel', 'page'], ['/api/admin/estado-panel', 'api']] as const) {
    const match = area4RegisteredSurface(path, kind)!
    assert.equal(match.section, section)
    assert.equal(match.baseline, false)
    assert.equal(match.surface.baselineDescriptor, undefined)
    assert.equal(area4RegisteredSurfacePaths(kind).filter(candidate => candidate === path).length, 1)
  }
  assert.deepEqual(area4RequestCapabilities({ path: '/api/admin/estado-panel', method: 'GET' }), ['lectura'])
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
    assert.ok(area4RequestCapabilities({ path: '/api/admin/estado-panel', method }).includes('escritura'))
  }
  assert.equal(area4RegisteredSurface('/admin/estado-panel/extra', 'page'), null)
  assert.equal(area4RegisteredSurface('/api/admin/estado-panel/extra', 'api'), null)
})
