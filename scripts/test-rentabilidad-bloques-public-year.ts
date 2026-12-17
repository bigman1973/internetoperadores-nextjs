import assert from 'node:assert/strict';
import test from 'node:test';
import { projectEstimatedPublicPersonal, reviewedDraxtonOneOff, PUBLIC_YEAR_PERSONAL_POLICY, type PublicYearPersonal } from '../lib/rentabilidad/bloques-public-year';
import { assertBusinessBlocksSelect, readBusinessBlocksSource } from '../lib/rentabilidad/bloques-reader';
import { assertRentabilidadSqlPrivacy } from './rentabilidad-sql-privacy-test-helper';

// STAGING / OFFLINE ONLY. No environment, DB, network, Prisma client, writes or build.
// The real reader and engine run against a closed, rejecting SELECT mock.
const POOL = BigInt("858760");
const IO = 'Red propia', DRAX = 'Draxton telecomunicaciones';
const contracts = () => [
  { contractCode: 'io-1', product: IO, endDate: null, startDate: '2025-01-01', active: true },
  { contractCode: 'io-2', product: IO, endDate: null, startDate: '2026-01-31', active: true },
  { contractCode: 'd-1', product: DRAX, description: 'Internet FTTO', endDate: null, startDate: '2026-01-01', active: true },
];
const products = (io = 900, draxton = 100) => [
  { product: IO, rawIncome: io, rawCost: 40, sources: [] },
  { product: DRAX, rawIncome: draxton, rawCost: 10, sources: [] },
];
const month = (key = '2026-01', io = 900, draxton = 100) => ({ month: key, products: products(io, draxton) });
// Independent integer oracle: combine two exact rational weights, then round half up once.
function expected(ioCents: bigint, draxtonCents: bigint, ioCount: bigint, draxtonCount: bigint) {
  const revenue = ioCents + draxtonCents, count = ioCount + draxtonCount;
  const denominator = BigInt("2") * revenue * count;
  const numerator = POOL * draxtonCents * count + POOL * draxtonCount * revenue;
  const d = (BigInt("2") * numerator + denominator) / (BigInt("2") * denominator);
  return { io: POOL - d, draxton: d };
}
function assertSplit(value: PublicYearPersonal | undefined, ioCents: bigint, draxtonCents: bigint, ioCount: bigint, draxtonCount: bigint) {
  assert.ok(value, 'Debe existir un reparto con ambos ejes conocidos');
  const target = expected(ioCents, draxtonCents, ioCount, draxtonCount);
  assert.equal(value.poolCents, POOL.toString());
  assert.equal(value.ioTelecomCents, target.io.toString());
  assert.equal(value.draxtonGroupCents, target.draxton.toString());
  assert.equal(BigInt(value.ioTelecomCents) + BigInt(value.draxtonGroupCents), POOL);
  assert.equal(value.estimated, true);
  assert.match(value.basis, /ESTIMADO/);
  assert.match(value.basis, /50 % facturación del ámbito y 50 % contratos vigentes sin baja/);
  assert.match(value.basis, /no plantilla ni cierre histórico/);
}

test('política pública 05dic: 8.587,60 mensuales y fórmula 50 % ingreso + 50 % contratos, céntimo exacto', () => {
  assert.match(PUBLIC_YEAR_PERSONAL_POLICY, /^2026-12-05\./);
  const result = projectEstimatedPublicPersonal([month()], contracts(), []);
  assertSplit(result['2026-01'], BigInt("90000"), BigInt("10000"), BigInt("2"), BigInt("1"));
  assert.notEqual(result['2026-01'].draxtonGroupCents, (POOL / BigInt("2")).toString(), 'No es reparto fijo entre dos bloques');
});

test('doce meses de 2026 mantienen su facturación propia y la bolsa exacta, sin depender del reloj', () => {
  const months = Array.from({ length: 12 }, (_, i) => month(`2026-${String(i + 1).padStart(2, '0')}`, 100 + i * 13, 7 + i * 3));
  const result = projectEstimatedPublicPersonal(months, contracts(), []);
  assert.equal(Object.keys(result).length, 12);
  for (let i = 0; i < months.length; i++) assertSplit(result[months[i].month], BigInt((100 + i * 13) * 100), BigInt((7 + i * 3) * 100), BigInt("2"), BigInt("1"));
  assert.equal(Object.values(result).reduce((n, p) => n + BigInt(p.poolCents), BigInt("0")), POOL * BigInt("12"));
});

