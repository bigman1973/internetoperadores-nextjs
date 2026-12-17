import { TELEFONICA_REAL_LINES } from './documentary-carrier-declarations';
import { validateCarrierLookup, type CarrierLookupEvidence } from './documentary-carrier-lookup';
import { CARRIER_CONTRACT_MAP_ROWS, CARRIER_CONTRACT_MAP_PROVENANCE, type CarrierContractMapRow } from './documentary-carrier-contract-map-data';

export { CARRIER_CONTRACT_MAP_ATTACHMENT, CARRIER_CONTRACT_MAP_ROWS, CARRIER_CONTRACT_MAP_SHA256,
  CARRIER_CONTRACT_MAP_PROVENANCE } from './documentary-carrier-contract-map-data';
export type CarrierMapKind = 'T' | 'M' | 'XFERA' | 'YOIGO';
export interface CarrierMapResolution {
  status: 'MATCHED' | 'PENDING' | 'CANCELLED';
  reason: string;
  candidates: string[];
  contractCode?: string;
  provenance: string;
}
type Row = Record<string, any>;
type Native = { row: Row; names: string[]; conflict: boolean; clientProven: boolean };
const MONTH = '2026-11';
const DOCUMENTARY = CARRIER_CONTRACT_MAP_PROVENANCE;
const kindFor: Record<string, CarrierMapKind> = { Telefónica: 'T', Movistar: 'M', 'Xfera fibra': 'XFERA', Yoigo: 'YOIGO' };
/** Explicit follow-up decisions supplied by Víctor on 16/12/2026, November 2026
 * only. Separate from Lorena's immutable 134-row attachment and from ISP evidence.
 * Codes identify existing contracts, never permission to create/reactivate them.
 * Expected legal names are decision-local, NOT additions to NAME_EQUIVALENTS. */
