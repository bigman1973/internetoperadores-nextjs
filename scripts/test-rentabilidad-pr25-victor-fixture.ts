import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { simulateReconciliation, type ReconciliationLine, type ClientGroup } from '../lib/rentabilidad/reconciliation-test-plan';
import { computeBilledLineIncome } from '../lib/rentabilidad/billed-line-income';

// Optional private acceptance data: never imported by the app, never persisted.
// No real customer records or filesystem paths are embedded in CI.
type FixtureLine = ReconciliationLine & { description: string; declaredSaleCents?: string; quantity?: string; unitPrice?: string; approximateCents?: string };
type Document = { provider: string; number: string; month: string; declaredTotalCents: string | null; lines: FixtureLine[]; annualPlanCents?: string; bankServiceCents?: string; bankCommissionCents?: string; excludedInvoice?: string; excludedReason?: string };
type Fixture = { schema: string; environment: string; applyToDatabase: boolean; groups: ClientGroup[]; documents: Document[]; expectedCloudStructureCents: string };
const file = process.env.RENTABILIDAD_PR25_ASSIGNMENT_FIXTURE;
const fixture: Fixture | null = file ? JSON.parse(readFileSync(file, 'utf8')) : null;
const options = { skip: !fixture };
function input(d: Document) {
  return { lines: d.lines.map(({ lineKey, sourceKey, amountCents, destination, clientKey, recipients }) => ({ lineKey, sourceKey, amountCents, destination, clientKey, recipients })), groups: fixture!.groups };
}
function doc(provider: string): Document {
  assert(fixture);
  const d = fixture.documents.find(d => d.provider === provider);
  assert(d, 'FIXTURE_PROVIDER_REQUIRED');
  return d;
}

test('fixture privado: sólo test staging; cabeceras conservadas sin sumar ingresos', options, () => {
  assert.equal(fixture!.schema, 'PR25_VICTOR_TEST_FIXTURE_V1');
  assert.equal(fixture!.environment, 'STAGING_TEST_ONLY');
  assert.equal(fixture!.applyToDatabase, false);
  for (const d of fixture!.documents) {
    const r = simulateReconciliation(input(d));
    const known = d.lines.reduce((s, l) => s + BigInt(l.amountCents ?? '0'), BigInt(0));
    const assigned = Object.values(r.clientGroupTotals).reduce((s, c) => s + BigInt(c), BigInt(0));
    assert(r.fullSumConservation);
    assert.equal(known, assigned + BigInt(r.structureKnownCents));
    if (d.declaredTotalCents !== null) assert.equal(known.toString(), d.declaredTotalCents);
  }
});

test('fixture privado: proveedor íntegro asignado, estructura cero y reparto por cliente no por contrato', options, () => {
  const d = doc('CLOUD_101'), r = simulateReconciliation(input(d));
  assert.equal(r.structureKnownCents, fixture!.expectedCloudStructureCents);
  assert.equal(r.unknownLineKeys.length, 0);
  assert(r.lines.every(l => l.status === 'ALLOCATED'));
  const direct = r.lines.filter(l => l.destination === 'CLIENT');
  assert(direct.every(l => l.allocations.length === 1));
  for (const l of r.lines.filter(l => l.destination === 'SHARED')) {
    assert.equal(l.allocations.length, 6);
    const amounts = l.allocations.map(a => BigInt(a.amountCents));
    assert(amounts.reduce((s, a) => s + a, BigInt(0)) === BigInt(l.amountCents!));
    const sorted = [...amounts].sort((a, b) => a < b ? -1 : a > b ? 1 : 0);
    assert(sorted.at(-1)! - sorted[0] <= BigInt(1));
  }
  const shared = new Map<string, bigint>();
  for (const l of r.lines.filter(l => l.destination === 'SHARED')) for (const a of l.allocations) {
    const key = a.groupKey ? `group:${a.groupKey}` : `client:${a.clientKey}`;
    shared.set(key, (shared.get(key) ?? BigInt(0)) + BigInt(a.amountCents));
  }
  assert.deepEqual([...shared.values()].map(String).sort(), ['2554', '2555', '2555', '2555', '2555', '2555']);
});

