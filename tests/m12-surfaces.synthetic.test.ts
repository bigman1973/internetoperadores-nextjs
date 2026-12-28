import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { M12_SECTIONS } from '../lib/m12/sections'
import { area4RegisteredSurfaceArea, area4RegisteredSurfacePaths } from '../lib/area4/section-registry'

const source = (path: string) => readFileSync(path, 'utf8')
const importLine = "import { M12_SECTIONS } from '@/lib/m12/sections'\n"
const spreadLine = '  ...M12_SECTIONS,\n'

test('M12 registra exactamente dos superficies del pase selectivo sin baseline ni concesiones', () => {
  assert.equal(M12_SECTIONS.length, 1)
  const section = M12_SECTIONS[0]
  assert.equal(section.areaCode, 'admin.clientes.ficha')
  assert.equal(section.surfaces.length, 2)
  for (const s of section.surfaces) {
    assert.equal(s.availability, undefined) // El gate servidor controla el entorno; no hay grants nuevos.
    assert.equal('baselineDescriptor' in s, false)
    assert.equal('delegatedReads' in s, false)
    assert.equal(area4RegisteredSurfaceArea(s.path.replace('[id]', '12'), s.kind), 'admin.clientes.ficha')
    assert.equal(area4RegisteredSurfacePaths(s.kind).filter(p => p === s.path).length, 1)
  }
  assert.deepEqual(section.surfaces[0].actions, ['V', 'X'])
  assert.deepEqual(section.surfaces[1].actions, ['V'])
})

test('quitar sólo los dos literales M12 devuelve el registro HEAD byte exacto', () => {
  const current = source('lib/area4/section-registry.ts')
  assert.equal(current.split(importLine).length, 2)
  assert.equal(current.split(spreadLine).length, 2)
  const previous = execFileSync('git', ['show', 'HEAD:lib/area4/section-registry.ts'], { encoding: 'utf8' })
  // Si HEAD ya contiene M12, normalizar también sus dos literales, sin retirar otras tareas.
  const withoutM12 = (text: string) => text.replace(importLine, '').replace(spreadLine, '')
  assert.equal(withoutM12(current), withoutM12(previous))
})

test('API M12 no ofrece writers ni caché compartida y autoriza el bloque solicitado', () => {
  const api = source('app/api/admin/clientes/[id]/ficha/route.ts')
  assert.match(api, /export async function GET/)
  assert.doesNotMatch(api, /export (?:async )?function (?:POST|PUT|PATCH|DELETE)/)
  assert.match(api, /private, no-store, max-age=0/)
  assert.match(api, /authorizeM12\(id, block/)
  assert.match(api, /Vary.*Cookie/)
})

test('los enlaces de entrada conservan el editor anterior y no consultan vínculos sin Clientes', () => {
  const crm = source('app/admin/crm/empresas/[id]/page.tsx')
  assert.match(crm, /!editRequested && m12DeploymentEnabled\(\)/)
  assert.match(crm, /clients = canReadClient \? await prisma\.crmEmpresaCliente\.findMany/)
  assert.match(crm, /redirect\(`\/admin\/clientes\/\$\{encodeURIComponent\(key\)\}\/ficha`\)/)
  const table = source('components/admin/ClientesTable.tsx')
  assert.match(table, /fichaCompletaHabilitada = false/)
  assert.match(table, /prefetch=\{false\}/)
  assert.match(table, /\/admin\/clientes\/\$\{cliente\.id\}\/editar/)
})
