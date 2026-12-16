/**
 * November-only documentary instructions. No IO, mutation or financial execution.
 * Evidence: readonly capture 20261216, purchaseDescriptors[id=fa4911a9-...],
 * FA 2026/0101531, base EUR 184.03; existing INVOICE_MONTH pool, not service accrual.
 * replaceSourceKeys are exact whole-source replacements, NEVER provider wildcards.
 */
export type DocumentaryPlan = {
  id: string;
  month: string;
  pools: Array<{
    key: string;
    provider: string;
    amountCents: number;
    status: 'REAL' | 'ESTIMADO';
    source: string;
    sourceId?: string;
    invoiceNumber?: string;
    sourceMonth?: string;
    description: string;
    allocations: Array<{ contractCode?: string; structureLabel?: string; amountCents: number }>;
    replaceSourceKeys: string[];
    replaceProviderOnContractCodes?: string[];
  }>;
  notes: string[];
  pending: string[];
};

type Row = Record<string, any>;
type Pool = DocumentaryPlan['pools'][number];
const MONTH = '2026-11';
const PBX_ID = 'fa4911a9-c817-4292-b727-0894797e72f1';
const PBX_SOURCE = `factura:${PBX_ID}:linea:0`;
const AUTO = 'AUTO_LAST_KNOWN_EXTERNAL';
const VOLA_PROVIDER = 'Xfera, Yoigo y Xtra pagados por Vola';
const VOLA_IDENTITY = 'external-proposal:xfera yoigo y xtra pagados por vola:cablemovil xfera:vola:2026-11';

export const AIRE_PBX_MOVED_CODES: readonly string[] = Object.freeze([
  '389', '414', '768', '818', '847', '856', '960', '992', '1052',
  '1502', '1598', '2069', '2196', '2282', '2294', '2295', '2363',
  '2581', '2615', '2646', '2712', '2755', '2799', '2825', '2826',
  '2906', '3006', '3027', '3071', '3199', '3219', '3291', '3423',
  '3433', '3451', '3563',
]);
/** Exact reviewed native Aire fixed-line census, including its zero-income rows. */
export const AIRE_PBX_NATIVE_GROUPS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  'CACATUA (Aire)': Object.freeze(['3997', '4076', '4251', '4861', '4945', '5165', '5266', '5794', '5876', '5878']),
  'CACATUA EMPRESA': Object.freeze(['4294', '4971', '5811', '5812', '5813']),
  'CACATUA EMPRESA (Aire)': Object.freeze([
    '3099', '3411', '3438', '3460', '3568', '3644', '3703', '3815', '4024',
    '4638', '4877', '4948', '5016', '5062', '5167', '5236', '5325', '5381',
    '5386', '5506', '5545', '5899',
  ]),
  'CACATÚA': Object.freeze(['2476']),
  'CACATÚA EMPRESA': Object.freeze(['2462', '3472']),
  'LINEA DE FAX': Object.freeze(['3498', '3499', '3846']),
  'LINEA FIJA': Object.freeze([
    '1608', '1609', '1646', '1858', '1977', '2072', '2073', '2266', '2292',
    '2356', '2410', '2464', '2509', '2510', '2511', '2517', '2518', '2645',
    '2655', '2744', '3028', '3100', '3529', '3585', '3587', '3718', '3922',
    '4115', '4157', '4301', '4302', '4304', '4305', '4306', '4307', '4308',
    '4314', '4326', '4568', '4889', '5045', '5071', '5072', '5260', '5324',
    '5505', '5507', '5541', '5777', '898',
  ]),
  'LÍNEA FIJA': Object.freeze(['3473', '4262', '5817']),
  'NINFA': Object.freeze(['2329', '2485', '2560', '3043', '3073', '3203', '4358', '4580', '5747']),
  'NINFA EMPRESA': Object.freeze(['2961', '3262', '3625', '3845', '4820', '5518']),
});

