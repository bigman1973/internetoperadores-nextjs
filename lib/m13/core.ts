import { createHash } from 'node:crypto';
import type { Alert, BilledService, Company, Group, Invoice, Margin, Proposal, Service, Summary } from './types';

/** Months are deliberately strict: no implicit rollover or local timezone. */
export function validMonth(month: string): boolean {
  return typeof month === 'string' && /^(?!0000)\d{4}-(0[1-9]|1[0-2])$/.test(month);
}

export function previousMonth(month: string): string {
  if (!validMonth(month)) throw new Error('Mes inválido; se espera AAAA-MM');
  const year = Number(month.slice(0, 4));
  const part = Number(month.slice(5));
  if (year === 1 && part === 1) throw new Error('Mes anterior fuera del rango admitido');
  return part === 1 ? `${String(year - 1).padStart(4, '0')}-12` : `${month.slice(0, 4)}-${String(part - 1).padStart(2, '0')}`;
}

function bounds(month: string): { first: string; last: string } {
  if (!validMonth(month)) throw new Error('Mes inválido; se espera AAAA-MM');
  const year = Number(month.slice(0, 4));
  const m = Number(month.slice(5));
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];
  return { first: `${month}-01`, last: `${month}-${days}` };
}

function dateOnly(value: string, context: string): string {
  // ISO timestamps are accepted, but never converted through the machine timezone.
  if (!/^\d{4}-\d{2}-\d{2}(?:$|T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})?$)/.test(value)) {
    throw new Error(`Fecha inválida en ${context}`);
  }
  const date = value.slice(0, 10);
  const range = bounds(date.slice(0, 7));
  if (date < range.first || date > range.last) throw new Error(`Fecha inválida en ${context}`);
  return date;
}

function cents(value: number, context: string): number {
  if (!Number.isSafeInteger(value)) throw new Error(`Céntimos no enteros o fuera de rango en ${context}`);
  return value;
}

function add(a: number, b: number): number {
  return cents(a + b, 'suma');
}

function nullableSum(values: (number | null)[]): number | null {
  return values.includes(null) ? null : (values as number[]).reduce(add, 0);
}

function unique<T>(rows: T[], id: (row: T) => string | number, fingerprint: (row: T) => unknown, context: string): T[] {
  const found = new Map<string | number, { row: T; signature: string }>();
  for (const row of rows) {
    const key = id(row);
    const signature = JSON.stringify(fingerprint(row));
    const old = found.get(key);
    if (old && old.signature !== signature) throw new Error(`Conflicto de ${context} con id ${key}`);
    if (!old) found.set(key, { row, signature });
  }
  return [...found.values()].map(value => value.row);
}

function companiesOnce(companies: Company[]): Company[] {
  for (const c of companies) if (!Number.isSafeInteger(c.id) || c.id <= 0) throw new Error('Identificador de empresa inválido');
  // Only the business-group fields participate; unrelated integration identifiers are not inspected.
  return unique(companies, c => c.id, c => [c.name, c.nif, c.email, c.code, c.groupId ?? null], 'empresa').sort((a, b) => a.id - b.id);
}

function servicesOnce(services: Service[]): Service[] {
  return unique(services, s => s.id, s => [s.companyId, s.key, s.label, s.start, s.end, s.active, s.quantity, s.priceCents], 'contrato');
}

function checkCompanies(rows: { companyId: number }[], companies: Company[]): void {
  const ids = new Set(companies.map(c => c.id));
  for (const row of rows) if (!ids.has(row.companyId)) throw new Error(`Empresa desconocida: ${row.companyId}`);
}

function effective(service: Service, month: string): boolean {
  const { first, last } = bounds(month);
  const start = service.start === null ? null : dateOnly(service.start, 'inicio de contrato');
  const end = service.end === null ? null : dateOnly(service.end, 'baja de contrato');
  if (start && end && end < start) throw new Error(`Periodo de contrato inválido: ${service.id}`);
  // A terminated contract can still be effective in a historical month before its end date.
  return (service.active || end !== null) && (!start || start <= last) && (!end || end >= first);
}

function normalizeNif(value: string | null): string | null {
  if (!value) return null;
  const normalized = value.toUpperCase().replace(/[\s.\-/]/g, '');
  return /^(?:[ABCDEFGHJNPQRSUVW]\d{7}[0-9A-J]|\d{8}[A-Z]|[XYZ]\d{7}[A-Z])$/.test(normalized) ? normalized : null;
}