test('redondeo racional conserva céntimos en ingresos y censos no divisibles', () => {
  for (const [io, d] of [[1, 2], [101, 307], [2941055, 5159]]) {
    const rows = [...contracts(), { contractCode: 'd-2', product: DRAX, description: 'Internet', endDate: null }];
    const key = '2026-08';
    assertSplit(projectEstimatedPublicPersonal([month(key, io / 100, d / 100)], rows, [])[key], BigInt(io), BigInt(d), BigInt("2"), BigInt("2"));
  }
});

test('rawIncome prevalece sobre income legado; costes y propiedades irrelevantes no alteran pesos', () => {
  const input = month();
  input.products = input.products.map(p => ({ ...p, income: 999999, rawCost: -999999, cost: 888888, privatePayroll: 'SYNTHETIC-IGNORED' }));
  assertSplit(projectEstimatedPublicPersonal([input], contracts(), [])['2026-01'], BigInt("90000"), BigInt("10000"), BigInt("2"), BigInt("1"));
  const legacy = { month: '2026-01', products: [{ product: IO, income: 900 }, { product: DRAX, income: 100 }] };
  assertSplit(projectEstimatedPublicPersonal([legacy], contracts(), [])['2026-01'], BigInt("90000"), BigInt("10000"), BigInt("2"), BigInt("1"));
});

test('excluye externalización, Servicios IT y fuera de ámbito tanto del ingreso IO como del censo', () => {
  const excluded = [
    { product: 'Servicios IT', rawIncome: 999999 },
    { product: IO, description: 'Externalización de personal', rawIncome: 999999 },
    { product: IO, tariff: 'Servicios IT', rawIncome: 999999 },
    { product: IO, scope: 'FUERA_AMBITO', rawIncome: 999999 },
    { product: 'Producto desconocido', rawIncome: 999999 },
  ];
  const input = { ...month(), products: [...products(), ...excluded] };
  const rows = [...contracts(), ...excluded.map((p, i) => ({ ...p, contractCode: `excluded-${i}`, endDate: null }))];
  assertSplit(projectEstimatedPublicPersonal([input], rows, [])['2026-01'], BigInt("90000"), BigInt("10000"), BigInt("2"), BigInt("1"));
});

test('regresión de ámbito: tampoco un producto Draxton con externalización explícita puede aportar ingreso', () => {
  const input = { ...month(), products: [...products(), { product: DRAX, description: 'Externalización Servicios IT', rawIncome: 999999 }] };
  assertSplit(projectEstimatedPublicPersonal([input], contracts(), [])['2026-01'], BigInt("90000"), BigInt("10000"), BigInt("2"), BigInt("1"));
});

test('censo vigente: baja no nula excluye aunque sea futura; active/activo false excluyen', () => {
  const rows = [...contracts(),
    { contractCode: 'ended', product: IO, endDate: '2025-12-31' },
    { contractCode: 'end-future', product: IO, endDate: '2027-01-01' },
    { contractCode: 'end-empty', product: IO, endDate: '' },
    { contractCode: 'inactive', product: IO, endDate: null, active: false },
    { contractCode: 'inactivo', product: IO, endDate: null, activo: false },
    { codigoContratoIsp: 'baja-alias', productoId: IO, fechaBaja: '2026-12-31' },
  ];
  assertSplit(projectEstimatedPublicPersonal([month()], rows, [])['2026-01'], BigInt("90000"), BigInt("10000"), BigInt("2"), BigInt("1"));
});

test('fecha fin ausente/undefined no equivale a null; admite alias nativo con fechaBaja null', () => {
  const rows = [...contracts(), { contractCode: 'no-end', product: IO }, { contractCode: 'undefined-end', product: IO, endDate: undefined },
    { codigoContratoIsp: 'alias', productoId: IO, fechaBaja: null, fechaAlta: '2026-01-01', activo: true }];
  assertSplit(projectEstimatedPublicPersonal([month()], rows, [])['2026-01'], BigInt("90000"), BigInt("10000"), BigInt("3"), BigInt("1"));
});