const lexical = (a: string, b: string): number => a < b ? -1 : a > b ? 1 : 0;
const array = (value: unknown): Row[] => Array.isArray(value) ? value : [];
function cents(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw Error('INVALID_MONEY');
  const result = Math.round(value * 100);
  if (!Number.isSafeInteger(result) || Math.abs(result / 100 - value) > 0.0000001) {
    throw Error('MONEY_NOT_EXACT_CENTS');
  }
  return result;
}
function nonnegative(value: unknown): number {
  const amount = cents(value);
  if (amount < 0) throw Error('NEGATIVE_SOURCE_AMOUNT');
  return amount;
}
function safeSum(values: number[]): number {
  const sum = values.reduce((total, value) => total + value, 0);
  if (!Number.isSafeInteger(sum)) throw Error('UNSAFE_CENT_SUM');
  return sum;
}
/** Integer cents and integer income cents; no BigInt syntax or locale tie-breaks. */
function apportion(total: number, weighted: Array<{ code: string; weight: number }>): Map<string, number> {
  const rows = weighted.filter(row => row.weight > 0).slice().sort((a, b) => lexical(a.code, b.code));
  const denominator = safeSum(rows.map(row => row.weight));
  if (denominator <= 0) throw Error('NO_POSITIVE_INCOME');
  const shares = rows.map(row => {
    const numerator = total * row.weight;
    if (!Number.isSafeInteger(numerator)) throw Error('UNSAFE_CENT_PRODUCT');
    return { code: row.code, amount: Math.floor(numerator / denominator), remainder: numerator % denominator };
  });
  const left = total - safeSum(shares.map(row => row.amount));
  const ranked = shares.slice().sort((a, b) => b.remainder - a.remainder || lexical(a.code, b.code));
  for (let i = 0; i < left; i += 1) ranked[i].amount += 1;
  return new Map(shares.map(row => [row.code, row.amount]));
}
function fail(plan: DocumentaryPlan, message: string): void { plan.pending.push(message); }

/**
 * Input is a full DETAIL report (period/clients/products). Optional documentary
 * descriptors may be attached as nativeSourceData.purchaseDescriptors; absence
 * does not erase the separately audited native source identity above.
 * The caller must apply each returned whole-source replacement ONCE, atomically:
 * delete that exact source from all old placements, then install its allocations.
 * A missing/ambiguous source is pending, never an additive fabricated invoice.
 */
