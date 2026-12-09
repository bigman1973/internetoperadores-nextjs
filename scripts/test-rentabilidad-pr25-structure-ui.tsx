import assert from 'node:assert/strict';
import test from 'node:test';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import StructureGroupPanel from '../app/admin/rentabilidad/StructureGroupPanel';
import type { PublicStructureReport } from '../lib/rentabilidad/fast-summary';

const amounts = (overrides: Partial<PublicStructureReport['yearly']> = {}) => ({
  amountCents: '-1250', knownCents: '-1250', estimatedCents: '0', pendingCents: '0', unknownLines: 0, pendingLines: 0,
  pending: false, groupCostCents: '-1250', nativeGroupCostCents: '-1250', clientAssignedCents: '0', structureCents: '-1250',
  reconciliationDeltaCents: '0', providers: { VODAFONE: '-1250' },
  groupCostReconciliation: { groupCents: '-1250', clientAssignedCents: '0', structureCents: '-1250', differenceCents: '0' }, ...overrides,
});
const report: PublicStructureReport = {
  version: 'PR25_LFGD_STRUCTURE_V2', label: 'Estructura grupo LFGD', scope: 'four-providers', providers: ['VODAFONE'], closedThrough: '2026-10',
  noClientProductAllocation: true, controls: { monthly: true, yearly: true, lineLevel: true, noClientProductAllocation: true, scope: 'four-providers' },
  monthly: { '2026-10': amounts(), '2026-11': amounts({ unknownLines: 1, pendingLines: 1, pending: true, pendingCents: '500', amountCents: '-750' }) }, yearly: amounts({ unknownLines: 1, pendingLines: 1, pending: true, pendingCents: '500', amountCents: '-750' }),
  lines: [
    { key: 'oct', provider: 'VODAFONE', month: '2026-10', amountCents: '-1250', state: 'REAL', label: 'Estructura grupo LFGD', scope: 'internal', invoiceNumber: 'F-10', invoiceDate: null, description: 'Servicio interno' },
    { key: 'nov', provider: 'VODAFONE', month: '2026-11', amountCents: null, state: 'PENDIENTE', label: 'Estructura grupo LFGD', scope: 'unknown', invoiceNumber: null, invoiceDate: null, description: 'Detalle pendiente' },
  ],
};

test('monthly structure panel renders only selected month and safe signed euros', () => {
  const html = renderToStaticMarkup(<StructureGroupPanel report={report} period="2026-10" />);
  assert.match(html, /Estructura grupo LFGD/);
  assert.match(html, /-12,50\s?€/);
  assert.match(html, /F-10/);
  assert.doesNotMatch(html, /Detalle pendiente/);
});

test('annual structure panel renders closed-through lines only and preserves unknown as pending', () => {
  const html = renderToStaticMarkup(<StructureGroupPanel report={report} period="2026-12" annual />);
  assert.match(html, /enero–octubre 2026/);
  assert.match(html, /1 línea sin importe conocido/);
  assert.match(html, /Pendiente · no es cero/);
  assert.doesNotMatch(html, /noviembre 2026/);
});

test('structure panel fails closed when overlay is absent or controls are unsafe', () => {
  assert.equal(renderToStaticMarkup(<StructureGroupPanel period="2026-10" />), '');
  assert.equal(renderToStaticMarkup(<StructureGroupPanel period="2026-10" report={{ ...report, controls: { ...report.controls, noClientProductAllocation: false as true } }} />), '');
});