export const CARRIER_CONTRACT_DECISIONS_PROVENANCE = 'VICTOR_CARRIER_CONTRACT_DECISIONS_20261216';
type CarrierDecision = { kind: 'T' | 'M'; phone: string } & (
  | { status: 'MATCHED'; code: string; names: readonly string[] }
  | { status: 'PENDING'; reason: string }
  | { status: 'CANCELLED'; code: string }
);
const VICTOR_DECISIONS: readonly CarrierDecision[] = [
  // Castillo y Gaspar sites: Les Basses, Lamolla, Coso Real, Binéfar, Montcada,
  // Collserola. 5506 is not the Collserola fibre; it is never a substitute.
  { kind: 'T', phone: '973187178', status: 'MATCHED', code: '4801', names: ['CASTILLO Y GASPAR SL'] },
  { kind: 'T', phone: '973662295', status: 'MATCHED', code: '5227', names: ['CASTILLO Y GASPAR SL'] },
  { kind: 'T', phone: '974352076', status: 'MATCHED', code: '5228', names: ['CASTILLO Y GASPAR SL'] },
  { kind: 'T', phone: '974352689', status: 'MATCHED', code: '5229', names: ['CASTILLO Y GASPAR SL'] },
  { kind: 'T', phone: '934940043', status: 'MATCHED', code: '5230', names: ['CASTILLO Y GASPAR SL'] },
  { kind: 'T', phone: '935909760', status: 'MATCHED', code: '5231', names: ['CASTILLO Y GASPAR SL'] },
  // Tofol bar, Casa Pallars, Rovira; Asocro fibre is 5136, never 1502.
  { kind: 'T', phone: '973694080', status: 'MATCHED', code: '5259', names: ['BAR TOFOL SL'] },
  { kind: 'T', phone: '973670961', status: 'MATCHED', code: '5063', names: ['BAR TOFOL SL'] },
  { kind: 'T', phone: '973301746', status: 'MATCHED', code: '4851', names: ['BAR TOFOL SL'] },
  { kind: 'T', phone: '973642477', status: 'MATCHED', code: '5136', names: ['ASOCRO RESTAURACION SL'] },
  { kind: 'T', phone: '973208760', status: 'MATCHED', code: '5278', names: ['BANDIDO LLEIDA 2025 SL'] },
  { kind: 'T', phone: '973278298', status: 'MATCHED', code: '3863', names: ['HABIT DE NEGOCIOS 2019 SL'] },
  { kind: 'T', phone: '973200428', status: 'MATCHED', code: '5070', names: ['EL BARRI 2020 SL'] },
  { kind: 'T', phone: '973347051', status: 'MATCHED', code: '5073', names: ['GRUP ISIDRE 2022 SL'] },
  { kind: 'M', phone: '690359527', status: 'MATCHED', code: '5855', names: ['FONSECA & SATORRA, LDA.'] },
  { kind: 'M', phone: '639116168', status: 'MATCHED', code: '4944', names: ['EXCLUSIVAS ISMA S.A.U.'] },
  { kind: 'M', phone: '639157330', status: 'MATCHED', code: '5770', names: ['FIBERTANK IBERICA DEPOSITOS DE POLIESTER SL.'] },
  { kind: 'T', phone: '973473715', status: 'PENDING', reason: 'DOCUMENTARY_VICTOR_PENDING_NO_FIBRE_CONTRACT' },
  // Rosalía 973834828 is explicitly unconfirmed: neither 4971 nor 5914.
  { kind: 'T', phone: '973834828', status: 'PENDING', reason: 'DOCUMENTARY_VICTOR_PENDING_ROSALIA_UNCONFIRMED' },
  // 5774 is only a possibility for 618109948, not an authorized assignment.
  { kind: 'M', phone: '618109948', status: 'PENDING', reason: 'DOCUMENTARY_VICTOR_PENDING_MOBILE_UNCONFIRMED' },
  { kind: 'M', phone: '616207939', status: 'PENDING', reason: 'DOCUMENTARY_VICTOR_PENDING_MOBILE_UNCONFIRMED' },
  { kind: 'M', phone: '676836763', status: 'PENDING', reason: 'DOCUMENTARY_VICTOR_PENDING_MOBILE_UNCONFIRMED' },
  { kind: 'M', phone: '690255292', status: 'PENDING', reason: 'DOCUMENTARY_VICTOR_PENDING_MOBILE_UNCONFIRMED' },
  { kind: 'M', phone: '629545834', status: 'PENDING', reason: 'DOCUMENTARY_VICTOR_PENDING_MOBILE_UNCONFIRMED' },
  { kind: 'M', phone: '681124612', status: 'PENDING', reason: 'DOCUMENTARY_VICTOR_PENDING_MOBILE_UNCONFIRMED' },
  // Documentary cancellations are reclaimable from Movistar, never client charges.
  { kind: 'M', phone: '669811576', status: 'CANCELLED', code: '4864' },
  { kind: 'M', phone: '649053436', status: 'CANCELLED', code: '4865' },
  { kind: 'M', phone: '693487894', status: 'CANCELLED', code: '5276' },
];
/** Only case, accents and punctuation are normalized, never words, prices or substrings. */
const normalize = (value: unknown): string => typeof value === 'string'
  ? value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]/g, '') : '';
const identifier = (value: unknown): string => typeof value === 'string' && value.trim() === value && value.length > 0 ? value : '';
const result = (status: CarrierMapResolution['status'], reason: string, candidates: string[] = [],
  provenance: string = DOCUMENTARY, contractCode?: string): CarrierMapResolution => ({
  status, reason, candidates: [...new Set(candidates)].sort(), provenance,
  ...(status === 'MATCHED' && contractCode !== undefined ? { contractCode } : {}),
});

/** These are named documentary equivalents, not a general legal-suffix/fuzzy rule.
 * Site labels remain separate inputs; even their equivalence cannot select a site contract. */
const NAME_EQUIVALENTS: readonly (readonly string[])[] = [
  ['Hotel Mont Romies', 'Hotel Mont Romies (Clientes)', 'HOTEL MONT ROMIES, S.L.'],
  ['Bar Tofol', 'Bar Tofol (Casa C/ Pallars)', 'Bar Tofol (Casa Avda. Rovira Roure)', 'BAR TOFOL SL'],
  ['Grup Isidre 2022', 'GRUP ISIDRE 2022 SL'],
  ['Castillo y Gaspar (Moncada)', 'Castillo y Gaspar (Les Basses)', 'Castillo y Gaspar (Binefar)',
    'Castillo y Gaspar (Lamolla)', 'Castillo y Gaspar (Coso Real)', 'Castillo y Gaspar (Collserola)', 'CASTILLO Y GASPAR SL'],
  ['Blasi 2020 (Bodegón)', 'BLASI 2020 SL'],
  ['Asocro Restauración', 'ASOCRO RESTAURACION SL'],
  ['Habit de Negocios (Rest. La Mina)', 'HABIT DE NEGOCIOS SL'],
  ['Cassis Baqueira', 'CASSIS BAQUEIRA SL'],
  ['Bandido Lleida', 'BANDIDO LLEIDA SL'],
  ['Automáticos Mariano', 'AUTOMÁTICOS MARIANO S.L'],
];
const aliases = (name: string): string[] => {
  const key = normalize(name);
  const group = NAME_EQUIVALENTS.find(values => values.some(value => normalize(value) === key));
  return group ? group.map(normalize) : [key];
};
const equivalent = (a: string, b: string): boolean => aliases(a).includes(normalize(b));
const namesMatch = (native: Native, expected: readonly string[]): boolean => native.names.length > 0
  && native.names.every(name => expected.some(value => equivalent(value, name)));