test('alta posterior al cierre mensual no cuenta; último día sí; sin alta es ESTIMADO, no histórico certificado', () => {
  const rows = [...contracts(), { contractCode: 'new-feb', product: IO, startDate: '2026-02-01', endDate: null },
    { contractCode: 'next-year', product: IO, startDate: '2027-01-01', endDate: null },
    { contractCode: 'unknown-start', product: DRAX, description: 'Internet', endDate: null }];
  const result = projectEstimatedPublicPersonal([month(), month('2026-02')], rows, []);
  assertSplit(result['2026-01'], BigInt("90000"), BigInt("10000"), BigInt("2"), BigInt("2"));
  assertSplit(result['2026-02'], BigInt("90000"), BigInt("10000"), BigInt("3"), BigInt("2"));
  assert.match(result['2026-01'].basis, /fechas disponibles como referencia estimada/);
});

test('códigos repetidos no inflan el censo y códigos vacíos no cuentan', () => {
  const rows = contracts();
  assertSplit(projectEstimatedPublicPersonal([month()], [...rows, ...rows, { product: IO, endDate: null }], [])['2026-01'], BigInt("90000"), BigInt("10000"), BigInt("2"), BigInt("1"));
});

test('clasificación pública ancla producto/Internet de Draxton sin introducir importes o fechas de la foto', () => {
  const rows = contracts().map(c => c.contractCode === 'd-1' ? { ...c, product: 'Servicios IT', description: 'Contrato nativo sin etiqueta Internet' } : c);
  const classified = [{ contractCode: 'd-1', product: DRAX, description: 'Internet FTTO', rawIncome: 999999, endDate: '2025-01-01' }];
  assertSplit(projectEstimatedPublicPersonal([month()], rows, classified)['2026-01'], BigInt("90000"), BigInt("10000"), BigInt("2"), BigInt("1"));
});

test('meses fuera de 2026 o mal formados no crean repartos ni contaminan enero', () => {
  const ignored = ['2025-12', '2027-01', '2026-00', '2026-13', '2026-1', '2026-01-01', '', 'irrelevant', null, undefined, 123];
  const result = projectEstimatedPublicPersonal([month(), ...ignored.map(key => ({ month: key, products: products(999999, 999999) }))], contracts(), []);
  assert.deepEqual(Object.keys(result), ['2026-01']);
  assertSplit(result['2026-01'], BigInt("90000"), BigInt("10000"), BigInt("2"), BigInt("1"));
});

test('sin eje de facturación o censo retiene el reparto; no roba ingresos de otro mes ni inventa 50/50', () => {
  for (const value of [null, undefined, '', true, 'not-money', Infinity, NaN]) {
    const input = { month: '2026-01', products: [{ product: IO, rawIncome: value, income: 999999 }] };
    assert.deepEqual(projectEstimatedPublicPersonal([input], contracts(), []), {});
  }
  assert.deepEqual(projectEstimatedPublicPersonal([month('2026-01', 0, 0)], contracts(), []), {});
  assert.deepEqual(projectEstimatedPublicPersonal([month()], [], []), {});
  const result = projectEstimatedPublicPersonal([month(), month('2026-02', 0, 0)], contracts(), []);
  assert.deepEqual(Object.keys(result), ['2026-01']);
});

test('no modifica entradas ni publica propiedades privadas sintéticas', () => {
  const input = [month()], rows = contracts(), anchors: any[] = [];
  (rows[0] as any).employeeId = 'SYNTHETIC-PRIVATE';
  const before = JSON.stringify([input, rows, anchors]);
  const result = projectEstimatedPublicPersonal(input, rows, anchors);
  assert.equal(JSON.stringify([input, rows, anchors]), before);
  assert.doesNotMatch(JSON.stringify(result), /employeeId|SYNTHETIC-PRIVATE/);
});

test('enero sin ingreso Internet Draxton y sin sus contratos vigentes asigna toda la bolsa IO, siempre ESTIMADO', () => {
  const rows = contracts().map(c => c.product === DRAX ? { ...c, endDate: '2026-10-31' } : c);
  const result = projectEstimatedPublicPersonal([month('2026-01', 900, 0)], rows, []);
  assertSplit(result['2026-01'], BigInt("90000"), BigInt("0"), BigInt("2"), BigInt("0"));
  assert.equal(result['2026-01'].ioTelecomCents, '858760');
  assert.equal(result['2026-01'].draxtonGroupCents, '0');
});

