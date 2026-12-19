import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { proyectarFacturacionFichaLibro, leerFacturacionFichaLibro, mesesLibroFicha, mapearLibroPreparadoFicha, type FilaLibroFicha, type LibroPreparadoFicha } from '../lib/area1-ficha-facturacion'
import type { CuentaIspIdentidad } from '../lib/area1-isp-identidad'
const hoy = new Date('2026-12-17T22:00:00Z')
const cuenta = (ispClienteId = '7001', codigo = '000123', clienteWebId = 42): CuentaIspIdentidad => ({
  id: 'snapshot-ficticio', fuente: 'area1', enlace: 'directo', ispClienteId, codigo, clienteWebId,
  nombre: 'Empresa de prueba', cif: 'DOC-ENMASCARADO', nif: null, docNormalizado: 'DOCENMASCARADO', documento: 'DOCENMASCARADO',
  conflictoDocumento: false, presente: true, fechaInicio: null, fechaFin: null, importacionId: null,
})
const meses = mesesLibroFicha(hoy)
const filas = (id = '7001', importe: number = 100): FilaLibroFicha[] => meses.map(mes => ({
  capturaId: 'captura-ficticia-1', ispClienteId: id, mes, preparadoAt: new Date('2026-12-17T12:00:00Z'),
  fechaCorte: '2026-12-17', cobertura: 'COMPLETA', identidadVerificada: true, baseNeta: importe, documentos: 450,
}))
let n = 0
function check(titulo: string, f: () => void) { f(); n++; console.log(`PASS ${titulo}`) }
check('12 meses calendario incluyen actual', () => assert.deepEqual(meses, Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, '0')}`)))
check('sin captura no es cero', () => { const p = proyectarFacturacionFichaLibro([], [cuenta()], hoy); assert.equal(p.facturado12, null); assert.ok(p.serie.every(v => v === null)) })
check('sin vínculo no lee identidades por nombre/código', () => assert.equal(proyectarFacturacionFichaLibro(filas(), [], hoy).estadoLibro, 'SIN_VINCULO'))
check('libro completo conserva más de400 documentos y total', () => { const p = proyectarFacturacionFichaLibro(filas(), [cuenta()], hoy); assert.equal(p.facturado12, 1200); assert.equal(p.estadoLibro, 'COMPLETO'); assert.equal(p.fechaCorte, '2026-12-17') })
check('cero documentado existe', () => { const p = proyectarFacturacionFichaLibro(filas('7001', 0), [cuenta()], hoy); assert.equal(p.facturado12, 0); assert.equal(p.hayFacturas, true) })
check('abonos negativos se conservan', () => assert.equal(proyectarFacturacionFichaLibro(filas('7001', -25), [cuenta()], hoy).facturado12, -300))
check('PK local y código nunca sustituyen ID ISP', () => { assert.equal(proyectarFacturacionFichaLibro(filas('42'), [cuenta()], hoy).facturado12, null); assert.equal(proyectarFacturacionFichaLibro(filas('000123'), [cuenta()], hoy).facturado12, null) })
check('códigos compartidos no mezclan las cuentas', () => { const p = proyectarFacturacionFichaLibro([...filas(), ...filas('7002', 20)], [cuenta('7001'), cuenta('7002')], hoy); assert.equal(p.facturado12, 1440) })
check('dos enlaces a misma ID no duplican', () => assert.equal(proyectarFacturacionFichaLibro(filas(), [cuenta(), { ...cuenta(), id: 'otra-pk-local' }], hoy).facturado12, 1200))
check('falta una cuenta no se presenta total', () => assert.equal(proyectarFacturacionFichaLibro(filas(), [cuenta(), cuenta('7002')], hoy).facturado12, null))
check('cobertura parcial invalida total aunque traiga importe', () => { const f = filas(); f[5].cobertura = 'PARCIAL'; const p = proyectarFacturacionFichaLibro(f, [cuenta()], hoy); assert.equal(p.serie[5], null); assert.equal(p.facturado12, null); assert.equal(p.estadoLibro, 'PARCIAL') })
check('identidad no acreditada nunca factura', () => { const f = filas().map(f => ({ ...f, identidadVerificada: false })); assert.equal(proyectarFacturacionFichaLibro(f, [cuenta()], hoy).facturado12, null) })
check('captura futura mismo mes se excluye', () => { const f = filas().map(f => ({ ...f, fechaCorte: '2026-12-28' })); assert.equal(proyectarFacturacionFichaLibro(f, [cuenta()], hoy).facturado12, null) })
check('mes futuro no entra al gráfico', () => { const f = [...filas(), { ...filas()[0], mes: '2027-01', baseNeta: 99999 }]; assert.equal(proyectarFacturacionFichaLibro(f, [cuenta()], hoy).facturado12, 1200) })
check('última captura incompleta no rellena con otra anterior', () => { const f = { ...filas()[0], capturaId: 'captura-2', preparadoAt: new Date('2026-12-17T18:00:00Z') }; const p = proyectarFacturacionFichaLibro([...filas(), f], [cuenta()], hoy); assert.equal(p.facturado12, null); assert.equal(p.serie[1], null) })
check('fila duplicada no se suma ni confirma mes', () => { const f = filas(); const p = proyectarFacturacionFichaLibro([...f, f[0]], [cuenta()], hoy); assert.equal(p.serie[0], null); assert.equal(p.facturado12, null) })
check('corte anterior al cierre no acredita mes cerrado', () => { const f = filas().map(f => ({ ...f, fechaCorte: '2026-11-15' })); assert.equal(proyectarFacturacionFichaLibro(f, [cuenta()], hoy).serie[10], null) })
check('corte inválido no acredita dato', () => { const f = filas().map(f => ({ ...f, fechaCorte: '2026-02-31' })); assert.equal(proyectarFacturacionFichaLibro(f, [cuenta()], hoy).facturado12, null) })
const preparado: LibroPreparadoFicha = { preparedAt: '2026-12-17T12:00:00Z', asOfDate: '2026-12-17',
  clientPeriods: meses.map(period => ({ ispClienteId: '7001', period, identidadVerificada: true, coverage: 'COMPLETA', baseNeta: '100', documentoCount: 450 })) }
check('contrato preparado usa ID exacto y ejecución técnica propia', () => { const f = mapearLibroPreparadoFicha(preparado, 'ejecucion-ficticia'); assert.equal(f[0].capturaId, 'ejecucion-ficticia'); assert.equal(f[0].ispClienteId, '7001'); assert.equal(proyectarFacturacionFichaLibro(f, [cuenta()], hoy).facturado12, 1200) })
check('defaults del lector no convierten base/conteo desconocidos en cero', () => { const f = mapearLibroPreparadoFicha({ ...preparado, clientPeriods: preparado.clientPeriods.map(f => ({ ...f, coverage: 'NO_VERIFICABLE', baseNeta: null, documentoCount: null })) }, 'sin-manifiesto'); assert.ok(f.every(f => f.baseNeta === null && f.documentos === null)); assert.equal(proyectarFacturacionFichaLibro(f, [cuenta()], hoy).facturado12, null) })
check('completa sin importe o conteo se degrada, no fuerza cero', () => { const f = mapearLibroPreparadoFicha({ ...preparado, clientPeriods: [{ ...preparado.clientPeriods[0], documentoCount: null }] }, 'incompleta'); assert.equal(f[0].cobertura, 'NO_VERIFICABLE'); assert.equal(f[0].documentos, null) })
check('sin preparedAt no hay captura persistible', () => assert.deepEqual(mapearLibroPreparadoFicha({ ...preparado, preparedAt: null }, 'no-fecha'), []))
check('ejecución vacía o corte inválido no genera filas', () => { assert.deepEqual(mapearLibroPreparadoFicha(preparado, ''), []); assert.deepEqual(mapearLibroPreparadoFicha({ ...preparado, asOfDate: '2026-02-31' }, 'corte-invalido'), []) })
check('cero documentado y negativo del contrato se conservan', () => { const f = mapearLibroPreparadoFicha({ ...preparado, clientPeriods: [{ ...preparado.clientPeriods[0], baseNeta: '0', documentoCount: 0 }, { ...preparado.clientPeriods[1], baseNeta: '-25', documentoCount: 1 }] }, 'ceros-reales'); assert.equal(f[0].baseNeta, '0'); assert.equal(f[0].documentos, 0); assert.equal(f[1].baseNeta, '-25') })
async function main() {
  let lecturas = 0
  const db: any = { $queryRaw: async (sql: any) => { lecturas++; const texto = sql.strings.join('?'); assert.ok(texto.includes('area1_crm_facturacion_libro')); assert.ok(!texto.includes('facturas_emitidas')); assert.ok(sql.values.includes('7001')); assert.ok(!sql.values.includes('000123')); return filas() } }
  assert.equal((await leerFacturacionFichaLibro(db, [cuenta()], hoy)).facturado12, 1200)
  assert.equal(lecturas, 1)
  await leerFacturacionFichaLibro(db, [], hoy); assert.equal(lecturas, 1)
  const fallido: any = { $queryRaw: async () => { throw Error('NO_CAPTURA') } }
  assert.equal((await leerFacturacionFichaLibro(fallido, [cuenta()], hoy)).facturado12, null)
  const src = readFileSync('lib/area1-ficha-facturacion.ts', 'utf8')
  assert.doesNotMatch(src, /fetch\(|readBookPage\(|factura\.findMany|importeBase|rentabilidad/)
  console.log(`PASS ${n + 3} · sin BD, HTTP, Graph ni escrituras`)
}
main().catch(e => { console.error(e); process.exitCode = 1 })