/** Index both native surfaces. Conflicting mirrors and parent identities fail closed.
 * A top-level-only census can prove a client by its own clientCode + clientName.
 * If clients[] exists, a top-level contract must belong to that native client census. */
function census(report: Row): Map<string, Native> {
  const index = new Map<string, Native>();
  const clients = new Map<string, { names: string[]; conflict: boolean }>();
  const clientRows = report.clients === undefined ? [] : report.clients;
  if (!Array.isArray(clientRows) || report.contracts !== undefined && !Array.isArray(report.contracts)) throw Error('NATIVE_CENSUS_INVALID');
  for (const client of clientRows) {
    if (!client || typeof client !== 'object' || !identifier(client.clientCode)
      || client.contracts !== undefined && !Array.isArray(client.contracts)) throw Error('NATIVE_CLIENT_CENSUS_INVALID');
    const prior = clients.get(client.clientCode);
    clients.set(client.clientCode, { names: [...(prior?.names ?? []), ...(normalize(client.clientName) ? [client.clientName] : [])], conflict: !!prior });
  }
  const signature = (row: Row) => JSON.stringify([row.clientCode, normalize(row.clientName), row.active, row.product,
    row.provider ?? null, row.tariff ?? null, row.endDate ?? null, row.fechaBaja ?? null, row.fechaFin ?? null,
    row.operatorLineIdConflict === true, row.identityConflict === true, row.codigoContratoIsp ?? row.contractCode]);
  const add = (row: Row, seen: Set<string>, parent?: Row) => {
    if (!row || typeof row !== 'object' || typeof row.contractCode !== 'string' || !/^\d+$/.test(row.contractCode)) throw Error('NATIVE_CONTRACT_IDENTITY_INVALID');
    const parentClient = clients.get(row.clientCode);
    const names = [...(normalize(row.clientName) ? [row.clientName] : []), ...(parentClient?.names ?? [])];
    const localConflict = seen.has(row.contractCode) || !identifier(row.clientCode)
      || row.codigoContratoIsp != null && row.codigoContratoIsp !== row.contractCode
      || parent !== undefined && row.clientCode !== parent.clientCode || !!parentClient?.conflict
      || names.some(name => !equivalent(names[0], name));
    seen.add(row.contractCode);
    const old = index.get(row.contractCode);
    index.set(row.contractCode, { row: old?.row ?? row, names: [...(old?.names ?? []), ...names],
      conflict: localConflict || !!old?.conflict || !!old && signature(old.row) !== signature(row),
      clientProven: !!identifier(row.clientCode) && names.length > 0
        && (report.clients === undefined || !!parentClient) && (old?.clientProven ?? true) });
  };
  const nested = new Set<string>();
  for (const client of clientRows) for (const row of client.contracts ?? []) add(row, nested, client);
  const top = new Set<string>();
  for (const row of report.contracts ?? []) add(row, top);
  return index;
}
function nativeCancelled(row: Row): boolean {
  return row.active === false || [row.endDate, row.fechaBaja, row.fechaFin].some(value =>
    typeof value === 'string' && /^\d{4}-\d{2}-\d{2}(?:T.*)?$/.test(value)
    && Number.isFinite(Date.parse(value)) && value.slice(0, 10) < '2026-11-01');
}
function nativeReason(native: Native | undefined, kind: CarrierMapKind): string | undefined {
  if (!native) return 'NATIVE_CONTRACT_ABSENT';
  const row = native.row;
  if (native.conflict || row.identityConflict === true || row.operatorLineIdConflict === true) return 'NATIVE_CENSUS_CONFLICT';
  if (!native.clientProven) return 'NATIVE_CLIENT_UNPROVEN';
  const product = normalize(row.product), provider = normalize(row.provider);
  if (product.startsWith('DRAXTON') || product === 'SERVICIOSIT') return 'PROTECTED_NATIVE_PRODUCT';
  if (kind === 'T' || kind === 'M') {
    // The documentary phone can belong to another existing native product.
    // Matching is not permission to reclassify that product as Telefónica.
    if (!product) return 'NATIVE_PRODUCT_UNPROVEN';
    // Native provider (including IO) is likewise preserved, not inferred from cost.
  } else if (kind === 'XFERA') {
    if (product !== 'CABLEMOVILXFERA' || !['CABLEMOVIL', 'XFERA', 'CABLEMOVILXFERA'].includes(provider)) return 'NATIVE_PRODUCT_OR_PROVIDER_CONFLICT';
  } else if (!['CABLEMOVILXFERA', 'TELEFONICA'].includes(product)) return 'NATIVE_PRODUCT_CONFLICT';
  return undefined;
}
/** Type compatibility is required for name-only matches, not an inferred tariff choice. */
function typeCompatible(row: Row, kind: CarrierMapKind, yoigoTariff?: string): boolean {
  const tariff = normalize(row.tariff);
  if (kind === 'YOIGO') return yoigoTariff ? tariff === normalize(yoigoTariff)
    : ['CONVERGENTEFOYOIGO', 'CONVERGENTEFOMASMOVIL'].includes(tariff);
  if (kind === 'T') return /^(TFIBRA|TFIJO|CACATUA)/.test(tariff);
  if (kind === 'M') return /^(TINFINITO|IO4G|TMOVIL)/.test(tariff) || /^T\d+$/.test(tariff);
  return /^CMFIBRA/.test(tariff);
}
function mappedCancelled(row: CarrierContractMapRow): boolean {
  return normalize(row.estado) === 'BAJADEFINITIVA' || !!row.baja && row.baja < '2026-11-01';
}
function byName(index: Map<string, Native>, kind: CarrierMapKind, names: readonly string[], yoigoTariff?: string,
  mobileGroupIdentity = false): CarrierMapResolution {
  const identity = [...index.entries()].filter(([, native]) => native.names.some(name => names.some(value => equivalent(value, name))));
  const compatible = identity.filter(([, native]) => typeCompatible(native.row, kind, yoigoTariff)
    || mobileGroupIdentity && typeCompatible(native.row, 'M'));
  const active = compatible.filter(([, native]) => native.row.active === true && !nativeCancelled(native.row));
  const candidates = active.map(([code]) => code);
  // An identity conflict cannot be silently discarded in favour of another candidate.
  if (compatible.some(([, native]) => !namesMatch(native, names) || native.conflict || native.row.identityConflict === true || native.row.operatorLineIdConflict === true))
    return result('PENDING', 'NATIVE_CENSUS_CONFLICT', compatible.map(([code]) => code));
  if (new Set(identity.map(([, native]) => native.row.clientCode)).size > 1)
    return result('PENDING', 'DOCUMENTARY_NATIVE_CLIENT_AMBIGUOUS', identity.map(([code]) => code));
  if (active.length > 1) return result('PENDING', 'DOCUMENTARY_CLIENT_CONTRACT_AMBIGUOUS', candidates);
  if (active.length === 1) {
    const [code, native] = active[0], reason = nativeReason(native, kind);
    return reason ? result('PENDING', reason, candidates) : result('MATCHED', 'DOCUMENTARY_CLIENT_UNIQUE_ACTIVE_COMPATIBLE', candidates, DOCUMENTARY, code);
  }
  if (compatible.length > 0 && compatible.every(([, native]) => nativeCancelled(native.row)))
    return result('CANCELLED', 'NATIVE_CANCELLED_NO_CLIENT_CHARGE', compatible.map(([code]) => code));
  return result('PENDING', identity.length ? 'DOCUMENTARY_CLIENT_NO_UNIQUE_ACTIVE_COMPATIBLE_CONTRACT' : 'DOCUMENTARY_CLIENT_ABSENT', compatible.map(([code]) => code));
}