test('agosto con ingreso Internet pero censo actual Draxton con baja sólo aporta su mitad de facturación', () => {
  const rows = contracts().map(c => c.product === DRAX ? { ...c, endDate: '2026-10-31' } : c);
  const result = projectEstimatedPublicPersonal([month('2026-08', 900, 6429.04)], rows, []);
  assertSplit(result['2026-08'], BigInt("90000"), BigInt("642904"), BigInt("2"), BigInt("0"));
  assert.match(result['2026-08'].basis, /contratos 2 \/ 0/);
  assert.match(result['2026-08'].basis, /no plantilla ni cierre histórico/);
});

const reviewed = () => ({ isp_gestion_id: 53494, number: 'DRAX26/71', series: 'DRAX', date: '2026-08-15', base: '17600.00', total: '21296.00', client_name: 'DRAXTON POWERTRAIN & CHASSIS, S.L.' });

test('DRAX26/71 sólo con tuple completo: no recurrente provisional, detalle pendiente y NO prueba de Atxondo', () => {
  const result = reviewedDraxtonOneOff(reviewed());
  assert.ok(result);
  assert.equal(result.subgroup, 'Draxton no recurrente · detalle pendiente');
  assert.match(result.note, /PROVISIONAL/);
  assert.match(result.note, /naturaleza y periodo del detalle pendientes/);
  assert.match(result.note, /No se acredita proyecto, instalación, varios meses ni Atxondo/);
  assert.match(result.note, /excluido del margen mientras su coste sea pendiente/);
  assert.deepEqual(reviewedDraxtonOneOff({ ...reviewed(), isp_gestion_id: '53494', date: '2026-08-15T12:00:00Z', base: 17600, total: 21296 }), result);
});

test('DRAX26/71 negativos: cada elemento de la tuple es obligatorio y no hay fuzzy por importe/nombre', () => {
  const changes = [
    { isp_gestion_id: 53495 }, { isp_gestion_id: null }, { number: 'DRAX26/72' }, { number: 'DRAX26/71 ' },
    { series: 'drax' }, { series: 'DRAX26' }, { date: '2026-08-14' }, { date: '2026-08-16' },
    { base: 17600.01 }, { base: -17600 }, { base: true }, { total: 21296.01 }, { total: -21296 },
    { client_name: 'DRAXTON POWERTRAIN & CHASSIS SL' }, { client_name: 'draxton powertrain & chassis, s.l.' },
    { client_name: 'DRAXTON POWERTRAIN & CHASSIS, S.L. ' },
  ];
  for (const change of changes) assert.equal(reviewedDraxtonOneOff({ ...reviewed(), ...change }), undefined, JSON.stringify(change));
  for (const key of Object.keys(reviewed())) {
    const row: Record<string, unknown> = { ...reviewed() }; delete row[key];
    assert.equal(reviewedDraxtonOneOff(row), undefined, `Falta ${key}`);
  }
});

