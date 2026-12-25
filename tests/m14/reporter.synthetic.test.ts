import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import Reporter from '../../scripts/m14/reporter';
import { screens } from './contracts';
import { PROFILE_KEYS } from '../../scripts/m14/safety.mjs';

const root = mkdtempSync(join(tmpdir(), 'm14-reporter-fixture-'));
test.after(() => rmSync(root, { recursive: true, force: true }));
let sequence = 0;
function run(mode: string, statuses: string[], warnings: string[] = []) {
  const output = join(root, String(sequence++));
  const reporter = new Reporter({ output, mode });
  for (const [index, status] of statuses.entries()) {
    reporter.onTestEnd({ title: `Caso sintético ${index}`, parent: { project: () => ({ name: 'movil-390' }) },
      annotations: warnings.map(w => ({ type: 'aviso-rendimiento', description: w })) } as any,
    { status, errors: status === 'failed' ? [{ message: 'M14_DESBORDE_HORIZONTAL' }] : [], duration: 1, attachments: [] } as any);
  }
  // Even an expected failure marked green by Playwright must not pass M14.
  reporter.onEnd({ status: 'passed' } as any);
  return JSON.parse(readFileSync(join(output, 'resumen.json'), 'utf8'));
}

test('M14 informe sintético correcto nunca permite producción', () => {
  const report = run('synthetic', ['passed']);
  assert.equal(report.ok, true); assert.equal(report.publishAllowed, false);
});
test('M14 un fallo esperado por Playwright sigue bloqueando', () => {
  const report = run('public', ['passed', 'failed']);
  assert.equal(report.ok, false); assert.equal(report.failed, 1); assert.equal(report.publishAllowed, false);
});
test('M14 una omisión bloquea aunque el resto pase', () => {
  const report = run('public', ['passed', 'skipped']);
  assert.equal(report.ok, false); assert.equal(report.skipped, 1); assert.equal(report.publishAllowed, false);
});
test('M14 full parcial no cuenta como una matriz completa', () => {
  const report = run('full', ['passed']);
  assert.equal(report.ok, false); assert.equal(report.coverageComplete, false); assert.equal(report.publishAllowed, false);
  assert.equal(report.expectedTotal, 2 * (PROFILE_KEYS.length * (screens.length + 2) + 1 + 4));
});
test('M14 la agregación full exige todos los casos correctos; fixture de reporte, no auth', () => {
  const report = run('full', Array(2 * (PROFILE_KEYS.length * (screens.length + 2) + 1 + 4)).fill('passed'));
  assert.equal(report.ok, true); assert.equal(report.publishAllowed, true); assert.equal(report.coverageComplete, true);
});
test('M14 un aviso de tiempo no convierte una carga correcta en un fallo', () => {
  const report = run('public', ['passed'], ['Pantalla sintética: 2500 ms; objetivo <2000 ms']);
  assert.equal(report.ok, true); assert.equal(report.rows[0].warnings.length, 1); assert.equal(report.publishAllowed, false);
});
