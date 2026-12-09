import {
  allocateRedComponent, effectiveRedComponentesConfig, hasRedDirectIdentity,
  canonicalRedTariff, redComponent, redComponentesTariff, redDirectCandidates,
  type RedComponentCandidate, type RedComponentesReference,
} from '../rentabilidad/red-componentes';

export interface SubidaNetworkMonth {
  month: string; real: number; est: number;
  sources?: readonly Record<string, unknown>[] | null;
}
export interface SubidaNetworkCandidate extends RedComponentCandidate {
  key: string; contractCode: string; product: string; active: boolean;
  costSources?: readonly Record<string, unknown>[];
}
export interface SubidaNetworkAmount { real: number; est: number }
export interface SubidaNetworkResult {
  allocations: Map<string, SubidaNetworkAmount>;
  unallocated: SubidaNetworkAmount;
  notices: string[];
  components?: Map<string, Record<string, SubidaNetworkAmount>>;
}
const cents = (amount: number) => Math.round((amount + Number.EPSILON) * 100);
const supplierIdentity = (source: Record<string, unknown>) => [
  redComponent(String(source.provider ?? source.proveedor ?? '')) ?? canonicalRedTariff(source.provider ?? source.proveedor),
  redComponent(source),
];
const sameSource = (a: Record<string, unknown>, b: Record<string, unknown>) =>
  !!a.source && !!b.source && a.source === b.source && String(a.sourceId ?? '') === String(b.sourceId ?? '')
  && a.status === b.status && String(a.payer ?? 'IO') === String(b.payer ?? 'IO')
  && JSON.stringify(supplierIdentity(a)) === JSON.stringify(supplierIdentity(b));

/** Desglose documental del importe ya asignado. Reconcilia céntimos con el total
 * canónico, no vuelve a repartir el pool entre contratos ni altera sus costes. */
export function averageSubidaComponents(parts: Record<string, SubidaNetworkAmount>, divisor: number, target: SubidaNetworkAmount) {
  const keys = Object.keys(parts).sort();
  if (!keys.length) return {};
  const round = (estimated: boolean) => {
    const exact = keys.map(key => (estimated ? parts[key].est : parts[key].real + parts[key].est) * 100 / divisor);
    const values = exact.map(Math.floor);
    const goal = cents(estimated ? target.est : target.real + target.est);
    const ranked = exact.map((v, i) => ({ i, rest: v - values[i] })).sort((a, b) => b.rest - a.rest || a.i - b.i);
    const difference = goal - values.reduce((sum, v) => sum + v, 0);
    for (let i = 0; i < Math.abs(difference); i++) values[ranked[i % ranked.length].i] += Math.sign(difference);
    return values;
  };
  const total = round(false), est = round(true);
  return Object.fromEntries(keys.map((key, i) => [key, { real: (total[i] - est[i]) / 100, est: est[i] / 100 }]));
}

/** Round actual monthly assignments only after averaging. No last-month substitution,
 * income/speed inference or second allocation of an unidentified supplier pool.
 * The divisor is the existing count of months with report data, including months
 * without a Red propia source. The current selected snapshot is the active census.
 */