const monthlyCost = (cost: number) => ({ cost, knownCost: 0, complete: true, includesInternetDraxton: false, includesCommercialCommission: true, includesSharedPersonalPool: false });
const annualMonths = () => Array.from({ length: 12 }, (_, i) => ({
  month: `2026-${String(i + 1).padStart(2, '0')}`,
  products: products(900 + i * 10, 100 + i * 5).map((p, index) => ({ ...p, rawCost: index === 0 ? 40 + i : 10 + i, income: 999999, cost: 999999 })),
}));
const legacyReport = (period: string) => ({
  period, mode: 'real',
  monthly: [{ month: period, products: products(888888, 777777), imputaciones: { totals: { poolCents: '1' }, blockPools: { ioTelecomCents: '1', draxtonGroupCents: '0' } } }],
  clients: [], businessBlockMonthlyCosts: { [period]: monthlyCost(4444) },
  controls: { sourceHash: 'legacy-not-annual' }, privatePayroll: { employeeId: 'SYNTHETIC-PRIVATE-READER' },
});
type ReadCall = { sql: string; args: unknown[] };
async function readerFixture(period: string, options: { census?: any[]; annual?: any[]; costs?: Record<string, any>; selectedIT?: any[]; snapshotIT?: any[]; projects?: boolean } = {}) {
  const calls: ReadCall[] = [], censusOffsets: number[] = [];
  const annual = options.annual ?? annualMonths();
  const costs = options.costs ?? Object.fromEntries(annualMonths().map((m, i) => [m.month, monthlyCost(200 + i * 10)]));
  const census = options.census ?? contracts();
  const report = { ...legacyReport(period), ...(options.selectedIT ? { contracts: options.selectedIT } : {}) }, before = JSON.stringify(report);
  const result = await readBusinessBlocksSource(async (sql, args = []) => {
    calls.push({ sql, args });
    assertBusinessBlocksSelect(sql);
    assert.match(sql.trim(), /^SELECT\b/i);
    assert.match(sql, /\bLIMIT \d+/i);
    assert.doesNotMatch(sql, /SELECT\s+(?:\w+\.)?\*|\b(?:INSERT|UPDATE|DELETE|CREATE|ALTER|DROP|TRUNCATE|COPY|CALL)\b|;/i);
    assertRentabilidadSqlPrivacy(sql);
    assert.doesNotMatch(sql, /imputacionesConfigPrivado|privatePayroll|employeeId/i);
    if (sql.includes('current_database()')) return [{ db: 'io_staging_finanzas', usuario: 'io_staging_finanzas', readonly: 'on' }];
    // Annual and standard reads MUST NOT share a generic rentabilidad_snapshots route.
    if (/\bAS annual_monthly\b/.test(sql)) {
      assert.doesNotMatch(sql, /DISTINCT ON/);
      assert.match(sql, /s\.kind='PROYECCION'/);
      assert.match(sql, /ORDER BY s\.created_at DESC,s\.version DESC,s\.id DESC LIMIT 1$/);
      assert.match(sql, /s\.payload->'businessBlockMonthlyCosts' AS monthly_costs/);
      assert.match(sql, /AS scope_contracts/);
      assert.doesNotMatch(sql, /SELECT[^\n]*\bs\.payload\s*(?:,|FROM|$)/i);
      assert.match(sql, /AS project_references/);
      assert.match(sql, /knownLegacyExcludedAnalyticIncome/);
      assert.deepEqual(args, ['2026-01', '2027-01']);
      return [{ id: 'annual-public', month: '2026-12', version: 42, source_hash: 'same-public-year', monthly_costs: costs,
        annual_monthly: annual, scope_contracts: [{ contractCode: 'd-1', product: DRAX, description: 'Internet FTTO' }],
        project_references: options.projects ? [{ key: 'draxton:billing:20261202:noviembre', enabled: true, schema: 'draxton-billing-supplement-20261202-v1',
          projects: [{ invoiceNumber: 'DRAX26/96', date: '2026-10-15', base: 42.27 }] }] : [] }];
    }
    if (/^SELECT DISTINCT ON \(s\.month\)/.test(sql)) {
      assert.match(sql, /LIMIT 12$/);
      assert.deepEqual(args, ['2026-01', '2027-01']);
      return annualMonths().map(m => ({ id: `old-${m.month}`, month: m.month, version: 1, contracts: options.snapshotIT ?? [], product_sources: [],
        comparison_products: [], comparison_personal: { poolCents: '2', ioTelecomCents: '1', draxtonGroupCents: '1' },
        monthly_contract_cost: monthlyCost(3333), draxton: { income: 999999, cost: 999999 } }));
    }
    if (sql.includes("v.kind='contract'")) {
      assert.match(sql, /FROM rentabilidad_versiones v/);
      assert.match(sql, /NOT EXISTS[\s\S]*newer\.stable_key=v\.stable_key AND newer\.version>v\.version/);
      assert.match(sql, /ORDER BY v\.stable_key LIMIT 500 OFFSET \d+$/);
      assert.equal(args.length, 0);
      // Only this fixed public projection is allowed; in particular no whole payload / client / money / private properties.
      const projection = sql.slice(0, sql.indexOf(' FROM rentabilidad_versiones v'));
      const keys = [...projection.matchAll(/v\.payload->>?\s*'([^']+)'/g)].map(m => m[1]);
      assert.deepEqual(keys, ['contractCode', 'codigoContratoIsp', 'product', 'productoId', 'description', 'descripcion', 'tariff', 'tarifa', 'startDate', 'fechaAlta', 'endDate', 'fechaBaja', 'active', 'activo']);
      assert.doesNotMatch(projection, /\bv\.payload\s*(?:,|$)|income|cost|clientName|people|employee|payroll/i);
      const offset = Number(/OFFSET (\d+)$/.exec(sql)![1]); censusOffsets.push(offset);
      return census.slice(offset, offset + 500);
    }
    if (sql.startsWith('SELECT f.id AS native_id')) {
      assert.deepEqual(args, ['2026-01-01', '2027-01-01']);
      const rows = annualMonths().flatMap((m, i) => [
        { native_id: i * 2 + 1, isp_gestion_id: i * 2 + 90000, issued_id: null, number: `CLL26/${i + 1}`, series: 'CLL', date: `${m.month}-15`, client_name: 'Cliente sintético IO', base: '1000', total: '1210', identity_conflict: false },
        { native_id: i * 2 + 2, isp_gestion_id: i * 2 + 90001, issued_id: null, number: `DRAX26/rec-${i + 1}`, series: 'DRAX', date: `${m.month}-15`, client_name: 'Cliente sintético Draxton', base: '300', total: '363', identity_conflict: false },
      ]);
      rows.push({ ...reviewed(), native_id: 53494, issued_id: null, identity_conflict: false } as any);
      if (options.projects) rows.push({ native_id: 9696, isp_gestion_id: 9696, issued_id: null, number: 'DRAX26/96', series: 'DRAX', date: '2026-10-15', client_name: 'Cliente sintético proyecto Draxton', base: '42.27', total: '51.15', identity_conflict: false });
      // Match the real SELECT's ORDER BY f.id (keyset rejects out-of-order adapters).
      return rows.sort((a, b) => a.native_id - b.native_id);
    }
    if (args[0] === 'installation-estimates:config:v1') {
      assert.match(sql,/WHERE kind='reference' AND stable_key=\$1/); assert.match(sql,/LIMIT 500 OFFSET 0$/); return [];
    }
    if (args[0] === 'network-components:config:v1') {
      assert.equal(sql, `SELECT id,version,source_hash AS hash,payload,actor_id AS "actorId",created_at AS "createdAt" FROM rentabilidad_versiones WHERE kind='reference' AND stable_key=$1 ORDER BY version DESC LIMIT 100 OFFSET 0`);
      assert.equal(args.length, 1); return []; // No synthetic PR22 policy; defaults only.
    }
    if (sql.includes("kind='reference'")) {
      assert.match(sql, /^SELECT DISTINCT ON \(stable_key\)/);
      assert.match(sql, /stable_key=ANY\(\$1::text\[\]\)/);
      assert.match(sql, /LIMIT 100$/);
      assert.ok((args[0] as string[]).every(key => key.startsWith('mayorista:factura:')));
      return []; // Public, versioned mayorista sidecars; never contracts or private configuration.
    }
    if (sql.startsWith('SELECT count(id)::int AS count')) return [{ count: 0, invoice_fk_count: 0 }];
    if (/FROM facturas_emitidas e WHERE e\.factura_isp_id IS NULL/.test(sql)
      || /FROM vinculaciones_facturas ORDER BY/.test(sql)
      || /FROM componentes_venta_servicio c/.test(sql)
      || /FROM proveedores_venta_referencia r/.test(sql)
      || /FROM contratos_draxton ORDER BY/.test(sql)
      || /FROM empresas_grupo_draxton g/.test(sql)
      || /FROM contratos_proveedor_draxton ORDER BY/.test(sql)
      || /FROM rentabilidad_lineas l/.test(sql)) return [];
    if(sql.includes('FROM facturas_recibidas WHERE fecha >= $1::date')) return []; // New Zoom supplier census; no synthetic invoices in this fixture.
    // The full SELECT and namespace were already pinned by assertRentabilidadSqlPrivacy.
    if(sql.includes("WHERE coalesce(archivo_onedrive,'') LIKE 'STAGING_FINANZAS_NO_CONTABILIZAR/Facturas/%'")) return [];
    assert.fail(`SELECT no previsto en fixture offline: ${sql}`);
  }, report);
  assert.equal(JSON.stringify(report), before, 'El lector no modifica la foto seleccionada');
  assert.doesNotMatch(JSON.stringify(result), /SYNTHETIC-PRIVATE-READER|employeeId|privatePayroll|datos_ocr_raw|original_filename|customer_hints/i);
  return { result, calls, censusOffsets };
}
const block = (period: Awaited<ReturnType<typeof readBusinessBlocksSource>>['selected'], id: string) => {
  const value = period.blocks.find(b => b.id === id); assert.ok(value, id); return value;
};

