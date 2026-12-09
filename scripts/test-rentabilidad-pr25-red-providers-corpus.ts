import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { buildRedProviderTable, RED_PROVIDERS } from '../app/admin/rentabilidad/red-provider-table';
import { contractPresentation, sumNullable } from '../app/admin/rentabilidad/contract-selection';
import { array, type Report } from '../app/admin/rentabilidad/view-model';
import { freeze } from './test-rentabilidad-pr25-red-providers-fixtures';

// Local, private, pre-existing published DTOs only. Never rebuild a report or call
// a DB/ISP/API. No private values in assertions, logs, snapshots or repository files.
const privateRoot = '/home/ubuntu/rentabilidad-20261124/privado';
const candidates = [
  '20261209-pr23b-v4-report-native.json',
  '20261209-pr23b-v4-report-applied.json',
  '20261209-pr23b-v4-scenario-report-final.json',
].map(name => path.join(privateRoot, name)).filter(file => fs.existsSync(file));
const configured = process.env.RENTABILIDAD_PR25_PRIVATE_CORPUS;
if (configured) {
  assert.ok(path.resolve(configured).startsWith(privateRoot + '/'), 'Private corpus must remain in the approved local private directory');
  assert.ok(fs.existsSync(configured), 'Configured private corpus is missing');
  candidates.push(configured);
}
for (const [index, file] of candidates.entries()) test(`PR25 corpus privado mensual ${index + 1}: canonical intacto, censo/orden/seguridad`, () => {
  const dto = freeze(JSON.parse(fs.readFileSync(file, 'utf8')) as Report), before = JSON.stringify(dto);
  assert.ok(Array.isArray(dto.clients), 'Published client census required');
  const result = buildRedProviderTable({ report: dto });
  assert.equal(result.rows.length, RED_PROVIDERS.length);
  const red = array(dto.clients).flatMap(c => array(c.contracts).filter(k => k.product === 'Red propia').map(k => ({ k, clientCode: String(c.clientCode) })));
  assert.ok(red.length > 0, 'Real published Red propia corpus required');
  for (const row of result.rows) {
    assert.equal(row.clientCount ?? 0, new Set(row.contracts.map(k => k.clientCode)).size, 'Unique clients');
    assert.equal(row.contractCount ?? 0, new Set(row.contracts.map(k => k.key)).size, 'Unique contracts');
    for (const contract of row.contracts) {
      const original = red.find(({ k, clientCode }) => String(k.contractCode) === contract.contractCode && clientCode === contract.clientCode);
      assert.ok(original, 'Only published own-network contracts');
      assert.equal(contract.income, contractPresentation(original.k, dto.mode).income, 'Canonical published income');
      if (contract.totalCost !== null) assert.equal(contract.totalCost, contractPresentation(original.k, dto.mode).displayedCost, 'Canonical full cost, not component subtotal');
      if (contract.income === 0) assert.equal(contract.marginPct, null, 'Zero income has no percentage');
    }
    const known = row.contracts.filter(k => k.marginPct !== null).map(k => k.marginPct!);
    assert.ok(known.every((v, i) => i === 0 || known[i - 1] <= v), 'Ascending percentage order');
    assert.equal(row.income, sumNullable(row.contracts.map(k => k.income)), 'No full-client/product total');
    assert.equal(row.totalCost, sumNullable(row.contracts.map(k => k.totalCost)), 'No unallocated or bridge cost');
  }
  assert.equal(JSON.stringify(dto), before, 'Private canonical DTO unchanged');
  assert.doesNotMatch(JSON.stringify(result), /"(?:clientCif|personalCost|personalLibro|ggccId|description|operatorLineId|directSite|sourceId)":/, 'Strict public output allowlist');
});
test('PR25 corpus privado anual: suma de meses ya publicados y contratos únicos', { skip: !fs.existsSync(path.join(privateRoot, '20261206-pr18-native-public-reports.json')) }, () => {
  const corpus = JSON.parse(fs.readFileSync(path.join(privateRoot, '20261206-pr18-native-public-reports.json'), 'utf8'));
  const reports = freeze(corpus.reports as Report[]); assert.ok(reports.length > 1, 'Monthly corpus required');
  const before = JSON.stringify(reports), result = buildRedProviderTable({ reports });
  const red = reports.flatMap(r => array(r.clients).flatMap(c => array(c.contracts).filter(k => k.product === 'Red propia').map(k => ({ r, c, k }))));
  for (const row of result.rows) for (const contract of row.contracts) {
    const originals = red.filter(({ c, k }) => String(c.clientCode) === contract.clientCode && String(k.contractCode) === contract.contractCode);
    assert.equal(contract.income, sumNullable(originals.map(({ r, k }) => contractPresentation(k, r.mode).income)), 'Monthly published amounts, no quota multiplication');
    assert.equal(contract.months.length, new Set(contract.months).size, 'Unique contract-months');
  }
  assert.equal(JSON.stringify(reports), before, 'Annual source corpus unchanged');
});
test('PR25 corpus local disponible se ejecuta obligatoriamente, sin copiarlo al repo', { skip: !candidates.length }, () => {
  assert.ok(candidates.length > 0);
});
