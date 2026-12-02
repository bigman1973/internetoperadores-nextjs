import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  adaptIspLibroDraxton, draxtonInMonth,
  type DraxtonAdapterInput, type DraxtonComponent, type DraxtonCoverageDTO,
  type DraxtonValidity, type DraxtonCostDTO,
} from '../lib/rentabilidad/isp-libro-draxton';

// Fixtures ficticios. Ningún ID, persona, salario o importe procede de datos reales.
// Ejecutar SOLO con el binario local de tsx; no prisma, dotenv, red ni scripts de BD.
const validity: DraxtonValidity = { fechaInicioServicio: '2026-01-01', fechaInicio: '2025-12-01', fechaFin: '2028-02-20', estado: 'Activo' };
const reader = { PROVEEDOR: 'RENTABILIDAD_FACTURAS', PERSONAL: 'RENTABILIDAD_NOMINA_MES', TECNICO: 'DRAXTON_GUARDIAS_ASIGNACIONES' } as const;
function entry(component: DraxtonComponent, amount: number | string | null): DraxtonCostDTO {
  return { componentId: `fixture-${component}`, amount, state: 'REAL', validity: { ...validity }, evidence: [{ id: `fixture-source-${component}`, reader: reader[component] }] };
}
function coverage(component: DraxtonComponent, amount: number | string | null): DraxtonCoverageDTO {
  return { complete: true, entries: [entry(component, amount)] };
}
function fixture(): DraxtonAdapterInput {
  return {
    month: '2026-10', contracts: [{ id: 'fixture-contrato-a', tipo: 'Mantenimiento', ...validity }],
    identities: [{ contratoDraxtonId: 'fixture-contrato-a', expectedTipo: 'Mantenimiento', classification: 'EXTERNALIZACION', evidenceId: 'fixture-decision-a' }],
    monthly: [{ contratoDraxtonId: 'fixture-contrato-a', month: '2026-10', income: { amount: '1000.00', state: 'REAL', evidence: [{ id: 'fixture-income-a', reader: 'ISP_LINEAS' }] },
      costs: { PROVEEDOR: coverage('PROVEEDOR', 200), PERSONAL: coverage('PERSONAL', 300), TECNICO: coverage('TECNICO', 50) } }],
    existingCostsComplete: true, existingCosts: [],
  };
}
function issue(input: DraxtonAdapterInput, code: string) {
  const r = adaptIspLibroDraxton(input);
  assert.ok(r.issues.some(i => i.code === code), `${code} esperado`);
  assert.equal(r.replacementPlan.status, 'BLOCKED');
  assert.deepEqual(r.replacementPlan.removeExistingKeys, []);
  assert.deepEqual(r.replacementPlan.upsertRowKeys, []);
  return r;
}