test('lector: enero/agosto/noviembre usan la misma matriz anual aunque sus informes legados difieran', async () => {
  const results = [];
  for (const selected of ['2026-01', '2026-08', '2026-11']) {
    const fixture = await readerFixture(selected);
    const { result, calls } = fixture; results.push(result);
    assert.equal(result.period, selected);
    assert.equal(result.months.length, 12);
    assert.equal(result.selected.month, selected);
    assert.equal(result.source.sourceHash, 'same-public-year');
    assert.equal(calls.filter(c => /AS annual_monthly/.test(c.sql)).length, 1);
    assert.equal(calls.filter(c => /^SELECT DISTINCT ON \(s\.month\)/.test(c.sql)).length, 1);
    assert.match(result.notes.join(' '), /Matriz pública anual común 2026-12 v42/);
    for (let i = 0; i < result.months.length; i++) {
      const period = result.months[i], share = expected(BigInt((900 + i * 10) * 100), BigInt((100 + i * 5) * 100), BigInt("2"), BigInt("1"));
      assert.equal(period.total.personal, 8587.6);
      assert.equal(block(period, 'IO_TELECOM').personal, Number(share.io) / 100);
      assert.equal(block(period, 'DRAXTON_RECURRENTE').personal, Number(share.draxton) / 100);
      for (const metric of [period.total, block(period, 'IO_TELECOM'), block(period, 'DRAXTON_RECURRENTE')]) {
        assert.equal(metric.personalEstimated, true);
        assert.match(metric.notes.join(' '), /Personal ESTIMADO/);
      }
      for (const id of ['INSTALACIONES_PROYECTOS', 'MAYORISTA', 'IT_EXTERNO']) assert.equal(block(period, id).personal, 0);
      assert.equal(block(period, 'IO_TELECOM').cost, 40 + i, 'rawCost público, no cost legado');
      assert.equal(block(period, 'DRAXTON_RECURRENTE').cost, 200 + i * 10 + 10 + i, 'Mapa anual gana a report y snapshot; Internet una vez');
    }
  }
  assert.deepEqual(results[0].months, results[1].months);
  assert.deepEqual(results[1].months, results[2].months);
});