const publicDomains = new Set([
  'gmail.com', 'googlemail.com', 'hotmail.com', 'hotmail.es', 'outlook.com', 'outlook.es', 'live.com', 'live.es', 'msn.com',
  'yahoo.com', 'yahoo.es', 'ymail.com', 'rocketmail.com', 'icloud.com', 'me.com', 'mac.com', 'aol.com', 'proton.me',
  'protonmail.com', 'pm.me', 'gmx.com', 'gmx.es', 'gmx.de', 'mail.com', 'email.com', 'zoho.com', 'yandex.com', 'yandex.ru',
  'correo.com', 'terra.es', 'telefonica.net', 'wanadoo.es', 'orange.es', 'ono.com', 'eresmas.com', 'tutanota.com', 'tuta.com',
  'example.com', 'example.org', 'example.net', 'example.es', 'ejemplo.com', 'ejemplo.es', 'test.com', 'test.es',
  'empresa.com', 'tuempresa.com', 'noemail.com', 'nomail.com', 'sinemail.com', 'sincorreo.com', 'none.com', 'null.com',
]);

function corporateDomain(email: string | null): string | null {
  if (!email) return null;
  const match = /^([^\s@]+)@([^\s@]+)$/.exec(email.trim().toLowerCase());
  if (!match) return null;
  const [, local, domain] = match;
  if (/^(?:none|null|noemail|sinemail|sincorreo|noreply|no-reply|donotreply|test|example|ejemplo)$/.test(local)) return null;
  if (!/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,63}$/.test(domain)) return null;
  if (/\.(?:invalid|test|example|local|localhost)$/.test(domain)) return null;
  if (/^(?:yahoo|hotmail|outlook|live|gmail|googlemail|gmx|aol|yandex)\./.test(domain)) return null;
  for (const blocked of publicDomains) if (domain === blocked || domain.endsWith(`.${blocked}`)) return null;
  return domain;
}

const genericNames = new Set([
  'grupo', 'empresa', 'empresas', 'cliente', 'clientes', 'proveedor', 'proveedores', 'servicio', 'servicios', 'varios', 'varias',
  'generico', 'generica', 'desconocido', 'desconocida', 'sin', 'nombre', 'datos', 'pendiente', 'prueba', 'pruebas', 'test',
  'demo', 'no', 'usar', 'borrar', 'nuevo', 'nueva', 'alta', 'sociedad', 'limitada', 'anonima', 'unipersonal', 'telecom',
  'telecomunicaciones', 'internet', 'operador', 'operadores', 'comunidad', 'propietarios', 'administracion', 'de', 'del', 'la', 'el', 'los', 'las', 'y',
]);

function normalizedName(name: string): string | null {
  const normalized = name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/\b(?:sociedad\s+(?:de\s+responsabilidad\s+)?(?:limitada|anonima)|unipersonal|srl|slne)\b/g, ' ')
    .replace(/\b(?:s[\s.]*r[\s.]*l|s[\s.]*l[\s.]*u?|s[\s.]*a[\s.]*u?|s[\s.]*c[\s.]*c[\s.]*l|s[\s.]*c|s[\s.]*coop)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ');
  const tokens = normalized.split(' ');
  const meaningful = tokens.filter(t => !genericNames.has(t) && /[a-z]{4,}/.test(t) && !/^(.)\1+$/.test(t) && !/^(?:xxxx|aaaa|asdf|qwerty|null|none|n\/a)$/.test(t));
  return meaningful.length ? normalized : null;
}