export function buildPlan(report: Record<string, any>, options: Readonly<{ xferaReleaseOwner: 'aire-pbx' | 'xfera-lineas' }> = { xferaReleaseOwner: 'aire-pbx' }): DocumentaryPlan {
  if (!options || !['aire-pbx', 'xfera-lineas'].includes(options.xferaReleaseOwner)) throw Error('AIRE_PBX_RELEASE_OWNER_INVALID');
  const plan: DocumentaryPlan = { id: 'aire-pbx', month: typeof report?.period === 'string' ? report.period : '', pools: [], notes: [], pending: [] };
  if (report?.period !== MONTH) {
    fail(plan, 'OUTSIDE_AUTHORIZED_MONTH: only 2026-11; no annual or service-month extrapolation.');
    return plan;
  }
  const contracts = array(report.clients).flatMap(client => array(client.contracts));
  const products = array(report.products);
  const moved = new Set(AIRE_PBX_MOVED_CODES);
  const expected = new Map<string, string>();
  for (const [tariff, codes] of Object.entries(AIRE_PBX_NATIVE_GROUPS)) {
    for (const code of codes) expected.set(code, tariff);
  }
  const byCode = new Map<string, Row>();
  try {
    for (const contract of contracts) {
      if (typeof contract.contractCode !== 'string' || !/^\d+$/.test(contract.contractCode)) throw Error('NON_EXACT_CONTRACT_CODE');
      if (byCode.has(contract.contractCode)) throw Error(`DUPLICATE_CONTRACT:${contract.contractCode}`);
      byCode.set(contract.contractCode, contract);
    }
    for (const code of AIRE_PBX_MOVED_CODES) {
      const row = byCode.get(code);
      const tariff = code === '2755' ? 'CACATUA EMPRESA (Cablemóvil)' : 'CACATUA (Cablemóvil)';
      if (!row || row.tariff !== tariff || !['Aire Networks', 'Cablemóvil/Xfera'].includes(row.product)
        || row.provider !== 'Cablemóvil') throw Error(`MOVED_CENSUS_MISMATCH:${code}`);
    }
    for (const [code, tariff] of expected) {
      const row = byCode.get(code);
      if (!row || row.product !== 'Aire Networks' || row.provider !== 'Aire Networks' || row.tariff !== tariff) {
        throw Error(`NATIVE_CENSUS_MISMATCH:${code}`);
      }
    }
    for (const row of contracts) {
      if (row.product === 'Aire Networks' && Object.prototype.hasOwnProperty.call(AIRE_PBX_NATIVE_GROUPS, row.tariff)
        && !expected.has(row.contractCode) && !moved.has(row.contractCode)) throw Error(`UNREVIEWED_FIXED_CODE:${row.contractCode}`);
    }
    const census = [...expected.keys(), ...AIRE_PBX_MOVED_CODES];
    const weighted = census.map(code => ({ code, weight: cents(byCode.get(code)!.income) }));
    const positive = weighted.filter(row => row.weight > 0);
    plan.notes.push(`Exact census: ${census.length} contracts = 36 moved + ${expected.size} native Aire; ${positive.length} positive-income recipients; weight income cents=${safeSum(positive.map(row => row.weight))}.`);
    plan.notes.push('Weights use current report.income, not forecastIncome, contractedIncome, rawIncome or a mobile tariff. Nonpositive income is excluded; a rounded zero allocation is not evidence of zero contract cost.');
    const pbx = poolSource(products, PBX_SOURCE, 'Aire Networks', 'REAL', 18403, PBX_ID);
    if (!pbx) {
      fail(plan, `PBX_EXACT_SOURCE_REQUIRED:${PBX_SOURCE}; declaration by Víctor of FA 2026/0101531 / EUR 184.03 is documented, but no exact invoice pool found in this report. Do not invent a sourceId or split another Aire pool.`);
    } else {
      const descriptors = array(report.nativeSourceData?.purchaseDescriptors);
      const documents = descriptors.filter(doc => doc.id === PBX_ID);
      if (documents.length > 1 || (documents.length === 1 && (documents[0].number !== 'FA 2026/0101531'
        || documents[0].provider !== 'Aire Networks' || documents[0].date !== '2026-11-05'
        || Number(documents[0].base) !== 184.03))) throw Error('PBX_DOCUMENT_IDENTITY_CONFLICT');
      const old = sourcePlacements(contracts, PBX_SOURCE, 'Aire Networks', 'REAL', PBX_ID);
      if (safeSum(old.map(row => row.amount)) !== 18403) throw Error('PBX_OLD_PLACEMENTS_NOT_EXACT_POOL');
      const shares = apportion(18403, positive);
      plan.pools.push({
        key: 'documentary:aire-pbx:2026-11', provider: 'Aire Networks', amountCents: 18403,
        status: 'REAL', source: PBX_SOURCE, sourceId: PBX_ID, invoiceNumber: 'FA 2026/0101531', sourceMonth: MONTH,
        description: 'Replace existing PBX436846682 invoice pool once; allocate only to exact Aire fixed-line census with positive income. Existing REAL status, no estimate promotion.',
        allocations: [...shares].map(([contractCode, amountCents]) => ({ contractCode, amountCents })),
        replaceSourceKeys: [PBX_SOURCE],
      });
      plan.notes.push('FA 2026/0101531 exists in audited purchaseDescriptors (ocr_projection, VALIDA, PENDIENTE_REVISION): 2026-11-05, base 184.03. Preserve existing INVOICE_MONTH; descriptions mention October and do not authorize moving months. No tax, withholding, payment or native-document-state assertion.');
    }
    // Exact unique source replays preserve every unrelated allocation, reallocating
    // ONLY amounts released by the 36 moved codes. No deletion by provider name.
    const xfera = [
      { source: 'factura:10aa06e0-9d97-455c-883e-7e946e150b06:linea:0', id: '10aa06e0-9d97-455c-883e-7e946e150b06', number: 'A/1166754', provider: 'XFERA MÓVILES, S.A.U.', status: 'REAL' as const, total: 40653 },
      { source: 'factura:990b8736-ffd5-45e7-84a7-d9e10bb8f01f:linea:0', id: '990b8736-ffd5-45e7-84a7-d9e10bb8f01f', number: 'YC260015378199', provider: 'XFERA MÓVILES, S.A.U.', status: 'REAL' as const, total: 8088 },
      { source: 'estimacion:2026-11:xfera:referencia', id: undefined, number: undefined, provider: 'Xfera', status: 'ESTIMADO' as const, total: 178800 },
    ];
    for (const spec of options.xferaReleaseOwner === 'aire-pbx' ? xfera : []) {
      try {
        const source = poolSource(products, spec.source, spec.provider, spec.status, spec.total, spec.id);
        if (!source) throw Error('EXACT_POOL_NOT_FOUND');
        const old = sourcePlacements(contracts, spec.source, spec.provider, spec.status, spec.id);
        if (safeSum(old.map(row => row.amount)) !== spec.total) throw Error('PLACEMENTS_NOT_EXACT_POOL');
        const released = safeSum(old.filter(row => moved.has(row.code)).map(row => row.amount));
        if (released === 0) continue; // Already applied / nothing to release: no duplicate residual.
        const retained = old.filter(row => !moved.has(row.code));
        const candidates = retained.filter(row => byCode.get(row.code)!.product === 'Cablemóvil/Xfera')
          .map(row => ({ code: row.code, weight: cents(byCode.get(row.code)!.income) })).filter(row => row.weight > 0);
        const extra = candidates.length ? apportion(released, candidates) : new Map<string, number>();
        const allocations: Pool['allocations'] = retained.map(row => ({ contractCode: row.code, amountCents: row.amount + (extra.get(row.code) ?? 0) }));
        if (!candidates.length) allocations.push({ structureLabel: `Xfera residual without positive-income clients — ${spec.source}`, amountCents: released });
        if (safeSum(allocations.map(row => row.amountCents)) !== spec.total) throw Error('BUDGET_NOT_CONSERVED');
        plan.pools.push({ key: `documentary:aire-pbx:release:${spec.source}`, provider: spec.provider,
          amountCents: spec.total, status: spec.status, source: spec.source, ...(spec.id ? { sourceId: spec.id } : {}),
          ...(spec.number ? { invoiceNumber: spec.number } : {}), sourceMonth: MONTH,
          description: `Preserve full existing source; remove only its portions on the 36 moved codes (${released} cents), retain all other portions and redistribute released residual by positive income to remaining source clients, else structure.`,
          allocations: allocations.sort((a, b) => lexical(a.contractCode ?? '\uffff', b.contractCode ?? '\uffff')),
          replaceSourceKeys: [spec.source],
        });
        plan.notes.push(`Xfera released:${spec.source}=${released} cents; budget preserved=${spec.total}; status=${spec.status}.`);
      } catch (error) { fail(plan, `XFERA_PENDING:${spec.source}:${(error as Error).message}; preserve existing budget until an exact replacement is executable.`); }
    }
    const vola = contracts.flatMap(row => array(row.costSources).filter(source => source.source === AUTO && source.provider === VOLA_PROVIDER && moved.has(row.contractCode))
      .map(source => nonnegative(source.amount)));
    const volaReleased = safeSum(vola);
    if (volaReleased > 0 && options.xferaReleaseOwner === 'aire-pbx') {
      fail(plan, `SCOPED_SOURCE_SPLIT_REQUIRED:${AUTO}; provider=${VOLA_PROVIDER}; payer=Vola; product=Cablemóvil/Xfera; month=${MONTH}; exact externalCosts.key=${VOLA_IDENTITY}; moved portions=${volaReleased} cents. Generic source key is shared by unrelated providers. Parent must first isolate this exact identity; do not replace AUTO_LAST_KNOWN_EXTERNAL globally or delete a provider wildcard. Keep EUR 293.00 ESTIMADO budget; released residual must remain on other source clients or structure, never disappear.`);
    }
    if (options.xferaReleaseOwner === 'xfera-lineas') plan.notes.push('XFERA_RELEASE_OWNER:xfera-lineas; the adapter must validate its complete exact four-source replacement before ceding ownership. PBX invoice and allocations remain unchanged.');
    plan.notes.push('Preserve estimacion:2026-11:aire networks:referencia EUR 3027.83 ESTIMADO unchanged: its fixed/mobile scope is unresolved; PBX confirmation is not permission to mark that estimate REAL or erase it.');
    if (byCode.has('4491')) plan.notes.push('4491 is not authorized: native product Cablemóvil/Xfera and provider Cablemóvil despite tariff CACATUA EMPRESA (Aire). Excluded without fuzzy reclassification; 2038/2815/3208/3862/1025 and all mobile/IP/fibre lines are not PBX recipients.');
    plan.notes.push('replaceSourceKeys means whole exact source replay, not an additive expense. No replaceProviderOnContractCodes wildcard is emitted. Apply source deletion and allocations atomically; maintain pending costs and all income.');
  } catch (error) {
    // Fail closed on an invalid census/document: never return a partial financial plan.
    plan.pools = [];
    fail(plan, `AIRE_PBX_VALIDATION_FAILED:${(error as Error).message}`);
  }
  return plan;
}

