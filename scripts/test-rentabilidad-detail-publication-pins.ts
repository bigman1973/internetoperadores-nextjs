import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

/** SYNTHETIC_OFFLINE_ONLY: exact frozen SQL/oracle for the STAGING batch pins. */
const root = resolve(__dirname, '..');
const source = readFileSync(resolve(root, 'lib/rentabilidad/detail-cache-store.ts'), 'utf8');
const names = ['facturas','facturas_emitidas','facturas_recibidas','vinculaciones_facturas',
  'componentes_venta_servicio','proveedores_venta_referencia','contratos_draxton','empresas_grupo_draxton',
  'clientes_web','contratos_proveedor_draxton','rentabilidad_snapshots','rentabilidad_versiones','rentabilidad_lineas',
  'historial_ubicaciones_facturas_recibidas','soportes_confirming_draxton','imputaciones_coste_cliente',
  'repartos_coste_cliente','documentos_coste_operadora','fuentes_coste_operadora'];
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const sourceHash = (rows: string, fingerprint: string) => hash({ rows, fingerprint });

test('batch pins SQL is closed, positional, ordered and uses exact row_to_json formula', () => {
  const block = source.match(/if\(batchStage\) \{([\s\S]*?)\n    return result;/)?.[1];
  assert(block, 'batch sourcePins branch missing');
  assert.match(block, /STAGE_PINS\.map\(\(table,index\)=>/);
  assert.match(block, /SELECT \$\{index\}::int AS pin_index,'\$\{table\}'::text AS table_name,count\(\*\)::text AS rows/);
  assert.match(block, /md5\(coalesce\(string_agg\(row_to_json\(r\)::text,'' ORDER BY row_to_json\(r\)::text COLLATE "C"\),''\)\)/);
  assert.match(block, /FROM public\."\$\{table\}" r/);
  assert.match(block, /ORDER BY pin_index LIMIT \$\{STAGE_PINS\.length\}/);
  assert.match(block, /rows\.length!==STAGE_PINS\.length/);
  assert.match(block, /row\.table_name!==STAGE_PINS\[row\.pin_index\]/);
  assert.match(block, /seen\.has\(row\.table_name\)/);
});

function pgFingerprint(rows: unknown[]): string {
  // Frozen model: row_to_json(r)::text preserves JSON scalar/null/unicode text;
  // ORDER BY ... COLLATE "C" sorts the complete row text bytewise.
  const texts = rows.map(row => JSON.stringify(row)).sort((a, b) => Buffer.from(a).compare(Buffer.from(b)));
  return createHash('md5').update(texts.join('')).digest('hex');
}
function validate(result: any[], expected = names) {
  if (result.length !== expected.length) throw Error('DETAIL_CACHE_PIN_INVALID');
  const seen = new Set<string>();
  const pins: Record<string, string> = {};
  for (const row of result) {
    if (!Number.isInteger(row.pin_index) || row.pin_index < 0 || row.pin_index >= expected.length
      || row.table_name !== expected[row.pin_index] || seen.has(row.table_name)
      || !/^\d+$/.test(row.rows) || !Number.isSafeInteger(Number(row.rows))
      || !/^[a-f0-9]{32}$/.test(row.fingerprint)) throw Error('DETAIL_CACHE_PIN_INVALID');
    seen.add(row.table_name); pins[row.table_name] = sourceHash(row.rows, row.fingerprint);
  }
  if (seen.size !== expected.length) throw Error('DETAIL_CACHE_PIN_INVALID');
  return pins;
}

function fixtureRows() {
  return [
    { id: 'á😀', value: null, order: 2 },
    { id: '"\\\n', value: 0, order: 1 },
    { id: 'z', value: false, order: 3 },
    { id: 'a', value: '9007199254740993', order: null },
  ];
}

test('frozen oracle preserves Unicode/null/order and sourceHash per table', () => {
  const rows = fixtureRows(), fingerprint = pgFingerprint(rows);
  assert.equal(fingerprint, pgFingerprint([...rows].reverse()));
  assert.notEqual(fingerprint, pgFingerprint(rows.slice(0, 3)));
  const result = names.map((table_name, pin_index) => ({ pin_index, table_name, rows: String(rows.length), fingerprint }));
  const pins = validate(result);
  assert.equal(Object.keys(pins).length, names.length);
  assert.equal(pins.facturas, sourceHash('4', fingerprint));
});

test('batch validator rejects cardinality, dedupe/index, rows and fingerprint corruption', () => {
  const good = names.map((table_name, pin_index) => ({ pin_index, table_name, rows: '4', fingerprint: 'a'.repeat(32) }));
  const cases = [
    good.slice(0, -1),
    good.map((r, i) => i === 1 ? { ...r, pin_index: 0 } : r),
    good.map((r, i) => i === 2 ? { ...r, table_name: names[3] } : r),
    good.map((r, i) => i === 3 ? { ...r, rows: '-1' } : r),
    good.map((r, i) => i === 4 ? { ...r, rows: '9007199254740993' } : r),
    good.map((r, i) => i === 5 ? { ...r, fingerprint: 'A'.repeat(32) } : r),
    good.map((r, i) => i === 6 ? { ...r, fingerprint: 'a'.repeat(31) } : r),
  ];
  for (const candidate of cases) assert.throws(() => validate(candidate), /DETAIL_CACHE_PIN_INVALID/);
});

test('production and default sequential sourcePins contracts remain present', () => {
  assert.match(source, /async function sourcePins\(tx:Tx,environment:DetailEnvironment,batchStage=false\)/);
  assert.match(source, /for\(const table of STAGE_PINS\)/);
  assert.match(source, /sourcePins\(tx,environment\)/);
  assert.match(source, /sourcePins\(tx,p\.environment,p\.environment==='STAGING'\)/);
});