/** Recommendations only: no mutation, persistence, or automatic confirmation. */
export function proposeGroups(companies: Company[], groups: Group[]): Proposal[] {
  const rows = companiesOnce(companies);
  const groupRows = unique(groups, g => g.id, g => [g.name, g.notes, g.version, [...new Set(g.companyIds)].sort((a, b) => a - b)], 'grupo');
  const assignments = new Map<number, Set<string>>(rows.map(c => [c.id, new Set(c.groupId ? [c.groupId] : [])]));
  for (const group of groupRows) for (const id of group.companyIds) assignments.get(id)?.add(group.id);
  const eligible = rows.filter(c => assignments.get(c.id)!.size <= 1);
  const parent = new Map(eligible.map(c => [c.id, c.id]));
  const root = (id: number): number => {
    let value = id;
    while (parent.get(value) !== value) value = parent.get(value)!;
    return value;
  };
  const buckets = new Map<string, { ids: number[]; reason: string; nif: boolean }>();
  for (const c of eligible) {
    const signals: [string, string | null, string, boolean][] = [
      ['nif', normalizeNif(c.nif), 'NIF coincidente', true],
      ['domain', corporateDomain(c.email), 'Dominio corporativo coincidente', false],
      ['name', normalizedName(c.name), 'Nombre normalizado coincidente', false],
    ];
    for (const [kind, value, reason, nif] of signals) {
      if (!value) continue;
      const key = `${kind}:${value}`;
      if (!buckets.has(key)) buckets.set(key, { ids: [], reason: `${reason}: ${value}`, nif });
      buckets.get(key)!.ids.push(c.id);
    }
  }
  for (const bucket of buckets.values()) {
    const ids = bucket.ids;
    for (let i = 1; i < ids.length; i++) parent.set(root(ids[i]), root(ids[0]));
  }
  const components = new Map<number, number[]>();
  for (const c of eligible) {
    const id = root(c.id);
    if (!components.has(id)) components.set(id, []);
    components.get(id)!.push(c.id);
  }
  const proposals: Proposal[] = [];
  for (const linked of components.values()) {
    if (linked.length < 2) continue;
    const assigned = new Set(linked.flatMap(id => [...assignments.get(id)!]));
    // Reject a whole ambiguous component instead of bridging already distinct groups.
    if (assigned.size > 1) continue;
    const existingGroupId = [...assigned][0] ?? null;
    if (existingGroupId && !linked.some(id => assignments.get(id)!.size === 0)) continue;
    const existing = groupRows.find(g => g.id === existingGroupId);
    // Preserve all known members when recommending an extension of a group.
    const ids = [...new Set([...linked, ...(existing?.companyIds ?? []).filter(id => assignments.get(id)?.size === 1)])].sort((a, b) => a - b);
    const evidence = [...buckets.values()].filter(b => b.ids.length > 1 && b.ids.every(id => linked.includes(id)));
    const reasons = evidence.map(b => b.reason).sort();
    const high = evidence.some(b => b.nif && linked.every(id => b.ids.includes(id)));
    proposals.push({
      key: `m13:group:${createHash('sha256').update(JSON.stringify({ ids, existingGroupId, existingVersion: existing?.version ?? null, reasons })).digest('hex')}`,
      companyIds: ids,
      suggestedName: existing?.name ?? rows.find(c => c.id === ids[0])!.name.trim(),
      reasons,
      confidence: high ? 'high' : 'medium',
      existingGroupId,
    });
  }
  return proposals.sort((a, b) => a.key.localeCompare(b.key));
}