test('proveedor + personal + técnico acreditados; grupo propio y política fija, no telecom', () => {
  const r = adaptIspLibroDraxton(fixture());
  assert.equal(r.rows[0].cost, 550);
  assert.equal(r.rows[0].margin, 450);
  assert.equal(r.rows[0].marginPct, 45);
  assert.equal(r.rows[0].block, 'DRAXTON_GRUPO');
  assert.deepEqual(r.rows[0].pricePolicy, { excludeGeneralRise2027: true, preciosfijos2027: true, preciosfijos2028: true, extendsValidity: false });
  assert.equal(r.group.cost, 550);
  assert.deepEqual(r.telecomContractIds, []);
  assert.equal(r.replacementPlan.status, 'READY');
});
test('Internet identificado explícitamente permanece telecom sin exclusión por nombre de empresa', () => {
  const f = fixture(); f.contracts[0].tipo = 'Servicios Internet';
  f.identities = [{ ...f.identities[0], expectedTipo: 'Servicios Internet', classification: 'INTERNET' }];
  const r = adaptIspLibroDraxton(f);
  assert.equal(r.rows[0].block, 'TELECOM');
  assert.equal(r.rows[0].pricePolicy.excludeGeneralRise2027, false);
  assert.equal(r.rows[0].pricePolicy.preciosfijos2028, false);
  assert.deepEqual(r.group.contractIds, []);
  assert.deepEqual(r.telecomContractIds, ['fixture-contrato-a']);
});
test('ningún enlace inferido por importe, título, fechas o cliente: se exige ID + tipo', () => {
  const f = fixture(); f.identities = [];
  assert.deepEqual(issue(f, 'STRONG_CLASSIFICATION_REQUIRED').rows, []);
  const g = fixture(); g.identities[0].expectedTipo = 'Otro';
  issue(g, 'STRONG_CLASSIFICATION_REQUIRED');
});
test('vigencia: inicio de servicio prevalece, solapamiento inclusivo y fin abierto explícito', () => {
  assert.equal(draxtonInMonth({ ...validity, fechaInicioServicio: '2026-11-01' }, '2026-10'), false);
  assert.equal(draxtonInMonth({ ...validity, fechaFin: '2026-10-01' }, '2026-10'), true);
  assert.equal(draxtonInMonth({ ...validity, fechaFin: '2026-09-30' }, '2026-10'), false);
  assert.equal(draxtonInMonth({ ...validity, fechaFin: null }, '2026-10'), true);
  assert.equal(draxtonInMonth({ ...validity, fechaFin: undefined }, '2026-10'), null);
});
test('sin fechas, fecha imposible, rango invertido, estado no reconocido: desconocido', () => {
  assert.equal(draxtonInMonth({ fechaFin: null, estado: 'Activo' }, '2026-10'), null);
  assert.equal(draxtonInMonth({ ...validity, fechaInicioServicio: '2026-02-30' }, '2026-10'), null);
  assert.equal(draxtonInMonth({ ...validity, fechaFin: '2025-12-31' }, '2026-10'), null);
  assert.equal(draxtonInMonth({ ...validity, estado: 'no documentado' }, '2026-10'), null);
  const f = fixture(); f.contracts[0].fechaInicioServicio = null; f.contracts[0].fechaInicio = null;
  const r = issue(f, 'CONTRACT_VALIDITY_UNKNOWN'); assert.equal(r.rows[0].cost, null); assert.equal(r.rows[0].margin, null);
});
test('historia con estado actual cancelado se conserva solo con fecha fin explícita', () => {
  assert.equal(draxtonInMonth({ ...validity, estado: 'Cancelado', fechaFin: '2026-11-30' }, '2026-10'), true);
  assert.equal(draxtonInMonth({ ...validity, estado: 'Cancelado', fechaFin: null }, '2026-10'), null);
});
test('fin contractual: precios fijos no prorrogan hasta 2028; fuera de vigencia no se incluye', () => {
  const f = fixture(); f.contracts[0].fechaFin = '2026-09-30';
  assert.deepEqual(adaptIspLibroDraxton(f).rows, []);
});
test('coste desconocido null, no cero ni cifra de referencia; subtotal conocido no margen', () => {
  const f = fixture(); f.monthly[0].costs.PERSONAL.entries[0].amount = null;
  const r = issue(f, 'COST_NOT_ACCREDITED');
  assert.equal(r.rows[0].components.PERSONAL.real, null);
  assert.equal(r.rows[0].knownRealCost, 250);
  assert.equal(r.rows[0].cost, null); assert.equal(r.rows[0].margin, null); assert.equal(r.group.cost, null);
});
test('cobertura incompleta bloquea aunque haya una parte de coste real', () => {
  const f = fixture(); f.monthly[0].costs.PROVEEDOR.complete = false;
  const r = adaptIspLibroDraxton(f);
  assert.equal(r.rows[0].cost, null); assert.equal(r.rows[0].components.PROVEEDOR.knownReal, 200);
  assert.equal(r.rows[0].pending, true);
});
test('lista vacía no acredita cero; ausencia documentada sí', () => {
  const f = fixture(); f.monthly[0].costs.TECNICO = { complete: true, entries: [] };
  issue(f, 'ZERO_NOT_ACCREDITED');
  f.monthly[0].costs.TECNICO.emptyEvidence = { id: 'fixture-empty-technical', reader: 'DRAXTON_GUARDIAS_ASIGNACIONES' };
  const r = adaptIspLibroDraxton(f);
  assert.equal(r.rows[0].components.TECNICO.real, 0); assert.equal(r.rows[0].cost, 500);
});
test('no se aplica al mes anterior la fila de noviembre; DTO exacto contrato/mes', () => {
  const f = fixture(); f.monthly[0].month = '2026-11';
  const r = issue(f, 'CONTRACT_MONTH_MISSING'); assert.equal(r.rows[0].income, null); assert.equal(r.rows[0].cost, null);
});
test('vigencia propia del componente; finalizado se excluye sin repartir por días', () => {
  const f = fixture(); f.monthly[0].costs.PROVEEDOR.entries[0].validity.fechaFin = '2026-09-30';
  assert.equal(adaptIspLibroDraxton(f).rows[0].cost, 350);
  f.monthly[0].costs.PROVEEDOR.entries[0].validity.fechaFin = '2026-10-01';
  assert.equal(adaptIspLibroDraxton(f).rows[0].cost, 550);
});
test('cuota firmada no es real; costes contratado/estimado se separan', () => {
  const f = fixture(); const p = f.monthly[0].costs.PROVEEDOR.entries[0];
  p.state = 'CONTRATADO'; p.evidence[0].reader = 'DRAXTON_CONTRATOS';
  const r = adaptIspLibroDraxton(f);
  assert.equal(r.rows[0].components.PROVEEDOR.contracted, 200); assert.equal(r.rows[0].components.PROVEEDOR.real, null);
  assert.equal(r.rows[0].cost, null); assert.equal(r.rows[0].margin, null);
  p.state = 'ESTIMADO'; p.evidence[0].reader = 'DRAXTON_RENTABILIDAD_MENSUAL';
  assert.equal(adaptIspLibroDraxton(f).rows[0].components.PROVEEDOR.estimated, 200);
});
test('promedio de personal, agregado mensual mixto y cuota no pueden etiquetarse REAL', () => {
  for (const reader of ['DRAXTON_PERSONAL_PROMEDIO', 'DRAXTON_RENTABILIDAD_MENSUAL', 'DRAXTON_CONTRATOS'] as const) {
    const f = fixture(); f.monthly[0].costs.PERSONAL.entries[0].evidence[0].reader = reader;
    issue(f, 'COST_NOT_ACCREDITED');
  }
});
test('ingreso contratado conservado como contraste, nunca margen REAL', () => {
  const f = fixture(); f.monthly[0].income!.state = 'CONTRATADO'; f.monthly[0].income!.evidence[0].reader = 'DRAXTON_CONTRATOS';
  const r = adaptIspLibroDraxton(f);
  assert.equal(r.rows[0].income, 1000); assert.equal(r.rows[0].margin, null);
  assert.equal(r.rows[0].marginOnContractedIncome, 450); assert.equal(r.group.margin, null);
});
test('sustituye fuentes ya incluidas, incluso estimaciones, no suma sobre ellas', () => {
  const f = fixture(); f.existingCosts = [
    { key: 'fixture-original-provider', month: f.month, scope: 'DRAXTON', contratoDraxtonId: 'fixture-contrato-a', component: 'PROVEEDOR', evidence: [{ id: 'fixture-source-PROVEEDOR', reader: 'RENTABILIDAD_FACTURAS' }] },
    { key: 'fixture-original-estimate', month: f.month, scope: 'DRAXTON', contratoDraxtonId: 'fixture-contrato-a', component: 'PROVEEDOR', evidence: [{ id: 'fixture-estimate', reader: 'RENTABILIDAD_FACTURAS' }] },
    { key: 'fixture-unrelated', month: f.month, scope: 'OTHER', contratoDraxtonId: null, component: null, evidence: [] },
  ];
  const r = adaptIspLibroDraxton(f);
  assert.equal(r.rows[0].cost, 550);
  assert.deepEqual(r.replacementPlan.removeExistingKeys, ['fixture-original-estimate', 'fixture-original-provider']);
  assert.equal(r.replacementPlan.strategy, 'REPLACE_CONTRACT_MONTH_COMPONENTS');
});
test('inventario inexistente, ámbito desconocido o enlace débil: bloqueo seguro', () => {
  const f = fixture(); f.existingCostsComplete = false; issue(f, 'EXISTING_COST_INVENTORY_INCOMPLETE');
  const g = fixture(); g.existingCosts = [{ key: 'fixture-unknown', month: g.month, scope: 'UNKNOWN', contratoDraxtonId: null, component: null, evidence: [] }];
  issue(g, 'EXISTING_COST_SCOPE_UNKNOWN');
  g.existingCosts[0].scope = 'DRAXTON'; issue(g, 'EXISTING_COST_STRONG_LINK_REQUIRED');
});
test('fuente equivocadamente declarada ajena se bloquea por ID/evidencia, no importe', () => {
  const f = fixture(); f.existingCosts = [{ key: 'fixture-false-other', month: f.month, scope: 'OTHER', contratoDraxtonId: null, component: null, evidence: [{ id: 'fixture-source-PROVEEDOR', reader: 'RENTABILIDAD_FACTURAS' }] }];
  issue(f, 'EXISTING_COST_SCOPE_CONFLICT');
});
test('misma evidencia personal y técnico nunca se cuenta dos veces', () => {
  const f = fixture(); f.monthly[0].costs.TECNICO.entries[0].evidence[0].id = 'fixture-source-PERSONAL';
  const r = issue(f, 'DUPLICATE_COST_EVIDENCE'); assert.equal(r.rows[0].cost, null); assert.equal(r.rows[0].knownRealCost, 500);
});
test('duplicados contractuales, de mes, componentes y fuentes existentes se rechazan', () => {
  let f = fixture(); f.contracts = [f.contracts[0], { ...f.contracts[0] }]; assert.throws(() => adaptIspLibroDraxton(f), /DUPLICATE_CONTRACT/);
  f = fixture(); f.monthly = [f.monthly[0], f.monthly[0]]; assert.throws(() => adaptIspLibroDraxton(f), /DUPLICATE_CONTRACT_MONTH/);
  f = fixture(); const p = f.monthly[0].costs.PERSONAL; p.entries = [p.entries[0], p.entries[0]]; assert.throws(() => adaptIspLibroDraxton(f), /DUPLICATE_COMPONENT/);
  f = fixture(); f.existingCosts = [0, 1].map(() => ({ key: 'fixture-duplicated', month: f.month, scope: 'OTHER' as const, contratoDraxtonId: null, component: null, evidence: [] })); assert.throws(() => adaptIspLibroDraxton(f), /DUPLICATE_EXISTING_KEY/);
});
test('importe cero explícito es válido; booleanos, NaN, coma y texto vacío no', () => {
  const f = fixture(); f.monthly[0].costs.TECNICO.entries[0].amount = 0; assert.equal(adaptIspLibroDraxton(f).rows[0].cost, 500);
  for (const v of [true, Number.NaN, '', '200,00'] as unknown[]) {
    const g = fixture(); g.monthly[0].costs.PROVEEDOR.entries[0].amount = v as number;
    issue(g, 'COST_NOT_ACCREDITED');
  }
});
test('redondeo a céntimos conserva signo de abonos', () => {
  const f = fixture(); f.monthly[0].costs.PROVEEDOR.entries[0].amount = '-2.345';
  const r = adaptIspLibroDraxton(f); assert.equal(r.rows[0].components.PROVEEDOR.real, -2.35); assert.equal(r.rows[0].cost, 347.65);
});
test('repetición determinista e input inmutable; no doble incremento al volver a llamar', () => {
  const f = fixture(); const before = JSON.stringify(f);
  assert.deepEqual(adaptIspLibroDraxton(f), adaptIspLibroDraxton(f)); assert.equal(JSON.stringify(f), before);
});
test('mes inválido lanza error sin lector ni reloj de fallback', () => {
  const f = fixture(); f.month = '2026-13'; assert.throws(() => adaptIspLibroDraxton(f), /INVALID_MONTH/);
});