export function asignarRedPropiaPeriodo(
  months: readonly SubidaNetworkMonth[], candidates: readonly SubidaNetworkCandidate[],
  references: readonly RedComponentesReference[], divisor: number,
): SubidaNetworkResult {
  if (!Number.isInteger(divisor) || divisor < 1) throw new Error('Divisor mensual inválido');
  const totals = new Map<string, SubidaNetworkAmount>();
  const components = new Map<string, Record<string, SubidaNetworkAmount>>();
  for (const row of candidates) {
    if (!row.key || totals.has(row.key)) throw new Error('Identidad de contrato ausente o duplicada');
    totals.set(row.key, { real: 0, est: 0 });
    components.set(row.key, {});
  }
  const balance = { real: 0, est: 0 }, notices: string[] = [];
  const seenMonths = new Set<string>();
  for (const month of months) {
    if (seenMonths.has(month.month)) throw new Error('Mes de red duplicado');
    seenMonths.add(month.month);
    if (![month.real, month.est].every(Number.isFinite)) throw new Error('Coste mensual de red inválido');
    balance.real += month.real; balance.est += month.est;
    // Real one-off costs are excluded by costeBase; estimated costs keep the
    // existing report semantics. Missing recurrence metadata is never guessed.
    const sources = (month.sources ?? []).filter(s => !(s.status === 'REAL' && (s.oneOff === true || s.nonRecurrent === true)));
    const identities = new Set<string>();
    let valid = Array.isArray(month.sources), sourceReal = 0, sourceEst = 0;
    for (const source of sources) {
      if (source.amount === null || source.amount === undefined || source.amount === '' || !Number.isFinite(Number(source.amount))
        || typeof source.status !== 'string' || !source.status) { valid = false; continue; }
      const identity = source.source != null || source.sourceId != null
        ? JSON.stringify([source.source ?? null, source.sourceId ?? null, source.status, source.payer ?? 'IO', ...supplierIdentity(source)])
        : JSON.stringify(source);
      if (identities.has(identity)) valid = false;
      identities.add(identity);
      if (source.status === 'REAL') sourceReal += Number(source.amount); else sourceEst += Number(source.amount);
    }
    if (!valid || cents(sourceReal) !== cents(month.real) || cents(sourceEst) !== cents(month.est)) {
      if (month.real || month.est || sources.length) notices.push(`Red propia ${month.month}: fuentes mensuales ausentes, duplicadas o no conciliadas con el coste recurrente; el saldo queda sin repartir (sin fallback por Mb).`);
      continue;
    }
    let config: ReturnType<typeof effectiveRedComponentesConfig>;
    try { config = effectiveRedComponentesConfig(references, month.month); }
    catch {
      notices.push(`Red propia ${month.month}: matriz vigente inválida; el saldo queda sin repartir.`);
      continue;
    }
    const consumers = candidates.filter(c => c.active && (c.product === 'Red propia' || redComponentesTariff(config, c.tariff ?? c.tarifa) !== null));
    for (const source of sources) {
      const component = redComponent(source), amount = Number(source.amount);
      if (!amount) continue;
      const historicalDirect = !hasRedDirectIdentity(source) && candidates.some(c =>
        (c.costSources ?? []).some(fragment => sameSource(fragment, source) && /direct/i.test(String(fragment.method ?? ''))));
      let allocations: { key: string; amount: number }[] = [];
      if (component && source.allocation !== 'UNALLOCATED' && !source.commonCost && !historicalDirect) {
        if (hasRedDirectIdentity(source)) {
          const direct = redDirectCandidates({ ...source, product: 'Red propia' }, candidates.filter(c => c.active));
          if (direct.length === 1) allocations = [{ key: String(direct[0].key), amount: cents(amount) / 100 }];
        } else allocations = allocateRedComponent({ ...source, amount }, consumers, config);
      }
      const field = source.status === 'REAL' ? 'real' : 'est';
      for (const allocation of allocations) {
        const target = totals.get(allocation.key);
        if (!target) throw new Error('Contrato de red fuera del censo');
        target[field] += allocation.amount; balance[field] -= allocation.amount;
        const parts = components.get(allocation.key)!;
        const part = parts[component!] ?? { real: 0, est: 0 };
        part[field] += allocation.amount; parts[component!] = part;
      }
      if (!allocations.length) notices.push(`Red propia ${month.month}: ${component ?? 'proveedor no configurado'} sin reparto acreditado; se conserva en el saldo sin repartir.`);
    }
  }
  // Largest remainder on signed euro cents handles refunds too. Average total
  // and estimated independently, so both the final pool and its estimate agree
  // with costeBase after cent rounding, without a synthetic rounding loss.
  const keys = [...totals.keys()].sort();
  const values = [...keys.map(key => totals.get(key)!), balance];
  const average = (field: 'total' | 'est') => {
    const exact = values.map(v => (field === 'total' ? v.real + v.est : v.est) * 100 / divisor);
    const rounded = exact.map(v => Math.floor(v));
    const target = Math.round(exact.reduce((sum, v) => sum + v, 0) + Number.EPSILON);
    const ranking = exact.map((v, index) => ({ index, remainder: v - rounded[index] }))
      .sort((a, b) => b.remainder - a.remainder || a.index - b.index);
    const left = target - rounded.reduce((sum, v) => sum + v, 0);
    for (let i = 0; i < left; i++) rounded[ranking[i % ranking.length].index]++;
    return rounded;
  };
  const total = average('total'), estimated = average('est');
  const amounts = total.map((v, i) => ({ real: (v - estimated[i]) / 100, est: estimated[i] / 100 }));
  return { allocations: new Map(keys.map((key, i) => [key, amounts[i]])), unallocated: amounts[amounts.length - 1], notices,
    components: new Map(keys.map((key, i) => [key, averageSubidaComponents(components.get(key)!, divisor, amounts[i])])) };
}