/** Signed integer cents, including credit notes. Pending is the provided snapshot, not a reconstructed payment ledger. */
export function summarize(companies: Company[], invoices: Invoice[], services: Service[], margins: Margin[], month: string): { summaries: Summary[]; total: Summary } {
  const { first, last } = bounds(month);
  const rows = companiesOnce(companies);
  const invoiceRows = unique(invoices, i => i.id, i => [i.companyId, i.date, i.netCents, i.grossCents, i.pendingCents], 'factura');
  const serviceRows = servicesOnce(services);
  const marginRows = unique(margins, m => `${m.companyId}:${m.month}`, m => [m.marginCents, m.pending], 'margen');
  checkCompanies([...invoiceRows, ...serviceRows, ...marginRows], rows);
  const dates = new Map<string, string>();
  for (const i of invoiceRows) {
    dates.set(i.id, dateOnly(i.date, 'factura'));
    cents(i.netCents, 'factura'); cents(i.grossCents, 'factura');
    if (i.pendingCents !== null) cents(i.pendingCents, 'deuda de factura');
  }
  for (const m of marginRows) {
    if (!validMonth(m.month)) throw new Error('Mes de margen inválido');
    if (m.marginCents !== null) cents(m.marginCents, 'margen');
  }
  // Validate periods even if an input contract is outside the selected companies/month.
  const effectiveIds = new Set(serviceRows.filter(s => effective(s, month)).map(s => s.id));
  const summaries: Summary[] = rows.map(c => {
    const historical = invoiceRows.filter(i => i.companyId === c.id && dates.get(i.id)! <= last);
    const monthly = historical.filter(i => dates.get(i.id)! >= first);
    const margin = marginRows.find(m => m.companyId === c.id && m.month === month);
    return {
      companyId: c.id, name: c.name, invoiceCount: monthly.length,
      billedNetCents: monthly.reduce((sum, i) => add(sum, i.netCents), 0),
      billedGrossCents: monthly.reduce((sum, i) => add(sum, i.grossCents), 0),
      collectedCents: nullableSum(monthly.map(i => i.pendingCents === null ? null : add(i.grossCents, -i.pendingCents))),
      debtCents: nullableSum(historical.map(i => i.pendingCents)),
      activeContracts: serviceRows.filter(s => s.companyId === c.id && effectiveIds.has(s.id)).length,
      marginCents: margin?.marginCents ?? null,
      marginPending: !margin || margin.pending || margin.marginCents === null,
    };
  });
  const total: Summary = {
    companyId: null, name: 'Total', invoiceCount: summaries.reduce((s, c) => add(s, c.invoiceCount), 0),
    billedNetCents: summaries.reduce((s, c) => add(s, c.billedNetCents), 0),
    billedGrossCents: summaries.reduce((s, c) => add(s, c.billedGrossCents), 0),
    collectedCents: nullableSum(summaries.map(c => c.collectedCents)), debtCents: nullableSum(summaries.map(c => c.debtCents)),
    activeContracts: summaries.reduce((s, c) => add(s, c.activeContracts), 0),
    marginCents: nullableSum(summaries.map(c => c.marginCents)), marginPending: summaries.some(c => c.marginPending),
  };
  return { summaries, total };
}

// Rational arithmetic prevents decimal quantities and weighted unit prices from drifting.
type Rational = { n: bigint; d: bigint };
const ZERO = BigInt(0);
const ONE = BigInt(1);
const MILLION = BigInt(1000000);
const zero: Rational = { n: ZERO, d: ONE };
function gcd(a: bigint, b: bigint): bigint {
  a = a < ZERO ? -a : a; b = b < ZERO ? -b : b;
  while (b) [a, b] = [b, a % b];
  return a || ONE;
}
function rational(n: bigint, d = ONE): Rational {
  if (d === ZERO) throw new Error('División por cero');
  if (d < ZERO) { n = -n; d = -d; }
  const g = gcd(n, d);
  return { n: n / g, d: d / g };
}
function plus(a: Rational, b: Rational): Rational { return rational(a.n * b.d + b.n * a.d, a.d * b.d); }
function compare(a: Rational, b: Rational): number {
  const delta = a.n * b.d - b.n * a.d;
  return delta < ZERO ? -1 : delta > ZERO ? 1 : 0;
}
function quantity(value: string | null): Rational | null {
  if (value === null || !/^[+-]?\d+(?:[.,]\d+)?$/.test(value.trim()) || value.length > 100) return null;
  const text = value.trim().replace(',', '.');
  const decimal = text.split('.')[1]?.length ?? 0;
  return rational(BigInt(text.replace('.', '')), BigInt(10) ** BigInt(decimal));
}
function show(value: Rational): string {
  if (value.d === ONE) return String(value.n);
  const sign = value.n < ZERO ? '-' : '';
  const n = value.n < ZERO ? -value.n : value.n;
  const decimal = String((n % value.d) * MILLION / value.d).padStart(6, '0').replace(/0+$/, '');
  return `${sign}${n / value.d}${decimal ? `.${decimal}` : ''}${(n % value.d) * MILLION % value.d ? ' (aprox.)' : ''}`;
}

/** Exact canonical key only: never infer identity from labels or substring matches. */
function canonicalKey(key: string): string { return key.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' '); }

