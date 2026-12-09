import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import {
  type Cliente, type Contrato, type Dataset, type Grupo, type Periodicidad, type TipoCliente,
  COSTE_FIJO, SIN_PRECIO, propuestaPorDefecto, r2, tipoPorDocumento, tipoPorNombre, redNetworkGroup, productCategory,
} from './calc';
import { OPERADORES, costeUltimosMeses, tendencia, type Tendencia } from './coste';
import { businessBlocksStageConfigured } from '../rentabilidad/bloques-reader';
import { asignarRedPropiaPeriodo, type SubidaNetworkCandidate, type SubidaNetworkMonth, type SubidaNetworkResult } from './network-allocation';
import { canonicalRedTariff, effectiveRedComponentesConfig, redComponentesTariff } from '../rentabilidad/red-componentes';
import { RentabilidadError, sourceHash } from '../rentabilidad/types';
import { readRedCensusDataset } from '../rentabilidad/red-census-reader';
import { redCensusTermination, type RedCensusSummary } from '../rentabilidad/red-census-decision';

export const PERIODO_DEFECTO = { desde: '2026-01', hasta: '2026-10' };
const MES = /^20\d{2}-(0[1-9]|1[0-2])$/;
/** Productos que no son tarifas recurrentes de cliente: órdenes de horas de IT. Se excluyen y se avisa. */
const EXCLUIDOS = new Set(['Servicios IT']);
/** Partidas que el panel factura sin contrato (se leen del mes a mes de Rentabilidad). */
const PARTIDAS_SIN_CONTRATO = ['Zoom', 'Hotspot', 'Comisiones Aire', 'Comisiones Xfera'];
/** Licencias anuales facturadas a trompicones (Zoom/West Telco): el coste del periodo es lo facturado dividido entre los meses;
 *  el estimado de «hueco» de los meses sin factura duplicaría licencias ya pagadas, por eso no se suma si hay facturas reales. */
const ANUALES_IRREGULARES = new Set(['Zoom']);
/** Productos con contrato vigente por sede (Draxton): el coste es el del último mes del periodo, no la media del año. */
const COSTE_VIGENTE = new Set(['Draxton telecomunicaciones']);

export interface DatasetMeta {
  desde: string; hasta: string; mesReferencia: string; snapshotVersion: number | null; generadoAt: string;
  fuenteCoste: 'REPARTO_RENTABILIDAD' | 'ISP_LINEA';
  excluidos: { producto: string; contratos: number; ingreso: number; motivo: string }[];
  calidadCoste: Record<string, { real: number; estimado: number }>;
  avisos: string[];
  sinImporte: { contratos: number; productos: Record<string, number> };
  reglasCoste: { producto: string; regla: string }[];
  redCensus?: RedCensusSummary;
  /** Evolución mensual del coste de cada operador, con los meses de factura pendiente y la variación de los últimos 3 meses. */
  tendencias: Tendencia[];
}
export interface DatasetResp extends Dataset { meta: DatasetMeta }