test('lector: Atxondo declarado se toma de la referencia anual incluso al seleccionar fotos anteriores sin referencia', async () => {
  const reports = [];
  for (const period of ['2026-01', '2026-08', '2026-11']) {
    const { result } = await readerFixture(period, { projects: true }); reports.push(result);
    const oct = result.months.find(m => m.month === '2026-10')!;
    assert.equal(block(oct, 'DRAXTON_RECURRENTE').income, 300);
    assert.equal(block(oct, 'INSTALACIONES_PROYECTOS').income, 42.27);
    assert.equal(result.documents.find(d => d.number === 'DRAX26/96')?.subgroup, 'Proyectos Draxton Atxondo');
  }
  assert.deepEqual(reports[0].months, reports[1].months);
  assert.deepEqual(reports[1].months, reports[2].months);
});

test('lector: contratos IT legados del mes seleccionado no sustituyen el censo mensual público con matriz anual', async () => {
  const annual = annualMonths().map(m => ({ ...m, products: [...m.products, { product: 'Servicios IT', rawIncome: 20, rawCost: null, pendingCost: true, sources: [] }] }));
  const snapshotIT = [{ contractCode: '2585', product: 'Servicios IT', rawIncome: 20, rawCost: null, pendingCost: true, businessIdentity: 'IT_EXTERNO' }];
  const matrices = [];
  for (const [i, selected] of ['2026-01', '2026-08', '2026-11'].entries()) {
    const selectedIT = [{ contractCode: '2585', product: 'Servicios IT', rawIncome: 8000 + i, rawCost: 999, clientName: 'Cliente legado sintético' }];
    const { result } = await readerFixture(selected, { annual, selectedIT, snapshotIT });
    assert.equal(block(result.selected, 'IT_EXTERNO').income, 20);
    assert.equal(block(result.selected, 'IT_EXTERNO').cost, null);
    matrices.push(result.months);
  }
  assert.deepEqual(matrices[0], matrices[1]);
  assert.deepEqual(matrices[1], matrices[2]);
});