type Aggregate = { companyId: number; key: string; label: string; quantity: Rational | null; price: Rational | null; net: number | null; positive: boolean; partial: string[]; count: number };
function aggregate(rows: { companyId: number; key: string; label: string; quantity: string | null; priceCents: number | null; netCents?: number | null }[]): Map<string, Aggregate> {
  const buckets = new Map<string, typeof rows>();
  for (const row of rows) {
    const key = canonicalKey(row.key);
    if (!key) continue;
    const id = JSON.stringify([row.companyId, key]);
    if (!buckets.has(id)) buckets.set(id, []);
    buckets.get(id)!.push(row);
  }
  const result = new Map<string, Aggregate>();
  for (const [id, items] of buckets) {
    const quantities = items.map(row => quantity(row.quantity));
    const prices = items.map(row => row.priceCents === null ? null : rational(BigInt(cents(row.priceCents, 'precio'))));
    const q = quantities.includes(null) ? null : (quantities as Rational[]).reduce(plus, zero);
    let price: Rational | null = null;
    if (!prices.includes(null)) {
      const known = prices as Rational[];
      if (known.every(p => compare(p, known[0]) === 0)) price = known[0];
      else if (q && q.n > ZERO && quantities.every(v => v !== null && v.n >= ZERO)) {
        const weighted = known.reduce((sum, p, i) => plus(sum, rational(p.n * quantities[i]!.n, p.d * quantities[i]!.d)), zero);
        price = rational(weighted.n * q.d, weighted.d * q.n);
      }
    }
    const hasNet = items.some(row => 'netCents' in row);
    const net = hasNet ? nullableSum(items.map(row => row.netCents == null ? null : cents(row.netCents, 'línea facturada'))) : null;
    const partial: string[] = [];
    if (q === null) partial.push('unidades no disponibles en todas las líneas');
    if (price === null) partial.push('precio unitario no comparable');
    if (hasNet && net === null) partial.push('importe facturado incompleto');
    result.set(id, {
      companyId: items[0].companyId, key: canonicalKey(items[0].key), label: [...new Set(items.map(r => r.label.trim()).filter(Boolean))].sort()[0] ?? canonicalKey(items[0].key),
      quantity: q, price, net, positive: (net !== null && net > 0) || (q !== null && q.n > ZERO) || (price !== null && price.n > ZERO), partial, count: items.length,
    });
  }
  return result;
}