const normDoc = (v: unknown) => String(v ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const perCode = (v: unknown): Periodicidad => {
  const s = String(v ?? '').toLowerCase();
  if (s.startsWith('anual')) return 'A';
  if (s.startsWith('trim')) return 'T';
  if (s.startsWith('sem')) return 'S';
  return 'M';
};
function mesesEntre(desde: string, hasta: string): string[] {
  const out: string[] = []; let [y, m] = desde.split('-').map(Number); const [yh, mh] = hasta.split('-').map(Number);
  while (y < yh || (y === yh && m <= mh)) { out.push(`${y}-${String(m).padStart(2, '0')}`); m++; if (m > 12) { m = 1; y++; } }
  return out;
}
export function validarPeriodo(desde?: string | null, hasta?: string | null) {
  const d = desde && MES.test(desde) ? desde : PERIODO_DEFECTO.desde;
  const h = hasta && MES.test(hasta) ? hasta : PERIODO_DEFECTO.hasta;
  return d <= h ? { desde: d, hasta: h } : { desde: h, hasta: d };
}

interface FilaContrato { code: string; client: string; cif: string | null; ccode: string | null; tariff: string | null; product: string; active: boolean; inc: number | null; speed: number | null; cost: number | null; est: number | null }
interface FilaMes { month: string; product: string; inc: number; cost: number; est: number }

type NetworkEvidence = { month: SubidaNetworkMonth; contracts: Map<string, Record<string, any>> };
const productionNetworkPending = () => new RentabilidadError('SUBIDA_RED_PRODUCTION_PENDING', 503);
/** Only sealed current monthly REAL bases, one caller-owned RR/RO snapshot. No latest
 * annual Draxton, mutable matrix, engine, financial pin scan, writes or scenario save. */
export async function readProductionSubidaNetworkFromTransaction(
  tx: { $queryRawUnsafe: (sql: string, ...args: any[]) => Promise<any[]> }, periods: string[],
) {
  if (!periods.length || periods.length > 11 || new Set(periods).size !== periods.length
    || periods.some(p => !/^2026-(0[1-9]|1[01])$/.test(p))) throw productionNetworkPending();
  const { readProductionRedComponentesVersions, readProductionRedComponentesBasis } = await import('../rentabilidad/red-componentes-production');
  const { productionRedConfig, productionRedReferences } = await import('../rentabilidad/red-componentes-production-projection');
  const q = (sql: string, args: any[] = []) => tx.$queryRawUnsafe(sql, ...args);
  const versions = await readProductionRedComponentesVersions(q), evidence: NetworkEvidence[] = [];
  let headHash: string | undefined, sourcePin: string | undefined;
  for (const period of periods) {
    productionRedConfig(versions, period); // Missing policy is pending, never a default matrix.
    const basis = await readProductionRedComponentesBasis(q, period), base = basis.report;
    if (base?.period !== period || base.mode !== 'real' || sourceHash(base) !== basis.reportHash
      || headHash !== undefined && headHash !== sourceHash(basis.head)
      || sourcePin !== undefined && sourcePin !== basis.sourcePin) throw productionNetworkPending();
    headHash = sourceHash(basis.head); sourcePin = basis.sourcePin;
    const monthly = (base.monthly ?? []).filter((m: any) => m.month === period);
    const selected = (base.products ?? []).filter((p: any) => p.product === 'Red propia');
    const totals = monthly.length === 1 ? (monthly[0].products ?? []).filter((p: any) => p.product === 'Red propia') : [];
    if (selected.length !== 1 || totals.length !== 1) throw productionNetworkPending();
    const product = selected[0], total = totals[0];
    if (!Number.isFinite(total.costRecurring) || !Number.isFinite(total.estimatedCost)
      || product.costRecurring !== total.costRecurring || product.estimatedCost !== total.estimatedCost
      || !Array.isArray(product.sources)) throw productionNetworkPending();
    const metadata = new Map<string, Record<string, any>>();
    for (const client of base.clients ?? []) for (const contract of client.contracts ?? []) {
      const code = String(contract.contractCode ?? contract.codigoContratoIsp ?? '');
      if (!code || metadata.has(code)) throw productionNetworkPending();
      metadata.set(code, { ...contract, clientCode: contract.clientCode ?? client.clientCode,
        clientName: contract.clientName ?? client.clientName, clientCif: contract.clientCif ?? client.clientCif });
    }
    evidence.push({ month: { month: period, real: total.costRecurring, est: total.estimatedCost, sources: product.sources }, contracts: metadata });
  }
  return { evidence, references: productionRedReferences(versions) };
}

/** One allocator call per month keeps documentary line/site/provider identities tied
 * to that month's sealed base. A final call only averages integer-cent allocations
 * using the existing divisor; no last-month metadata or new monetary rounding rule. */
export function allocateProductionSubidaNetwork(
  evidence: NetworkEvidence[], candidates: SubidaNetworkCandidate[], references: any[], divisor: number,
): SubidaNetworkResult {
  const monthly = evidence.map(e => asignarRedPropiaPeriodo([e.month], candidates.map(c => {
    const metadata = e.contracts.get(c.contractCode);
    // The current census and classification stay authoritative. Documentary identities
    // come only from this base; a missing identity cannot match a direct provider source.
    return { ...(metadata ?? {}), ...c, costSources: metadata?.costSources ?? [],
      clientCode: metadata?.clientCode ?? null, clientName: metadata?.clientName ?? null, clientCif: metadata?.clientCif ?? null,
      ...Object.fromEntries(['description','directSite','site','directLineId','operatorLineId','identificadorLineaOperador',
        'lineId','operatorIdentifier','identificadorLinea','lineIdentifier','numeroLinea','telefono','serviceId','operatorLineIdConflict']
        .map(key => [key, metadata?.[key] ?? null])),
    };
  }), references, 1));
  if (!Number.isInteger(divisor) || divisor < 1) throw productionNetworkPending();
  const keys = candidates.map(c => c.key).sort();
  const sums = [...keys, null].map(key => monthly.reduce((sum, month) => {
    const value = key === null ? month.unallocated : month.allocations.get(key)!;
    return { real: sum.real + value.real, est: sum.est + value.est };
  }, { real: 0, est: 0 }));
  // Same signed largest-remainder convention as asignarRedPropiaPeriodo. Average
  // total and estimate independently so allocated + residual equals the source pool.
  const average = (estimated: boolean) => {
    const exact = sums.map(v => (estimated ? v.est : v.real + v.est) * 100 / divisor);
    const rounded = exact.map(Math.floor), target = Math.round(exact.reduce((s, v) => s + v, 0) + Number.EPSILON);
    const ranked = exact.map((v, i) => ({ i, remainder: v - rounded[i] })).sort((a, b) => b.remainder - a.remainder || a.i - b.i);
    const left = target - rounded.reduce((s, v) => s + v, 0);
    for (let i = 0; i < left; i++) rounded[ranked[i % ranked.length].i]++;
    return rounded;
  };
  const totals = average(false), estimates = average(true);
  const amounts = sums.map((_, i) => ({ real: (totals[i] - estimates[i]) / 100, est: estimates[i] / 100 }));
  // Public detail follows each month's existing allocation; reconcile only the
  // presentation cents to the unchanged canonical per-contract average.
  const components = new Map(keys.map((key, i) => {
    const names = [...new Set(monthly.flatMap(m => Object.keys(m.components?.get(key) ?? {})))].sort();
    const parts = names.map(name => monthly.reduce((sum, m) => {
      const part = m.components?.get(key)?.[name];
      return { real: sum.real + (part?.real ?? 0), est: sum.est + (part?.est ?? 0) };
    }, { real: 0, est: 0 }));
    const round = (estimated: boolean) => {
      const exact = parts.map(p => (estimated ? p.est : p.real + p.est) * 100 / divisor);
      const out = exact.map(Math.floor), goal = Math.round((estimated ? amounts[i].est : amounts[i].real + amounts[i].est) * 100);
      const order = exact.map((v, j) => ({ j, rem: v - out[j] })).sort((a, b) => b.rem - a.rem || a.j - b.j);
      const diff = goal - out.reduce((n, v) => n + v, 0);
      if (order.length) for (let j = 0; j < Math.abs(diff); j++) out[order[j % order.length].j] += Math.sign(diff);
      return out;
    };
    const total = round(false), est = round(true);
    return [key, Object.fromEntries(names.map((name, j) => [name, { real: (total[j] - est[j]) / 100, est: est[j] / 100 }]))] as const;
  }));
  return { allocations: new Map(keys.map((key, i) => [key, amounts[i]])), unallocated: amounts[amounts.length - 1], notices: monthly.flatMap(m => m.notices), components };
}

/** Lee el estado de Rentabilidad (solo lectura) y construye el conjunto de datos que alimenta el simulador. */
export async function construirDataset(desdeIn?: string | null, hastaIn?: string | null): Promise<DatasetResp> {
  const { desde, hasta } = validarPeriodo(desdeIn, hastaIn);
  const snap = await prisma.$queryRaw<{ id: string; month: string; version: number }[]>(Prisma.sql`
    SELECT id, month, version FROM rentabilidad_snapshots WHERE kind = 'PROYECCION' AND month <= ${hasta}
    ORDER BY month DESC, version DESC LIMIT 1`);
  if (!snap.length) throw new Error('SIN_FOTO_RENTABILIDAD');
  const s = snap[0];
  const contratosRaw = await prisma.$queryRaw<{ c: FilaContrato[] | null }[]>(Prisma.sql`
    SELECT jsonb_agg(jsonb_build_object('code', c->>'contractCode', 'client', c->>'clientName', 'cif', c->>'clientCif', 'ccode', c->>'clientCode',
      'tariff', c->>'tariff', 'product', c->>'product', 'active', COALESCE((c->>'active')::boolean, false),
      'inc', NULLIF(c->>'contractedIncome','')::numeric, 'speed', NULLIF(c->>'speedMbps','')::numeric,
      'cost', NULLIF(c->>'cost','')::numeric, 'est', NULLIF(c->>'estimatedCost','')::numeric)) AS c
    FROM rentabilidad_snapshots s, jsonb_array_elements(s.payload->'contracts') c WHERE s.id = ${s.id} LIMIT 1`);
  const contratos = contratosRaw[0]?.c ?? [];
  const mesesRaw = await prisma.$queryRaw<{ m: FilaMes[] | null }[]>(Prisma.sql`
    SELECT jsonb_agg(jsonb_build_object('month', m->>'month', 'product', p->>'product',
      'inc', COALESCE(NULLIF(p->>'incomeRecurring','')::numeric, 0), 'cost', COALESCE(NULLIF(p->>'costRecurring','')::numeric, 0),
      'est', COALESCE(NULLIF(p->>'estimatedCost','')::numeric, 0))) AS m
    FROM rentabilidad_snapshots s, jsonb_array_elements(s.payload->'monthly') m, jsonb_array_elements(m->'products') p WHERE s.id = ${s.id} LIMIT 1`);
  const meses = (mesesRaw[0]?.m ?? []).map(x => ({ ...x, inc: num(x.inc), cost: num(x.cost), est: num(x.est) }));
  const periodosRaw = await prisma.$queryRaw<{ rows: { code: string | null; per: string | null }[] | null }[]>(Prisma.sql`
    SELECT jsonb_agg(jsonb_build_object('code', v.code, 'per', v.per)) AS rows FROM (
      SELECT DISTINCT ON (stable_key) payload->>'contractCode' AS code, payload->>'periodicity' AS per
      FROM rentabilidad_versiones WHERE kind = 'contract' ORDER BY stable_key, version DESC) v LIMIT 1`);
  const periodos = periodosRaw[0]?.rows ?? [];
  const perMap = new Map(periodos.filter(p => p.code).map(p => [String(p.code), perCode(p.per)]));

  const rango = new Set(mesesEntre(desde, hasta));
  const avisos: string[] = [];
  const n = rango.size;
  // Coste mensual medio del periodo por producto: coste real recurrente + estimado (lo puntual no se reparte).
  const costeProd = new Map<string, { real: number; est: number }>();
  const costeMes = new Map<string, Map<string, { real: number; est: number }>>();
  const ingMedio = new Map<string, number>();
  for (const m of meses) {
    if (!rango.has(m.month)) continue;
    const mm = costeMes.get(m.product) ?? new Map(); const cur = mm.get(m.month) ?? { real: 0, est: 0 };
    mm.set(m.month, { real: cur.real + m.cost, est: cur.est + m.est }); costeMes.set(m.product, mm);
    const c = costeProd.get(m.product) ?? { real: 0, est: 0 };
    c.real += m.cost; c.est += m.est; costeProd.set(m.product, c);
    ingMedio.set(m.product, (ingMedio.get(m.product) ?? 0) + m.inc);
  }
  const mesesConDatos = new Set(meses.filter(m => rango.has(m.month)).map(m => m.month)).size;
  if (mesesConDatos < n) avisos.push(`El periodo pedido tiene ${n} meses y solo ${mesesConDatos} con datos en Rentabilidad.`);
  const div = Math.max(1, mesesConDatos);
  const reglasCoste: DatasetMeta['reglasCoste'] = [];
  /** Coste mensual del producto según su regla: media del periodo (por defecto), media de lo facturado (anuales irregulares) o último mes (contrato vigente). */
  const costeBase = (prod: string): { real: number; est: number } => {
    const cp = costeProd.get(prod) ?? { real: 0, est: 0 };
    if (COSTE_VIGENTE.has(prod)) {
      const mm = costeMes.get(prod); const ult = mm ? Array.from(mm.keys()).sort().pop() : undefined;
      if (mm && ult) { const v = mm.get(ult)!; return { real: v.real, est: v.est }; }
    }
    if (OPERADORES.has(prod)) {
      const u = costeUltimosMeses(costeMes.get(prod) ?? new Map(), 3);
      if (u) return { real: u.real, est: u.est };
    }
    if (ANUALES_IRREGULARES.has(prod) && cp.real > 0) return { real: cp.real / div, est: 0 };
    return { real: cp.real / div, est: cp.est / div };
  };
  for (const prod of COSTE_VIGENTE) if (costeMes.has(prod)) reglasCoste.push({ producto: prod, regla: `Coste vigente del último mes del periodo (${Array.from(costeMes.get(prod)!.keys()).sort().pop()}), según el contrato por sede; no la media del año.` });
  const tendencias: Tendencia[] = [];
  const mesTxt = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('es-ES', { month: 'short', year: 'numeric', timeZone: 'UTC' });
  const eurTxt = (v: number) => v.toLocaleString('es-ES', { maximumFractionDigits: 0 });
  for (const prod of Array.from(OPERADORES).sort()) {
    const mm = costeMes.get(prod); if (!mm) continue;
    const t = tendencia(prod, mm, 3); if (!t) continue;
    tendencias.push(t);
    reglasCoste.push({ producto: prod, regla: `Coste actual del operador = media de los últimos 3 meses del periodo (${t.ultimos.map(mesTxt).join(', ')}), no la media del año, porque la factura del operador cambia con el tiempo.` });
    if (t.pendientes.length) avisos.push(`${prod}: factura pendiente en ${t.pendientes.map(mesTxt).join(', ')}. Ese mes lleva un coste estimado (en amarillo) hasta que entre la factura.`);
    if (t.variacionPct != null && Math.abs(t.variacionPct) >= 0.05 && t.previo != null && t.actual != null)
      avisos.push(`Tendencia de coste, ${prod}: ${t.variacionPct > 0 ? 'sube' : 'baja'} un ${Math.abs(t.variacionPct * 100).toFixed(1).replace('.', ',')} % (de ${eurTxt(t.previo)} a ${eurTxt(t.actual)} €/mes en los últimos 3 meses con factura). El simulador usa el coste de los últimos 3 meses.`);
  }
  for (const prod of ANUALES_IRREGULARES) if (costeProd.has(prod)) reglasCoste.push({ producto: prod, regla: 'Licencias anuales: coste = facturas recibidas del periodo entre los meses; no se añade estimado en los meses sin factura (duplicaría licencias ya pagadas).' });

  const activos = contratos.filter(c => c.active && c.product);
  const excluidos: DatasetMeta['excluidos'] = [];
  for (const prod of EXCLUIDOS) {
    const ex = activos.filter(c => c.product === prod);
    if (ex.length) excluidos.push({ producto: prod, contratos: ex.length, ingreso: r2(ex.reduce((a, c) => a + num(c.inc), 0)), motivo: 'Órdenes de horas de IT: no son tarifas recurrentes de cliente y no se suben con este simulador.' });
  }
  const utiles = activos.filter(c => !EXCLUIDOS.has(c.product));

  // PR22 changes only the own-network source/assignment. The active census,
  // requested interval/divisor and every other product retain their legacy rules.
  let network: SubidaNetworkResult | null = null;
  let networkConfig: ReturnType<typeof effectiveRedComponentesConfig> | null = null;
  const { redComponentesProductionConfigured } = await import('../rentabilidad/red-componentes-production');
  if (process.env.VERCEL_ENV === 'production' && process.env.RENTABILIDAD_ENABLED === '1'
    && !redComponentesProductionConfigured()) throw productionNetworkPending();
  if (redComponentesProductionConfigured()) {
    try {
      const sealed = await prisma.$transaction(async tx => {
        await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
        const identity = await tx.$queryRawUnsafe<any[]>(`SELECT current_database() AS db,current_user AS usr,
          current_setting('transaction_read_only') AS ro,current_setting('transaction_isolation') AS isolation,
          current_setting('session_replication_role') AS replication LIMIT 1`);
        if(identity.length!==1||identity[0].db!=='railway'||identity[0].usr!=='postgres'||identity[0].ro!=='on'
          ||identity[0].isolation!=='repeatable read'||identity[0].replication!=='origin')throw productionNetworkPending();
        return readProductionSubidaNetworkFromTransaction(tx,Array.from(rango));
      },{isolationLevel:'RepeatableRead',timeout:30_000,maxWait:10_000});
      const config = effectiveRedComponentesConfig(sealed.references, hasta);
      networkConfig = config;
      const movedDect = utiles.filter(c => c.product === 'Red propia' && canonicalRedTariff(c.tariff) === 'TERMINALIPDECT'
        && redComponentesTariff(config, c.tariff)?.inOwnNetwork === false);
      for (const contract of movedDect) contract.product = 'Comunicaciones unificadas';
      if (movedDect.length) avisos.push(`DECT: ${movedDect.length} contratos reclasificados de Red propia a Comunicaciones unificadas por decisión de Víctor; ingreso total del escenario idéntico.`);
      const candidates: SubidaNetworkCandidate[] = utiles.map(c => ({ key:c.code,contractCode:c.code,clientCode:c.ccode,
        clientName:c.client,clientCif:c.cif,product:c.product,tariff:c.tariff,active:c.active }));
      network = allocateProductionSubidaNetwork(sealed.evidence,candidates,sealed.references,div);
      // Only network quality/cost totals now use the fixed monthly pool. No other
      // product, historic operator index, active contract or scenario income changes.
      costeProd.set('Red propia',sealed.evidence.reduce((sum,e)=>({real:sum.real+e.month.real,est:sum.est+e.month.est}),{real:0,est:0}));
      costeMes.set('Red propia',new Map(sealed.evidence.map(e=>[e.month.month,{real:e.month.real,est:e.month.est}])));
      avisos.push(...network.notices);
      reglasCoste.push({producto:'Red propia',regla:`Media del periodo sobre ${div} meses con datos: fuentes REAL selladas de cada mes y matriz Production vigente, en una única lectura coherente; sin recalcular Draxton ni Dominios.`});
    } catch { throw productionNetworkPending(); }
  } else if (businessBlocksStageConfigured() && process.env.RENTABILIDAD_ENABLED === '1') {
    const { readRedComponentesVersions, networkReferences } = await import('../rentabilidad/red-componentes-store');
    const references = networkReferences(await readRedComponentesVersions((sql, args = []) => prisma.$queryRawUnsafe(sql, ...args)));
    const config = effectiveRedComponentesConfig(references, hasta);
    networkConfig = config;
    const movedDect = utiles.filter(c => c.product === 'Red propia' && canonicalRedTariff(c.tariff) === 'TERMINALIPDECT'
      && redComponentesTariff(config, c.tariff)?.inOwnNetwork === false);
    for (const contract of movedDect) contract.product = 'Comunicaciones unificadas';
    if (movedDect.length) avisos.push(`DECT: ${movedDect.length} contratos reclasificados de Red propia a Comunicaciones unificadas por decisión de Víctor; ingreso total del escenario idéntico.`);
    const scoped = await prisma.$queryRaw<{
      months: { month: string; sources: Record<string, unknown>[] | null }[] | null;
      contracts: Record<string, unknown>[] | null;
    }[]>(Prisma.sql`
      SELECT (SELECT jsonb_agg(jsonb_build_object('month', m->>'month', 'sources',
        (SELECT jsonb_agg(jsonb_build_object(
          'source', f->'source', 'sourceId', f->'sourceId', 'amount', f->'amount', 'status', f->'status', 'payer', f->'payer',
          'provider', f->'provider', 'proveedor', f->'proveedor', 'component', f->'component', 'componentId', f->'componentId', 'componente', f->'componente',
          'allocation', f->'allocation', 'commonCost', f->'commonCost', 'oneOff', f->'oneOff', 'nonRecurrent', f->'nonRecurrent',
          'directContract', f->'directContract', 'directClient', f->'directClient', 'clientIdentity', f->'clientIdentity', 'directSite', f->'directSite', 'site', f->'site',
          'directLineId', f->'directLineId', 'operatorLineId', f->'operatorLineId', 'identificadorLineaOperador', f->'identificadorLineaOperador',
          'lineId', f->'lineId', 'operatorIdentifier', f->'operatorIdentifier', 'identificadorLinea', f->'identificadorLinea',
          'lineIdentifier', f->'lineIdentifier', 'numeroLinea', f->'numeroLinea', 'telefono', f->'telefono', 'serviceId', f->'serviceId', 'operatorLineIdConflict', f->'operatorLineIdConflict'))
          FROM jsonb_array_elements(coalesce(p->'sources', '[]'::jsonb)) f)))
        FROM jsonb_array_elements(coalesce(s.payload->'monthly', '[]'::jsonb)) m,
          jsonb_array_elements(coalesce(m->'products', '[]'::jsonb)) p
        WHERE p->>'product' = 'Red propia' AND m->>'month' >= ${desde} AND m->>'month' <= ${hasta}) AS months,
        (SELECT jsonb_agg(jsonb_build_object('contractCode', c->'contractCode', 'clientCode', c->'clientCode', 'clientName', c->'clientName',
          'clientCif', c->'clientCif', 'description', c->'description', 'directSite', c->'directSite', 'site', c->'site',
          'directLineId', c->'directLineId', 'operatorLineId', c->'operatorLineId', 'identificadorLineaOperador', c->'identificadorLineaOperador',
          'lineId', c->'lineId', 'operatorIdentifier', c->'operatorIdentifier', 'identificadorLinea', c->'identificadorLinea',
          'lineIdentifier', c->'lineIdentifier', 'numeroLinea', c->'numeroLinea', 'telefono', c->'telefono', 'serviceId', c->'serviceId', 'operatorLineIdConflict', c->'operatorLineIdConflict',
          'costSources', (SELECT jsonb_agg(jsonb_build_object('source', f->'source', 'sourceId', f->'sourceId', 'status', f->'status', 'payer', f->'payer', 'method', f->'method',
            'provider', f->'provider', 'proveedor', f->'proveedor', 'component', f->'component', 'componentId', f->'componentId', 'componente', f->'componente'))
            FROM jsonb_array_elements(coalesce(c->'costSources', '[]'::jsonb)) f)))
          FROM jsonb_array_elements(coalesce(s.payload->'contracts', '[]'::jsonb)) c WHERE coalesce((c->>'active')::boolean, false)) AS contracts
      FROM rentabilidad_snapshots s WHERE s.id = ${s.id} LIMIT 1`);
    const metadata = new Map((scoped[0]?.contracts ?? []).map(c => [String(c.contractCode), c]));
    const candidates: SubidaNetworkCandidate[] = utiles.map(c => ({ ...metadata.get(c.code),
      key: c.code, contractCode: c.code, clientCode: c.ccode, clientName: c.client, clientCif: c.cif,
      product: c.product, tariff: c.tariff, active: c.active,
    }));
    const sources = new Map((scoped[0]?.months ?? []).map(m => [m.month, m.sources]));
    const monthly = Array.from(costeMes.get('Red propia') ?? []).map(([month, cost]) => ({ month, ...cost, sources: sources.get(month) }));
    network = asignarRedPropiaPeriodo(monthly, candidates, references, div);
    avisos.push(...network.notices);
    reglasCoste.push({ producto: 'Red propia', regla: `Media del periodo sobre ${div} meses con datos: reparto mensual por componentes TEMPLUS/XOC/COGENT/RIPE y matriz vigente en cada mes, sobre los contratos activos de la foto seleccionada; saldo no acreditado sin repartir, sin inferir por Mb ni ingresos.` });
  }

  const nombresGrupo = Array.from(new Set([...utiles.map(c => c.product), ...PARTIDAS_SIN_CONTRATO.filter(p => (ingMedio.get(p) ?? 0) > 0),
    ...(network && costeMes.has('Red propia') ? ['Red propia'] : [])])).sort((a, b) => a.localeCompare(b, 'es'));
  const grupos: Grupo[] = nombresGrupo.map(nombre => ({ nombre, fijoCoste: COSTE_FIJO(nombre), sinPrecio: SIN_PRECIO(nombre), propuesta: propuestaPorDefecto(nombre), categoria: productCategory(nombre) }));
  const gIdx = new Map(grupos.map((g, i) => [g.nombre, i]));

  // Pesos de reparto del coste dentro de cada producto: Mb (red propia), coste del mes de referencia (Draxton, por sede) o ingreso.
  const porProducto = new Map<string, FilaContrato[]>();
  for (const c of utiles) { const a = porProducto.get(c.product) ?? []; a.push(c); porProducto.set(c.product, a); }
  const peso = (c: FilaContrato, prod: string, todos: FilaContrato[]) => {
    if (prod === 'Red propia') return Math.max(0, num(c.speed));
    if (prod.startsWith('Draxton')) { const t = num(c.cost) + num(c.est); if (todos.some(x => num(x.cost) + num(x.est) > 0)) return Math.max(0, t); }
    return Math.max(0, num(c.inc));
  };

  // Tipo de cliente
  const [web, manual] = await Promise.all([
    prisma.$queryRaw<{ nif: string | null; cif: string | null; persona_fisica: boolean | null; organo_gestor: string | null; email: string | null; nombre: string | null }[]>(Prisma.sql`
      SELECT nif, cif, persona_fisica, organo_gestor, email, nombre FROM clientes_web LIMIT 5000`),
    prisma.$queryRaw<{ clave: string; tipo: string }[]>(Prisma.sql`SELECT clave, tipo FROM area2_subida_tipo_cliente LIMIT 5000`),
  ]);
  const webPorDoc = new Map<string, (typeof web)[number]>();
  for (const w of web) for (const d of [normDoc(w.cif), normDoc(w.nif)]) if (d && !webPorDoc.has(d)) webPorDoc.set(d, w);
  const manualMap = new Map(manual.map(m => [m.clave, m.tipo as TipoCliente]));

  const clientes: Cliente[] = []; const cIdx = new Map<string, number>();
  const clienteDe = (code: string | null, nombre: string, cif: string | null): number => {
    const id = code ? `isp:${code}` : `doc:${normDoc(cif) || nombre}`;
    const hit = cIdx.get(id); if (hit != null) return hit;
    const w = webPorDoc.get(normDoc(cif));
    let tipo: TipoCliente = 'E'; let origen: Cliente['tipoOrigen'] = 'NIF';
    const man = manualMap.get(id);
    if (man) { tipo = man; origen = 'MANUAL'; }
    else if (w?.organo_gestor || tipoPorNombre(nombre)) { tipo = 'P'; origen = w?.organo_gestor ? 'CRM' : 'NOMBRE'; }
    else if (w?.persona_fisica === true) { tipo = 'R'; origen = 'CRM'; }
    else if (w?.persona_fisica === false) { tipo = 'E'; origen = 'CRM'; }
    else { const d = tipoPorDocumento(cif); if (d === 'R') { tipo = 'R'; origen = 'NIF'; } }
    clientes.push({ id, nombre, cif: cif || null, tipo, tipoOrigen: origen, email: w?.email ?? null });
    cIdx.set(id, clientes.length - 1); return clientes.length - 1;
  };

  const contratosOut: Contrato[] = [];
  const calidad: DatasetMeta['calidadCoste'] = {};
  for (const [prod, lista] of porProducto) {
    const cb = costeBase(prod);
    const realM = cb.real; const estM = cb.est; const costeTotal = realM + estM;
    calidad[prod] = { real: r2(realM), estimado: r2(estM) };
    const pesos = lista.map(c => peso(c, prod, lista)); const suma = pesos.reduce((a, b) => a + b, 0);
    lista.forEach((c, i) => {
      const w = suma > 0 ? pesos[i] / suma : 1 / lista.length;
      const red = network?.allocations.get(c.code);
      const coste = network && prod === 'Red propia' ? r2((red?.real ?? 0) + (red?.est ?? 0))
        : r2(costeTotal * w) + r2((red?.real ?? 0) + (red?.est ?? 0));
      const estimado = network && prod === 'Red propia' ? red?.est ?? 0
        : (costeTotal ? r2(costeTotal * w * (estM / (realM + estM || 1))) : 0) + (red?.est ?? 0);
      const ingreso = num(c.inc ?? 0);
      contratosOut.push({
        clave: c.code, cliente: clienteDe(c.ccode, c.client, c.cif), grupo: gIdx.get(prod)!, codigo: c.code, tarifa: c.tariff ?? '',
        periodicidad: perMap.get(c.code) ?? 'M', ingreso: r2(ingreso), coste: r2(coste), costeEstimado: r2(estimado),
        ...(networkConfig ? (() => {
          const row = redComponentesTariff(networkConfig, c.tariff);
          const own = prod === 'Red propia' && row?.inOwnNetwork === true;
          const group = own ? redNetworkGroup(c.tariff, { group: row?.group ?? '', inOwnNetwork: row?.inOwnNetwork === true }) : null;
          return { tieneRedpropia: own, redNetworkGroup: group, grupoRed: group, redNetworkReview: row?.review ?? false,
            componentesRed: Object.fromEntries(Object.entries(network?.components?.get(c.code) ?? {}).map(([name, v]) => [name, { real: v.real, estimado: v.est }])) };
        })() : {}),
      });
    });
  }
  if (network && costeMes.has('Red propia')) {
    const cb = costeBase('Red propia'); calidad['Red propia'] = { real: r2(cb.real), estimado: r2(cb.est) };
    const saldo = network.unallocated;
    if (saldo.real || saldo.est || contratosOut.some(k => grupos[k.grupo].nombre === 'Red propia' && redCensusTermination(k.codigo, hasta))) {
      const nombre = 'Saldo proveedor Red propia sin repartir';
      contratosOut.push({ clave: 'sc:red-propia:sin-repartir', cliente: clienteDe('sc:red-propia:sin-repartir', nombre, null),
        grupo: gIdx.get('Red propia')!, codigo: '—', tarifa: nombre, periodicidad: 'M', ingreso: 0,
        coste: r2(saldo.real + saldo.est), costeEstimado: saldo.est, sinContrato: true });
    }
  }
  // Partidas sin contrato: una línea por producto, con el coste del producto entero.
  for (const prod of PARTIDAS_SIN_CONTRATO) {
    const gi = gIdx.get(prod); if (gi == null) continue;
    const cb = costeBase(prod);
    calidad[prod] = { real: r2(cb.real), estimado: r2(cb.est) };
    const ci = clienteDe(`sc:${prod}`, `Partida sin contrato · ${prod}`, null);
    contratosOut.push({ clave: `sc:${prod}`, cliente: ci, grupo: gi, codigo: '—', tarifa: 'Facturación sin contrato en ISP', periodicidad: 'M',
      ingreso: r2((ingMedio.get(prod) ?? 0) / div), coste: r2(cb.real + cb.est), costeEstimado: r2(cb.est), sinContrato: true });
  }
  // Contratos de ISP sin importe (listado 299 sin precio en la hoja de contratos): no se pueden subir y no llevan coste; se apartan y se cuentan.
  const sinImporte = { contratos: 0, productos: {} as Record<string, number> };
  const conImporte = contratosOut.filter(k => {
    const quitar = grupos[k.grupo].nombre !== 'Red propia' && !k.sinContrato && k.ingreso <= 0 && k.coste <= 0.005;
    if (quitar) { sinImporte.contratos++; const g = grupos[k.grupo].nombre; sinImporte.productos[g] = (sinImporte.productos[g] ?? 0) + 1; }
    return !quitar;
  });
  contratosOut.length = 0; contratosOut.push(...conImporte);
  if (sinImporte.contratos) avisos.push(`${sinImporte.contratos} contratos activos de ISP sin importe en el panel (no se pueden subir) quedan fuera del simulador.`);
  contratosOut.sort((a, b) => a.cliente - b.cliente || a.grupo - b.grupo);
  if (!contratosOut.length) avisos.push('No hay contratos activos en la foto de Rentabilidad.');
  return readRedCensusDataset({
    grupos, clientes, contratos: contratosOut,
    meta: { desde, hasta, mesReferencia: s.month, snapshotVersion: s.version, generadoAt: new Date().toISOString(), fuenteCoste: 'REPARTO_RENTABILIDAD' as const, excluidos, calidadCoste: calidad, avisos, sinImporte, reglasCoste, tendencias },
  }, hasta);
}

export async function datasetDisponible(): Promise<boolean> {
  try {
    const r = await prisma.$queryRaw<{ t: string | null; e: string | null }[]>(Prisma.sql`SELECT to_regclass('public.rentabilidad_snapshots')::text AS t, to_regclass('public.area2_subida_escenarios')::text AS e LIMIT 1`);
    return Boolean(r[0]?.t && r[0]?.e);
  } catch { return false; }
}