function poolSource(products: Row[], key: string, provider: string, status: string, total: number, id?: string): Row | undefined {
  const matches = products.flatMap(product => array(product.sources).filter(source => source.source === key));
  if (!matches.length) return undefined;
  if (matches.length !== 1) throw Error(`AMBIGUOUS_POOL_SOURCE:${key}`);
  const row = matches[0];
  if (row.provider !== provider || row.status !== status || nonnegative(row.amount) !== total
    || (id !== undefined && row.sourceId !== id)) throw Error(`POOL_IDENTITY_OR_AMOUNT_MISMATCH:${key}`);
  return row;
}
function sourcePlacements(contracts: Row[], key: string, provider: string, status: string, id?: string): Array<{ code: string; amount: number }> {
  const result: Array<{ code: string; amount: number }> = [];
  for (const row of contracts) {
    const matches = array(row.costSources).filter(source => source.source === key);
    if (matches.length > 1) throw Error(`DUPLICATE_CONTRACT_SOURCE:${row.contractCode}:${key}`);
    for (const source of matches) {
      if (source.provider !== provider || source.status !== status || (id !== undefined && source.sourceId !== id)) throw Error(`PLACEMENT_IDENTITY_MISMATCH:${row.contractCode}:${key}`);
      result.push({ code: row.contractCode, amount: nonnegative(source.amount) });
    }
  }
  return result;
}
