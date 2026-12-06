/** PRUEBAS SINTÉTICAS: ninguna fila/fuente/importación de Prisma/BD real.
 * No acreditan éxito transaccional ni ensayos de la copia de producción.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  INST140_TARGET as T, planIdentityRepair, assertRepairAfter, stateHash, contentHash,
  assertRepairCas, repairAuditId, repairHash, canonicalRepairValue,
  type AccreditedIdentitySource, type RepairState,
} from '../lib/rentabilidad/isp-identity-repair-core';

function fixture(): { source: AccreditedIdentitySource; before: RepairState } {
  const date = new Date('2026-10-07T00:00:00Z'); // fecha sintética, no evidencia prod
  const source: AccreditedIdentitySource = {
    invoice: { key: 'isp-factura:54712', tipo: 'ISP_FACTURA', data: {
      id: 54712, serie_factura: 'INST', numero_documento: 'INST26/140', fecha: '2026-10-07',
      id_cliente: 2022, codigo_cliente: '000168', nombrecompleto: T.nombre, nif_cif: 'TEST-NIF-NO-REAL',
      documento: 'CONCEPTO SINTETICO NO EVIDENCIA', base: '100.00', total_impuesto: '21.00', total: '121.00',
    } },
    evidence: { reference: 'UNIT_FIXTURE_ONLY_NOT_PRODUCTION', retrievedAt: '2026-12-06T12:00:00Z' },
  };
  const before = {
    factura: { id: 91495, ispGestionId: 54712, serieFactura: 'INST', numeroDocumento: 'INST26/140', documento: 'CONCEPTO SINTETICO NO EVIDENCIA',
      fecha: date, idCliente: 1985, codigoCliente: '000008', nombreCompleto: 'ANTERIOR SINTETICO', nifCif: 'TEST-OLD-NIF',
      base: '100', totalImpuesto: '21', total: '121', situacion: 'COBRADA', totalPendiente: '0', ejercicio: 2026, remesaId: 123,
      createdAt: date, updatedAt: date },
    emitida: { id: T.facturaEmitidaId, cliente: 'ANTERIOR SINTETICO', cif: 'TEST-OLD-NIF', numFactura: 'INST26/140', serie: 'INST', fecha: date,
      fechaVencimiento: date, base: 100, tipoIva: 21, importeIva: 21, tipoIrpf: 1, importeIrpf: 1, total: 121,
      concepto: 'CONCEPTO SINTETICO NO EVIDENCIA', lineas: '["FIXTURE"]', estado: 'COBRADA', imputacion: 'FIXTURE', formaCobro: 'FIXTURE', importeCobrado: 121,
      fechaCobro: date, remesaRef: 'FIXTURE', origenSistema: 'ISPGestion', idExterno: '54712', facturaISPId: 91495,
      proyectoSingularId: 'FIXTURE', createdAt: date, updatedAt: date },
  } as unknown as RepairState;
  return { source, before };
}
const clone = <T>(v: T): T => structuredClone(v);
const expectCode = (fn: () => unknown, code: string) => assert.throws(fn, (e: any) => e.code === code);
function planned() { const f = fixture(); return { ...f, plan: planIdentityRepair(T, f.source, f.before) }; }
function afterOf(f: ReturnType<typeof planned>): RepairState {
  return { factura: { ...f.before.factura, ...f.plan.facturaData, updatedAt: new Date('2026-12-06T12:01:00Z') },
    emitida: { ...f.before.emitida, ...f.plan.emitidaData, updatedAt: new Date('2026-12-06T12:01:00Z') } };
}

test('fixture sintética: 4 campos identidad cliente Factura y 10 campos fiscales FI, 8 sin cambio', () => {
  const f = planned();
  assert.deepEqual(Object.keys(f.plan.facturaData).sort(), ['codigoCliente', 'idCliente', 'nifCif', 'nombreCompleto']);
  assert.equal(Object.keys(f.plan.emitidaData).length, 10);
  for (const k of ['numFactura','serie','fecha','base','tipoIva','importeIva','total','concepto']) assert.deepEqual((f.plan.emitidaData as any)[k], (f.before.emitida as any)[k]);
  const after = afterOf(f); assertRepairAfter(f.plan, after);
  assert.equal(after.factura.totalPendiente.toString(), '0'); assert.equal(after.emitida.importeCobrado, 121);
  assert.equal(after.emitida.facturaISPId, 91495);
});
test('planificación pura sin mutación del input y hash determinista', () => {
  const { source, before } = fixture(), h = repairHash({ source, before });
  assert.equal(planIdentityRepair(T, source, before).beforeHash, stateHash(before));
  assert.equal(repairHash({ source, before }), h);
  assert.equal(repairHash({ a: 1, b: 2 }), repairHash({ b: 2, a: 1 }));
  assert.throws(() => repairHash({ invalid: undefined })); assert.throws(() => repairHash(NaN));
});
test('idempotencia de planificación: la segunda aplicación no necesita escrituras', () => {
  const f = planned(), after = afterOf(f), second = planIdentityRepair(T, f.source, after);
  assert.equal(second.changed, false); assert.equal(second.facturaChanged, false); assert.equal(second.emitidaChanged, false);
  assertRepairCas(stateHash(after), after);
  const id = repairAuditId(f.plan.beforeHash, f.plan.sourceHash, T);
  assert.equal(id, repairAuditId(f.plan.beforeHash, f.plan.sourceHash, T));
  assert.notEqual(id, repairAuditId(f.plan.beforeHash, f.plan.sourceHash, T, 'Rollback de ensayo INST140'));
});
test('CAS incluye updatedAt y todos los escalares; content hash solo omite updatedAt', () => {
  const { before } = fixture(), changed = clone(before); assertRepairCas(stateHash(before), before);
  changed.factura.updatedAt = new Date('2026-12-06T13:00:00Z');
  assert.notEqual(stateHash(changed), stateHash(before)); assert.equal(contentHash(changed), contentHash(before));
  expectCode(() => assertRepairCas(stateHash(before), changed), 'IDENTITY_REPAIR_CAS_CONFLICT');
  expectCode(() => assertRepairCas('0'.repeat(64), before), 'IDENTITY_REPAIR_CAS_CONFLICT');
});
for (const [label, change] of [
  ['source ID', (f: any) => f.source.invoice.data.id = 54713],
  ['source key', (f: any) => f.source.invoice.key = 'isp-factura:999'],
  ['cliente source', (f: any) => f.source.invoice.data.id_cliente = 999],
  ['codigo source', (f: any) => f.source.invoice.data.codigo_cliente = '168'],
  ['nombre source', (f: any) => f.source.invoice.data.nombrecompleto = 'OTRO'],
  ['NIF ausente', (f: any) => f.source.invoice.data.nif_cif = null],
  ['evidencia ausente', (f: any) => f.source.evidence.reference = ''],
  ['fecha evidencia', (f: any) => f.source.evidence.retrievedAt = 'bad'],
  ['FK distinto', (f: any) => f.before.emitida.facturaISPId = 999],
  ['FI manual', (f: any) => f.before.emitida.origenSistema = 'Manual'],
  ['FI idExterno', (f: any) => f.before.emitida.idExterno = '999'],
  ['Factura ID documental local', (f: any) => f.before.factura.id = 999],
  ['Factura ID ISP documental local', (f: any) => f.before.factura.ispGestionId = 999],
  ['FI total', (f: any) => f.before.emitida.total = 122],
  ['Factura total', (f: any) => f.before.factura.total = '122'],
  ['source fecha', (f: any) => f.source.invoice.data.fecha = '2026-10-08'],
  ['FI fecha con hora', (f: any) => f.before.emitida.fecha = new Date('2026-10-07T01:00:00Z')],
  ['FI tipoIva', (f: any) => f.before.emitida.tipoIva = 22],
  ['FI concepto', (f: any) => f.before.emitida.concepto = null],
  ['source base precisa invalida', (f: any) => f.source.invoice.data.base = '100.001'],
] as const) test(`negativo sintético: ${label}`, () => { const f = fixture(); change(f); assert.throws(() => planIdentityRepair(T, f.source, f.before)); });
for (const field of Object.keys(fixture().before.emitida).filter(k => !['cliente','cif','updatedAt'].includes(k))) {
  test(`post-CAS rechaza alteración FI.${field}`, () => {
    const f = planned(), after = afterOf(f); (after.emitida as any)[field] = null;
    expectCode(() => assertRepairAfter(f.plan, after), 'IDENTITY_REPAIR_POSTCONDITION_FAILED');
  });
}
for (const field of Object.keys(fixture().before.factura).filter(k => !['nombreCompleto','nifCif','updatedAt'].includes(k))) {
  test(`post-CAS rechaza alteración Factura.${field}`, () => {
    const f = planned(), after = afterOf(f); (after.factura as any)[field] = null;
    expectCode(() => assertRepairAfter(f.plan, after), 'IDENTITY_REPAIR_POSTCONDITION_FAILED');
  });
}
test('una representación ya exacta se omite físicamente, sin touch innecesario', () => {
  const f = fixture(); f.before.factura.nombreCompleto = T.nombre; f.before.factura.nifCif = 'TEST-NIF-NO-REAL';
  f.before.factura.idCliente = T.idCliente; f.before.factura.codigoCliente = T.codigoCliente;
  const p = planIdentityRepair(T, f.source, f.before);
  assert.equal(p.facturaChanged, false); assert.equal(p.emitidaChanged, true);
  f.before.emitida.cliente = T.nombre; f.before.emitida.cif = 'TEST-NIF-NO-REAL';
  assert.equal(planIdentityRepair(T, f.source, f.before).changed, false);
});
test('FK null se conserva: no se reclama ni se crea identidad B7', () => {
  const f = fixture(); f.before.emitida.facturaISPId = null;
  const plan = planIdentityRepair(T, f.source, f.before); assert(!('facturaISPId' in plan.emitidaData));
});
test('rollback de ensayo usa preimagen acreditada distinta y conserva todos los datos no-identidad', () => {
  const f = planned(), after = afterOf(f), oldSource = clone(f.source);
  (oldSource.invoice.data as any).nombrecompleto = 'ANTERIOR SINTETICO'; (oldSource.invoice.data as any).nif_cif = 'TEST-OLD-NIF';
  (oldSource.invoice.data as any).id_cliente = 1985; (oldSource.invoice.data as any).codigo_cliente = '000008';
  (oldSource as any).evidence = { ...oldSource.evidence, reference: 'UNIT_ORIGINAL_RECEIPT_NOT_PRODUCTION' };
  const target = { ...T, idCliente: 1985, codigoCliente: '000008', nombre: 'ANTERIOR SINTETICO' }, rollback = planIdentityRepair(target, oldSource, after);
  const restored = { factura: { ...after.factura, ...rollback.facturaData }, emitida: { ...after.emitida, ...rollback.emitidaData } };
  assertRepairAfter(rollback, restored); assert.equal(contentHash(restored), contentHash(f.before));
});
test('evidencia proyectada excluye situación/cobros/cuenta de source', () => {
  const f = fixture(), h = planIdentityRepair(T, f.source, f.before).sourceHash;
  Object.assign(f.source.invoice.data as any, { situacion: 'FICTICIO', total_pendiente: '0', iban: 'NO_REAL' });
  assert.equal(planIdentityRepair(T, f.source, f.before).sourceHash, h);
});
test('contrato estático: singleton real, owner vivo, writer real, audit misma tx, sin bypass/fake', () => {
  const native = readFileSync(new URL('../lib/rentabilidad/isp-identity-repair-native.ts', import.meta.url), 'utf8');
  assert.match(native, /import \{ prisma \} from '@\/lib\/prisma'/);
  assert.match(native, /return prisma\.\$transaction\(async tx/);
  assert.match(native, /Serializable/); assert.match(native, /FOR SHARE/); assert.match(native, /FOR UPDATE/);
  assert.match(native, /assertMayoristaOwner\(actorId\)/); assert.match(native, /actorId !== 3/);
  assert.match(native, /IO_PRODUCTION_READ_ONLY/); assert.match(native, /FINANCE_DEPLOYMENT_READ_ONLY/);
  assert.equal((native.match(/runWithIspSourceWriteTx\('isp-facturas'/g) || []).length, 2);
  assert.match(native, /tx\.rentabilidadAuditoria\.create/);
  assert.match(native, /status: 'REPLAYED'.*writes: 0/); assert.match(native, /status: 'UNCHANGED'.*writes: 0/);
  assert(!/new PrismaClient|AsyncLocalStorage|globalThis\.|runWithIspPrismaTransaction|runWithImpersonation|\.delete\(|\.deleteMany\(|identidadFacturaISPEventoB7\./.test(native));
  assert(!/process\.env\.[A-Z_]+\s*=(?!=)/.test(native));
  assert(!/ispClienteArea1|clienteWeb\.|crmEmpresa\.|\.upsert\(|\$executeRawUnsafe/.test(native));
  const writes = native.indexOf('if (plan.facturaChanged) await');
  assert(writes > native.indexOf('assertRepairCas(expectedHash, before)'));
  assert(writes > native.indexOf("status: 'REPLAYED'"));
  assert(native.indexOf('assertRepairAfter(plan, after)') < native.indexOf('tx.rentabilidadAuditoria.create'));
  assert(native.indexOf('IDENTITY_REPAIR_POST_AUDIT_DRIFT') > native.indexOf('tx.rentabilidadAuditoria.create'));
  assert.equal(canonicalRepairValue({ a: new Date('2026-01-01Z') }).a, '2026-01-01T00:00:00.000Z');
});