export function detectAlerts(companies: Company[], services: Service[], billed: BilledService[], month: string): Alert[] {
  bounds(month);
  const prev = previousMonth(month);
  const rows = companiesOnce(companies);
  const contracts = servicesOnce(services);
  const billRows = unique(billed, b => b.id, b => [b.companyId, b.key, b.label, b.month, b.quantity, b.priceCents, b.netCents], 'línea facturada');
  checkCompanies([...contracts, ...billRows], rows);
  for (const b of billRows) {
    if (!validMonth(b.month)) throw new Error('Mes de línea facturada inválido');
    if (b.priceCents !== null) cents(b.priceCents, 'precio');
    if (b.netCents !== null) cents(b.netCents, 'línea facturada');
  }
  const active = aggregate(contracts.filter(s => effective(s, month)));
  const old = aggregate(billRows.filter(b => b.month === prev));
  const current = aggregate(billRows.filter(b => b.month === month));
  const allContracts = new Set(contracts.filter(s => canonicalKey(s.key)).map(s => JSON.stringify([s.companyId, canonicalKey(s.key)])));
  const names = new Map(rows.map(c => [c.id, c.name]));
  const alerts = new Map<string, Alert>();
  const idFor = (companyId: number, key: string) => JSON.stringify([companyId, key]);
  const partialEvidence = (...values: (Aggregate | undefined)[]): string[] => {
    const missing = [...new Set(values.flatMap(a => a?.partial ?? []))].sort();
    return missing.length ? [`Detección parcial: ${missing.join('; ')}. No se presuponen unidades ni precios.`] : [];
  };
  const emit = (type: Alert['type'], from: number, to: number | null, a: Aggregate, title: string, detail: string, evidence: string[], danger = false) => {
    const id = `m13:${type}:${month}:${from}:${to ?? '-'}:${encodeURIComponent(a.key)}`;
    alerts.set(id, { id, type, title, detail, fromCompanyId: from, toCompanyId: to, serviceKey: a.key, severity: danger ? 'danger' : 'warning', evidence });
  };
  const compareValues = (before: Aggregate, after: Aggregate, to: number | null) => {
    const evidence = [`Clave canónica exacta: ${before.key}`, `Meses comparados: ${prev} → ${month}`, ...partialEvidence(before, after)];
    if (before.quantity !== null && after.quantity !== null && compare(before.quantity, after.quantity) !== 0) {
      emit('QUANTITY', before.companyId, to, after, `Cambio de unidades: ${after.label}`, `Unidades agregadas explícitas: ${show(before.quantity)} → ${show(after.quantity)}.`, evidence);
    }
    if (before.price !== null && after.price !== null && compare(before.price, after.price) !== 0) {
      emit('PRICE', before.companyId, to, after, `Cambio de precio: ${after.label}`, `Precio unitario medio en céntimos: ${show(before.price)} → ${show(after.price)}.`, evidence);
    }
  };
  const unbilled = (a: Aggregate | undefined, hasEvidence: boolean): boolean => !a || (a.net === 0 && hasEvidence);
  const transferred = new Set<string>();
  for (const [sourceId, before] of old) {
    const now = current.get(sourceId);
    if (now) compareValues(before, now, null);
    const disappeared = unbilled(now, before.positive || active.has(sourceId));
    const reduced = now?.quantity !== null && now?.quantity !== undefined && before.quantity !== null && compare(now.quantity, before.quantity) < 0;
    if (!before.positive || (!disappeared && !reduced)) continue;
    const destinations = new Map<string, Aggregate>();
    for (const [id, a] of current) {
      if (a.key !== before.key || a.companyId === before.companyId || !a.positive || a.net === 0) continue;
      const previously = old.get(id);
      const increased = a.quantity !== null && previously?.quantity !== null && previously?.quantity !== undefined && compare(a.quantity, previously.quantity) > 0;
      if (!previously?.positive || increased) destinations.set(id, a);
    }
    for (const [id, a] of active) {
      if (a.key === before.key && a.companyId !== before.companyId && !old.get(id)?.positive && unbilled(current.get(id), true)) destinations.set(id, a);
    }
    for (const [destinationId, destination] of destinations) {
      transferred.add(sourceId);
      const destBilling = current.get(destinationId);
      const noInvoice = unbilled(destBilling, true);
      const evidence = [
        `Clave canónica exacta: ${before.key}`,
        `Origen: ${names.get(before.companyId)} (${before.companyId}), facturado en ${prev}.`,
        `Destino: ${names.get(destination.companyId)} (${destination.companyId}), ${noInvoice ? `contrato efectivo en ${month}, sin facturación positiva del mes` : `facturado en ${month}`}.`,
        `El origen ${disappeared ? 'no presenta facturación del servicio' : 'reduce las unidades explícitas'} en ${month}.`,
        'Coincidir en el servicio no demuestra que sea el mismo tenant; traslado probable pendiente de revisión.',
        ...partialEvidence(before, destination, destBilling),
      ];
      emit('TRANSFER', before.companyId, destination.companyId, destination, `Posible traslado${disappeared ? '' : ' parcial'}: ${destination.label}`, `${names.get(before.companyId)} → ${names.get(destination.companyId)}. ${noInvoice ? 'El destino tiene contrato efectivo pero no factura el servicio en el mes.' : 'Cambio de empresa compatible con un traslado; no confirmado.'}`, evidence);
      if (destBilling) compareValues(before, destBilling, destination.companyId);
    }
  }
  const candidates = new Map<string, Aggregate>([...old, ...active]);
  for (const [id, a] of candidates) {
    const contract = active.get(id);
    const before = old.get(id);
    if (!contract && (!before?.positive || allContracts.has(id))) continue; // Known termination/future period is not a missing bill.
    if (!contract && transferred.has(id)) continue;
    const now = current.get(id);
    if (!unbilled(now, !!contract || !!before?.positive)) continue;
    if (transferred.has(id)) continue; // The destination receives the actionable missing-billing alert instead.
    emit('NOT_BILLED', a.companyId, null, a, `NO FACTURADO: ${a.label}`, `${names.get(a.companyId)} no presenta ingreso facturado del servicio en ${month}${now?.net === 0 ? ' (importe agregado cero)' : ''}.`, [
      `Clave canónica exacta: ${a.key}`,
      ...(contract ? [`Contrato efectivo durante ${month}.`] : []),
      ...(before?.positive ? [`Evidencia positiva de facturación en ${prev}; caída sin traslado identificado.`] : []),
      ...(now?.net === 0 ? ['Las líneas del mes suman cero céntimos; no equivalen a ingreso facturado positivo.'] : ['No hay líneas facturadas del servicio en el mes.']),
      ...partialEvidence(before, contract, now),
    ], true);
  }
  return [...alerts.values()].sort((a, b) => a.id.localeCompare(b.id));
}