function resolveDecision(index: Map<string, Native>, kind: CarrierMapKind, decision: CarrierDecision): CarrierMapResolution {
  const provenance = CARRIER_CONTRACT_DECISIONS_PROVENANCE;
  if (decision.status === 'PENDING') return result('PENDING', decision.reason, [], provenance);
  const candidates = [decision.code];
  if (decision.status === 'CANCELLED') return result('CANCELLED',
    'DOCUMENTED_CANCELLED_COST_RECLAIM_MOVISTAR_NO_CLIENT_CHARGE', candidates, provenance);
  const native = index.get(decision.code), reason = nativeReason(native, kind);
  if (reason) return result('PENDING', reason, candidates, provenance);
  // Exact decision-local legal names. In particular, old Bandido/Blasi labels do
  // not prove the new native legal entity or become global aliases elsewhere.
  if (!native || !native.names.every(name => decision.names.some(expected => normalize(name) === normalize(expected))))
    return result('PENDING', 'DOCUMENTARY_NATIVE_CLIENT_CONFLICT', candidates, provenance);
  if (nativeCancelled(native.row)) return result('PENDING', 'DOCUMENTARY_ACTIVE_NATIVE_CANCELLED_CONFLICT', candidates, provenance);
  if (native.row.active !== true) return result('PENDING', 'NATIVE_ACTIVE_UNPROVEN', candidates, provenance);
  return result('MATCHED', 'DOCUMENTARY_VICTOR_EXPLICIT_ACTIVE_NATIVE_CONTRACT', candidates, provenance, decision.code);
}