test('lector: DRAX26/71 aparece como no recurrente pendiente, fuera del margen, no en recurrente ni Atxondo', async () => {
  const { result } = await readerFixture('2026-08');
  const doc = result.documents.find(d => d.id === 'factura:53494'); assert.ok(doc);
  assert.equal(doc.block, 'INSTALACIONES_PROYECTOS');
  assert.equal(doc.subgroup, 'Draxton no recurrente · detalle pendiente');
  assert.equal(doc.income, 17600); assert.equal(doc.total, 21296);
  assert.equal(doc.cost, null); assert.equal(doc.margin, null);
  assert.match(doc.notes.join(' '), /No se acredita proyecto, instalación, varios meses ni Atxondo/);
  assert.equal(block(result.selected, 'DRAXTON_RECURRENTE').income, 300);
  assert.equal(block(result.selected, 'INSTALACIONES_PROYECTOS').income, 17600);
  assert.equal(result.selected.total.income, 18900);
  assert.equal(result.selected.total.marginIncome, 1300);
  assert.equal(result.selected.total.excludedMarginIncome, 17600);
  assert.equal(result.selected.total.margin, 1300 - (40 + 7) - (200 + 7 * 10 + 10 + 7));
  assert.equal(result.selected.total.afterPersonal, Math.round((result.selected.total.margin! - 8587.6) * 100) / 100);
});

test('lector pagina últimas versiones del censo público sin leer otros payloads de contrato', async () => {
  const census = [
    ...Array.from({ length: 500 }, (_, i) => ({ stable_key: `contract:io-${i}`, contractCode: `io-${i}`, product: IO, endDate: null, startDate: '2026-01-01', active: true })),
    { stable_key: 'contract:d-1', contractCode: 'd-1', product: DRAX, description: 'Internet', endDate: null, startDate: null, active: true },
  ];
  const { result, censusOffsets } = await readerFixture('2026-11', { census });
  assert.deepEqual(censusOffsets, [0, 500]);
  const share = expected(BigInt("100000"), BigInt("15000"), BigInt("500"), BigInt("1"));
  assert.equal(block(result.selected, 'DRAXTON_RECURRENTE').personal, Number(share.draxton) / 100);
  assert.equal(result.selected.total.personal, 8587.6);
});

test('lector ignora meses ajenos/mal formados de matriz y mapa de costes sin contaminar el año', async () => {
  const ignored = ['2025-12', '2027-01', '2026-00', '2026-13', '2026-1', '', 'irrelevant'];
  const annual = [...annualMonths(), ...ignored.map(key => ({ ...month(key, 999999, 999999) }))];
  const costs = { ...Object.fromEntries(annualMonths().map((m, i) => [m.month, monthlyCost(200 + i * 10)])),
    ...Object.fromEntries(ignored.map(key => [key, monthlyCost(999999)])) };
  const { result } = await readerFixture('2026-11', { annual, costs });
  assert.deepEqual(result.months.map(m => m.month), annualMonths().map(m => m.month));
  assert.equal(block(result.selected, 'DRAXTON_RECURRENTE').cost, 320);
  assert.equal(result.selected.total.personal, 8587.6);
});

test('lector: valores de coste mensual inválidos no se usan como coste real ni sustituyen otra mensualidad', async () => {
  for (const invalid of [null, {}, { ...monthlyCost(999999), includesInternetDraxton: true }, { ...monthlyCost(999999), includesCommercialCommission: false },
    { ...monthlyCost(999999), includesSharedPersonalPool: true }, { ...monthlyCost(999999), cost: '999999' }, { ...monthlyCost(999999), complete: 'true' }]) {
    const costs = Object.fromEntries(annualMonths().map((m, i) => [m.month, monthlyCost(200 + i * 10)]));
    costs['2026-11'] = invalid as any;
    const { result } = await readerFixture('2026-11', { costs });
    assert.equal(block(result.selected, 'DRAXTON_RECURRENTE').cost, null, 'No recupera mapa legado ni arrastra otro mes');
    assert.equal(block(result.months[0], 'DRAXTON_RECURRENTE').cost, 210);
    assert.equal(result.selected.total.personal, 8587.6);
  }
});