test('tipo Servicios Internet no puede convertirse en externalización mediante DTO', () => {
  const f = fixture(); f.contracts[0].tipo = 'Servicios Internet'; f.identities[0].expectedTipo = 'Servicios Internet';
  assert.deepEqual(issue(f, 'INTERNET_CLASSIFICATION_CONFLICT').rows, []);
});
test('cero por promedio o por cuota de contrato no acredita coste REAL', () => {
  const f = fixture(); f.monthly[0].costs.TECNICO = { complete: true, entries: [], emptyEvidence: { id: 'fixture-wrong-empty', reader: 'DRAXTON_CONTRATOS' } };
  issue(f, 'ZERO_NOT_ACCREDITED');
});
test('dos contratos no pueden reutilizar la misma línea de ingreso ni sus costes', () => {
  const f = fixture(); f.contracts = [...f.contracts, { ...f.contracts[0], id: 'fixture-contrato-b' }];
  f.identities = [...f.identities, { ...f.identities[0], contratoDraxtonId: 'fixture-contrato-b' }];
  const m = structuredClone(f.monthly[0]); m.contratoDraxtonId = 'fixture-contrato-b';
  for (const component of ['PROVEEDOR', 'PERSONAL', 'TECNICO'] as const) m.costs[component].entries[0].evidence[0].id += '-b';
  f.monthly = [...f.monthly, m];
  const r = issue(f, 'DUPLICATE_INCOME_EVIDENCE'); assert.equal(r.group.income, null); assert.equal(r.group.margin, null);
});