/** Pure, November-only resolution. It never queries ISP, creates/reactivates contracts,
 * changes native classification, or allocates the 83 EUR Yoigo group. operatorLineId
 * is not phone evidence. A complete ISP lookup is authoritative, including negatives. */
export function resolveCarrierContractMap(report: Record<string, any>, kind: CarrierMapKind, phone: string,
  evidence?: CarrierLookupEvidence): CarrierMapResolution {
  if (!report || typeof report !== 'object' || Array.isArray(report) || !['T', 'M', 'XFERA', 'YOIGO'].includes(kind)
    || typeof phone !== 'string' || !/^\d{9}$/.test(phone)) return result('PENDING', 'CARRIER_MAP_INPUT_INVALID');
  if (report.month !== MONTH && report.period !== MONTH
    || report.month !== undefined && report.month !== MONTH || report.period !== undefined && report.period !== MONTH)
    return result('PENDING', 'CARRIER_MAP_MONTH_OUT_OF_SCOPE');
  let isp: ReturnType<typeof validateCarrierLookup> extends Map<string, infer V> ? V : never;
  if (evidence !== undefined) {
    try {
      const validated = validateCarrierLookup(evidence);
      const row = validated.get(phone);
      if (evidence.complete && row?.status !== 'UNAVAILABLE') {
        if (!row) return result('PENDING', 'ISP_LOOKUP_ABSENT', [], evidence.provenance);
        if (row.status !== 'MATCHED') return result('PENDING', `ISP_${row.status}`, row.matches.map(match => match.contractCode), evidence.provenance);
        isp = row;
      }
    } catch {
      return result('PENDING', 'ISP_EVIDENCE_INVALID');
    }
  }
  const decision = VICTOR_DECISIONS.find(row => row.kind === kind && row.phone === phone);
  let index: Map<string, Native>;
  try { index = census(report); } catch (error) {
    return result('PENDING', error instanceof Error ? error.message : 'NATIVE_CENSUS_INVALID',
      isp?.matches.map(match => match.contractCode) ?? [],
      isp ? evidence!.provenance : decision ? CARRIER_CONTRACT_DECISIONS_PROVENANCE : DOCUMENTARY);
  }
  if (isp) {
    const code = isp.matches[0].contractCode, native = index.get(code), provenance = evidence!.provenance;
    const reason = nativeReason(native, kind);
    if (reason) return result('PENDING', reason, [code], provenance);
    if (nativeCancelled(native!.row)) return result('CANCELLED', 'ISP_NATIVE_CANCELLED_NO_CLIENT_CHARGE', [code], provenance);
    if (native!.row.active !== true) return result('PENDING', 'NATIVE_ACTIVE_UNPROVEN', [code], provenance);
    return result('MATCHED', 'ISP_TELEFONO_CONTRATO_EXACT', [code], provenance, code);
  }
  if (decision) return resolveDecision(index, kind, decision);
  const rows = CARRIER_CONTRACT_MAP_ROWS.filter(row => row.telefono === phone && kindFor[row.tipo] === kind);
  const coded = rows.filter(row => row.contrato);
  const active = coded.filter(row => !mappedCancelled(row) && normalize(row.estado) === 'ACTIVO');
  if (active.length > 1) return result('PENDING', 'DOCUMENTARY_MULTIPLE_ACTIVE_MAP_CONTRACTS', active.map(row => row.contrato));
  if (active.length === 1) {
    const map = active[0], native = index.get(map.contrato), candidates = [map.contrato];
    const reason = nativeReason(native, kind);
    if (reason) return result('PENDING', reason, candidates);
    if (!namesMatch(native!, [map.cliente_ISP])) return result('PENDING', 'DOCUMENTARY_NATIVE_CLIENT_CONFLICT', candidates);
    if (nativeCancelled(native!.row)) return result('PENDING', 'DOCUMENTARY_ACTIVE_NATIVE_CANCELLED_CONFLICT', candidates);
    if (native!.row.active !== true) return result('PENDING', 'NATIVE_ACTIVE_UNPROVEN', candidates);
    return result('MATCHED', 'DOCUMENTARY_EXACT_ACTIVE_NATIVE_CONTRACT', candidates, DOCUMENTARY, map.contrato);
  }
  if (coded.length > 0 && coded.every(mappedCancelled)) return result('CANCELLED',
    kind === 'XFERA' ? 'DOCUMENTED_CANCELLED_COST_RECLAIM_XFERA_NO_CLIENT_CHARGE' : 'DOCUMENTED_CANCELLED_NO_CLIENT_CHARGE', coded.map(row => row.contrato));
  if (!rows.some(row => normalize(row.estado) === 'NOENHOJA')) return result('PENDING', 'DOCUMENTARY_MAP_LINE_ABSENT', coded.map(row => row.contrato));
  if (kind === 'YOIGO') {
    if (phone === '973829553') return byName(index, kind, ['LLERAGENT INVERSIONES, S.L.'], 'CONVERGENTE F.O. YOIGO');
    if (phone === '974096460') return byName(index, kind, ['CLAVERIA ALCALA BINEFAR SL'], 'CONVERGENTE F.O. MASMOVIL');
    if (phone === '973093609') return byName(index, kind,
      ['VALL COMPANYS', 'PICBER, S. A.', 'SIC24', 'SIC24 SL', 'SIC24 SECURITY SYSTEMS, S.L.'], undefined, true);
    return result('PENDING', 'DOCUMENTARY_YOIGO_IDENTITY_UNPROVEN');
  }
  if (kind === 'XFERA') return result('PENDING', 'DOCUMENTARY_MAP_LINE_ABSENT');
  const declaration = TELEFONICA_REAL_LINES.find(line => line.kind === kind && line.phone === phone);
  if (!declaration) return result('PENDING', 'DOCUMENTARY_DECLARATION_ABSENT');
  // Explicit confirmation by Víctor, not inferred from the tariff or cost.
  if (kind === 'T' && ['973280500', '973500477'].includes(phone)) {
    const native = index.get('5022'), reason = nativeReason(native, kind);
    if (reason) return result('PENDING', reason, ['5022']);
    if (native!.row.clientCode !== '2509' || !namesMatch(native!, [declaration.declaredClient])) return result('PENDING', 'MONT_ROMIES_NATIVE_CLIENT_2509_REQUIRED', ['5022']);
    if (nativeCancelled(native!.row)) return result('PENDING', 'DOCUMENTARY_ACTIVE_NATIVE_CANCELLED_CONFLICT', ['5022']);
    if (native!.row.active !== true) return result('PENDING', 'MONT_ROMIES_ACTIVE_5022_REQUIRED', ['5022']);
    return result('MATCHED', 'DOCUMENTARY_VICTOR_CONFIRMED_5022_CLIENT_2509', ['5022'], DOCUMENTARY, '5022');
  }
  return byName(index, kind, [declaration.declaredClient]);
}

/** Copy only; the caller cannot mutate the reviewed literal decisions. */
export function carrierContractDecisions() { return structuredClone(VICTOR_DECISIONS); }