test('fixture privado: Google pendiente en estructura y grupo explícito sin fusionar clientes', options, () => {
  const d = doc('GOOGLE_WORKSPACE'), r = simulateReconciliation(input(d));
  const pending = d.lines.filter(l => !l.clientKey && !(l.recipients?.length));
  assert.equal(r.structureKnownCents, pending.reduce((s, l) => s + BigInt(l.amountCents!), BigInt(0)).toString());
  const group = fixture!.groups[0];
  const expected = d.lines.filter(l => l.recipients?.some(a => group.members.includes(a.clientKey))).reduce((s, l) => s + BigInt(l.amountCents!), BigInt(0));
  assert.equal(r.clientGroupTotals[`group:${group.groupKey}`], expected.toString());
  assert(r.lines.filter(l => l.allocations.some(a => a.groupKey === group.groupKey)).every(l => l.allocations.length === 1));
});

test('fixture privado: aproximación de proveedor conserva importe desconocido, no cero ni base exacta', options, () => {
  const d = doc('ACENS'), r = simulateReconciliation(input(d));
  const unknown = d.lines.filter(l => l.amountCents === null || l.amountCents === undefined);
  assert(unknown.length > 0);
  assert.deepEqual(r.unknownLineKeys, unknown.map(l => l.lineKey).sort());
  for (const l of unknown) {
    const out = r.lines.find(a => a.lineKey === l.lineKey)!;
    assert.equal(out.status, 'UNKNOWN_AMOUNT');
    assert.equal(out.amountCents, undefined);
    assert.equal(out.allocations.length, 0);
  }
});

test('fixture privado: cantidades declaradas se calculan en núcleo decimal, sin afirmar integración de censo', options, () => {
  let count = 0;
  for (const d of fixture!.documents) for (const l of d.lines) if (l.quantity && l.unitPrice) {
    const result = computeBilledLineIncome({ invoiceId: `TEST_ONLY:${d.number}`, lineId: l.lineKey, quantity: l.quantity, unitPrice: l.unitPrice, discountKind: 'NONE' });
    assert.equal(result.status, 'KNOWN');
    assert.equal(result.netCents, l.declaredSaleCents);
    count++;
  }
  assert(count >= 2);
});

test('fixture privado: servicio anual y comisión incluidos una vez; documento impagado excluido', options, () => {
  const d = doc('DACAST'), r = simulateReconciliation(input(d));
  assert.equal(d.month, '2026-10');
  assert(d.excludedInvoice && d.excludedInvoice !== d.number && d.excludedReason);
  assert(d.annualPlanCents && d.bankServiceCents && d.bankCommissionCents);
  assert.equal(BigInt(d.bankServiceCents) + BigInt(d.bankCommissionCents), BigInt(d.declaredTotalCents!));
  assert.equal(Object.values(r.clientGroupTotals).reduce((s, c) => s + BigInt(c), BigInt(0)).toString(), d.declaredTotalCents);
  assert.equal(r.structureKnownCents, '0');
  assert.equal(r.lines.length, 1);
  assert(BigInt(d.annualPlanCents) > BigInt(d.declaredTotalCents!));
});

test('fixture privado: replay JSON y orden no cambian reparto ni fuente', options, () => {
  for (const d of fixture!.documents) {
    const original = JSON.stringify(d);
    const source = input(d), first = simulateReconciliation(source);
    assert.deepEqual(first, simulateReconciliation(JSON.parse(JSON.stringify(source))));
    const reversed = { groups: [...source.groups].reverse().map(g => ({ ...g, members: [...g.members].reverse() })), lines: [...source.lines].reverse().map(l => ({ ...l, recipients: l.recipients ? [...l.recipients].reverse().map(a => ({ ...a, contractCodes: a.contractCodes ? [...a.contractCodes].reverse() : undefined })) : undefined })) };
    assert.deepEqual(first, simulateReconciliation(reversed));
    assert.equal(JSON.stringify(d), original);
  }
});
