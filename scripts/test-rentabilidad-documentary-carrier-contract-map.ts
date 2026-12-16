import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { resolveCarrierContractMap as resolve, CARRIER_CONTRACT_MAP_ATTACHMENT, CARRIER_CONTRACT_MAP_ROWS,
  CARRIER_CONTRACT_MAP_SHA256, CARRIER_CONTRACT_MAP_PROVENANCE,
  CARRIER_CONTRACT_DECISIONS_PROVENANCE, type CarrierMapKind } from '../lib/rentabilidad/documentary-carrier-contract-map';
import { CARRIER_DECLARATION_HASH, type CarrierLookupEvidence, type CarrierPhoneLookup } from '../lib/rentabilidad/documentary-carrier-lookup';

type Row = Record<string, any>;
const DOC = 'LORENA_CONTRACTS_20261216';
const VICTOR = 'VICTOR_CARRIER_CONTRACT_DECISIONS_20261216';
function contract(code: string, name: string, extra: Row = {}): Row {
  return { contractCode: code, codigoContratoIsp: code, clientCode: `CLIENT_${code}`, clientName: name,
    active: true, product: 'Telefónica', provider: 'Telefónica de España', tariff: 'T-FIBRA 300 SL 2024', ...extra };
}
function report(...contracts: Row[]): Row {
  const grouped = new Map<string, Row>();
  for (const row of contracts) {
    if (!grouped.has(row.clientCode)) grouped.set(row.clientCode, { clientCode: row.clientCode, clientName: row.clientName, contracts: [] });
    grouped.get(row.clientCode)!.contracts.push({ ...row });
  }
  return { month: '2026-11', contracts: contracts.map(row => ({ ...row })), clients: [...grouped.values()],
    products: [{ product: 'Telefónica' }, { product: 'Servicios IT' }, { product: 'Draxton telecomunicaciones' }] };
}
function evidence(phone: string, status: CarrierPhoneLookup['status'], codes: string[] = [], extra: Row = {}): CarrierLookupEvidence {
  return { schema: 'ISP_PHONE_LOOKUP_20261216_V1', month: '2026-11', declarationHash: CARRIER_DECLARATION_HASH,
    readOnly: true, provenance: 'ISP_READONLY', capturedAt: '2026-12-16T12:00:00Z', complete: true,
    lookups: [{ phone, field: 'telefono_contrato', status, locator: 'offline-reviewed:telefono_contrato',
      matches: codes.map(contractCode => ({ contractCode, telefonoContrato: phone })) }], ...extra };
}
function pending(value: ReturnType<typeof resolve>, reason: string): void {
  assert.equal(value.status, 'PENDING'); assert.equal(value.reason, reason); assert.equal(value.contractCode, undefined);
}
function matched(value: ReturnType<typeof resolve>, code: string, provenance = DOC): void {
  assert.equal(value.status, 'MATCHED'); assert.equal(value.contractCode, code); assert.equal(value.provenance, provenance);
}
function freeze(value: any): any {
  if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
}
const sort = (...codes: string[]) => codes.sort();
const mobile = (code: string, name: string, extra: Row = {}) => contract(code, name, { provider: 'Telefónica Móviles', tariff: 'T-INFINITO 2024', ...extra });
const fibre = (code: string, name: string, extra: Row = {}) => contract(code, name,
  { product: 'Cablemóvil/Xfera', provider: 'Cablemóvil', tariff: 'CM- FIBRA 300', ...extra });

test('attachment SHA256 preserves every original byte and documentary provenance', () => {
  assert.equal(CARRIER_CONTRACT_MAP_SHA256, 'ccff9999a67fe35de474e28cf7a1b156d8e63684158c9bc21b9cbb37861d0a20');
  assert.equal(createHash('sha256').update(CARRIER_CONTRACT_MAP_ATTACHMENT, 'utf8').digest('hex'), CARRIER_CONTRACT_MAP_SHA256);
  assert.equal(CARRIER_CONTRACT_MAP_PROVENANCE, DOC);
  assert.match(CARRIER_CONTRACT_MAP_ATTACHMENT, /INSTRUCCIONES:/);
  assert.equal(CARRIER_CONTRACT_MAP_ROWS.length, 134);
  assert.equal(CARRIER_CONTRACT_MAP_ROWS.filter(row => row.tipo === 'Movistar').length, 99);
  assert.equal(CARRIER_CONTRACT_MAP_ROWS.find(row => row.contrato === '5912')!.coste, '8.6667');
  assert.equal(CARRIER_CONTRACT_MAP_ROWS.filter(row => row.telefono === '690359527').length, 2);
});
test('complete exact ISP MATCHED takes precedence over a different documentary code', () => {
  const r = report(contract('9999', 'ISP EXACT CUSTOMER'), contract('5807', 'AJUNTAMENT DE SORT'));
  matched(resolve(r, 'T', '973133288', evidence('973133288', 'MATCHED', ['9999'])), '9999', 'ISP_READONLY');
});
test('complete ISP EXPORT retains its actual provenance', () => {
  matched(resolve(report(contract('9999', 'ISP EXACT CUSTOMER')), 'T', '973133288',
    evidence('973133288', 'MATCHED', ['9999'], { provenance: 'ISP_EXPORT' })), '9999', 'ISP_EXPORT');
});
test('complete ISP NOT_FOUND never falls back to an active map contract', () => {
  const value = resolve(report(contract('5807', 'AJUNTAMENT DE SORT')), 'T', '973133288', evidence('973133288', 'NOT_FOUND'));
  pending(value, 'ISP_NOT_FOUND'); assert.deepEqual(value.candidates, []); assert.equal(value.provenance, 'ISP_READONLY');
});
test('complete ISP AMBIGUOUS never chooses the documentary candidate', () => {
  const value = resolve(report(contract('5807', 'AJUNTAMENT DE SORT')), 'T', '973133288', evidence('973133288', 'AMBIGUOUS', ['5807', '9000']));
  pending(value, 'ISP_AMBIGUOUS'); assert.deepEqual(value.candidates, sort('5807', '9000'));
});
test('complete evidence missing this phone does not invent NOT_FOUND or fallback', () => {
  pending(resolve(report(contract('5807', 'AJUNTAMENT DE SORT')), 'T', '973133288', { ...evidence('973133288', 'NOT_FOUND'), lookups: [] }), 'ISP_LOOKUP_ABSENT');
});
test('valid UNAVAILABLE permits documentary resolution but never labels it ISP', () => {
  matched(resolve(report(contract('5807', 'AJUNTAMENT DE SORT')), 'T', '973133288', evidence('973133288', 'UNAVAILABLE')), '5807');
});
test('incomplete UNAVAILABLE does not claim a simulated ISP match', () => {
  matched(resolve(report(contract('5807', 'AJUNTAMENT DE SORT')), 'T', '973133288', evidence('973133288', 'UNAVAILABLE', [], { complete: false })), '5807');
});
test('invalid evidence fails closed without documentary or simulated ISP matches', () => {
  pending(resolve(report(contract('5807', 'AJUNTAMENT DE SORT')), 'T', '973133288', evidence('973133288', 'MATCHED', ['5807'], { declarationHash: 'INVALID' })), 'ISP_EVIDENCE_INVALID');
});
test('operatorLineId cannot supply ISP phone evidence', () => {
  pending(resolve(report(contract('9999', 'UNRELATED', { operatorLineId: '973133288' })), 'T', '973133288'), 'NATIVE_CONTRACT_ABSENT');
});
test('ISP authoritative match absent from native census remains pending with no documentary fallback', () => {
  pending(resolve(report(contract('5807', 'AJUNTAMENT DE SORT')), 'T', '973133288', evidence('973133288', 'MATCHED', ['9999'])), 'NATIVE_CONTRACT_ABSENT');
});
test('ISP matched native false is CANCELLED, without contractCode or customer charge', () => {
  const value = resolve(report(contract('5807', 'AJUNTAMENT DE SORT', { active: false })), 'T', '973133288', evidence('973133288', 'MATCHED', ['5807']));
  assert.equal(value.status, 'CANCELLED'); assert.equal(value.contractCode, undefined); assert.equal(value.provenance, 'ISP_READONLY');
});
test('complete ISP may supersede documentary cancellation only when native is active', () => {
  matched(resolve(report(fibre('9000', 'ISP CUSTOMER')), 'XFERA', '973094024', evidence('973094024', 'MATCHED', ['9000'])), '9000', 'ISP_READONLY');
});
test('exact map matches active proven native customer with normalized accents and punctuation', () => {
  matched(resolve(report(contract('5914', 'rosalia barios baquero')), 'T', '973500473'), '5914');
});
test('native top-level-only census proves identity by clientCode and clientName', () => {
  matched(resolve({ month: '2026-11', contracts: [contract('5807', 'AJUNTAMENT DE SORT')] }, 'T', '973133288'), '5807');
});
test('nested-only native census is supported without fabricating contracts', () => {
  const r = report(contract('5807', 'AJUNTAMENT DE SORT')); delete r.contracts;
  matched(resolve(r, 'T', '973133288'), '5807');
});
test('explicit Fonseca 5855 supersedes duplicate active 5033 without choosing by price', () => {
  const value = resolve(report(mobile('5033', 'FONSECA & SATORRA, LDA.'), mobile('5855', 'FONSECA & SATORRA, LDA.')), 'M', '690359527');
  matched(value, '5855', VICTOR); assert.deepEqual(value.candidates, ['5855']);
});
test('explicit ISMA 4944 supersedes duplicate 5770 and misleading declaration name', () => {
  const value = resolve(report(mobile('4944', 'EXCLUSIVAS ISMA S.A.U.'), mobile('5770', 'FIBERTANK IBERICA DEPOSITOS DE POLIESTER SL.')), 'M', '639116168');
  matched(value, '4944', VICTOR); assert.deepEqual(value.candidates, ['4944']);
});
test('explicit Fonseca 5855 cannot fall back to the sole native 5033', () => {
  pending(resolve(report(mobile('5033', 'FONSECA & SATORRA, LDA.')), 'M', '690359527'), 'NATIVE_CONTRACT_ABSENT');
});
test('639488854 uses active 5842 and never the documented cancelled 5530', () => {
  matched(resolve(report(mobile('5530', 'PICBER, S. A.'), mobile('5842', 'VALL COMPANYS')), 'M', '639488854'), '5842');
});
test('669273997 uses active 5840 and never the documented cancelled 5317', () => {
  matched(resolve(report(mobile('5317', 'PICBER, S. A.'), mobile('5840', 'VALL COMPANYS')), 'M', '669273997'), '5840');
});
test('5367 cancellation beats an active native flag and cannot charge a customer', () => {
  const value = resolve(report(fibre('5367', 'DRINKPOINT, S.L')), 'XFERA', '973094024');
  assert.equal(value.status, 'CANCELLED'); assert.equal(value.contractCode, undefined);
  assert.deepEqual(value.candidates, ['5367']); assert.match(value.reason, /RECLAIM_XFERA_NO_CLIENT_CHARGE/); assert.equal(value.provenance, DOC);
});
test('5883 cancellation is retained even when native contract is absent', () => {
  const value = resolve(report(), 'XFERA', '973092245'); assert.equal(value.status, 'CANCELLED'); assert.equal(value.contractCode, undefined); assert.deepEqual(value.candidates, ['5883']);
});
test('5489 cancellation is retained without reactivating inactive native contract', () => {
  const value = resolve(report(fibre('5489', 'RAMONA NEGRE TOMAS', { active: false })), 'XFERA', '973098783');
  assert.equal(value.status, 'CANCELLED'); assert.equal(value.contractCode, undefined); assert.deepEqual(value.candidates, ['5489']);
});
test('5756 documentary active Xfera resolves only to its proven native client', () => {
  matched(resolve(report(fibre('5756', 'FONSECA & SATORRA, LDA.')), 'XFERA', '977090118'), '5756');
});
test('5971 declaration alone does not invent a Lorena map match', () => {
  pending(resolve(report(fibre('5971', 'SYNTHETIC CUSTOMER')), 'XFERA', '973094703'), 'DOCUMENTARY_MAP_LINE_ABSENT');
});
test('exact active map absent from native census stays pending', () => {
  pending(resolve(report(), 'T', '973133288'), 'NATIVE_CONTRACT_ABSENT');
});
test('active map with native false is a conflict, not a reactivation', () => {
  pending(resolve(report(contract('5807', 'AJUNTAMENT DE SORT', { active: false })), 'T', '973133288'), 'DOCUMENTARY_ACTIVE_NATIVE_CANCELLED_CONFLICT');
});
test('native pre-November endDate prevails even with active true', () => {
  pending(resolve(report(contract('5807', 'AJUNTAMENT DE SORT', { endDate: '2026-10-31' })), 'T', '973133288'), 'DOCUMENTARY_ACTIVE_NATIVE_CANCELLED_CONFLICT');
});
test('native fechaBaja is checked even when endDate is null', () => {
  pending(resolve(report(contract('5807', 'AJUNTAMENT DE SORT', { endDate: null, fechaBaja: '2026-09-30' })), 'T', '973133288'), 'DOCUMENTARY_ACTIVE_NATIVE_CANCELLED_CONFLICT');
});
test('unknown native active state is not assumed active', () => {
  pending(resolve(report(contract('5807', 'AJUNTAMENT DE SORT', { active: undefined })), 'T', '973133288'), 'NATIVE_ACTIVE_UNPROVEN');
});
test('exact mapped customer mismatch remains pending', () => {
  pending(resolve(report(contract('5807', 'UNRELATED CUSTOMER')), 'T', '973133288'), 'DOCUMENTARY_NATIVE_CLIENT_CONFLICT');
});
test('existing clients census must contain the native contract customer', () => {
  const r = report(contract('5807', 'AJUNTAMENT DE SORT')); r.clients = [];
  pending(resolve(r, 'T', '973133288'), 'NATIVE_CLIENT_UNPROVEN');
});
test('missing native clientName is not proven by clientCode alone', () => {
  pending(resolve(report(contract('5807', '', { clientName: undefined })), 'T', '973133288'), 'NATIVE_CLIENT_UNPROVEN');
});
test('contradictory active state in native mirrors blocks exact documentary match', () => {
  const r = report(contract('5807', 'AJUNTAMENT DE SORT')); r.contracts[0].active = false;
  pending(resolve(r, 'T', '973133288'), 'NATIVE_CENSUS_CONFLICT');
});
test('contradictory clientName in native mirrors cannot be silently repaired', () => {
  const r = report(contract('5807', 'AJUNTAMENT DE SORT')); r.contracts[0].clientName = 'ANOTHER CLIENT';
  pending(resolve(r, 'T', '973133288'), 'NATIVE_CENSUS_CONFLICT');
});
test('parent clientCode mismatch blocks native contract identity', () => {
  const r = report(contract('5807', 'AJUNTAMENT DE SORT')); r.clients[0].contracts[0].clientCode = 'OTHER_CLIENT';
  pending(resolve(r, 'T', '973133288'), 'NATIVE_CENSUS_CONFLICT');
});
test('codigoContratoIsp disagreement is not a second accepted identifier', () => {
  pending(resolve(report(contract('5807', 'AJUNTAMENT DE SORT', { codigoContratoIsp: '1234' })), 'T', '973133288'), 'NATIVE_CENSUS_CONFLICT');
});
test('duplicate native contracts are not treated as independent corroboration', () => {
  const r = report(contract('5807', 'AJUNTAMENT DE SORT')); r.contracts.push({ ...r.contracts[0] });
  pending(resolve(r, 'T', '973133288'), 'NATIVE_CENSUS_CONFLICT');
});
test('Draxton product is protected for ISP and documentary matching', () => {
  const r = report(contract('5807', 'AJUNTAMENT DE SORT', { product: 'Draxton telecomunicaciones' }));
  pending(resolve(r, 'T', '973133288'), 'PROTECTED_NATIVE_PRODUCT');
  pending(resolve(r, 'T', '973133288', evidence('973133288', 'MATCHED', ['5807'])), 'PROTECTED_NATIVE_PRODUCT');
});
test('Servicios IT product is protected and never reclassified', () => {
  pending(resolve(report(contract('5807', 'AJUNTAMENT DE SORT', { product: 'Servicios IT' })), 'T', '973133288'), 'PROTECTED_NATIVE_PRODUCT');
});
test('exact T match preserves an existing Red propia native product without reclassification', () => {
  const r = freeze(report(contract('5807', 'AJUNTAMENT DE SORT', { product: 'Red propia' })));
  const before = JSON.stringify(r);
  matched(resolve(r, 'T', '973133288'), '5807');
  assert.equal(r.contracts[0].product, 'Red propia'); assert.equal(JSON.stringify(r), before);
});
test('native T/M provider is preserved, not required to equal the financial cost provider', () => {
  const r = freeze(report(contract('5807', 'AJUNTAMENT DE SORT', { provider: 'IO' })));
  matched(resolve(r, 'T', '973133288'), '5807'); assert.equal(r.contracts[0].provider, 'IO');
});
test('operatorLineIdConflict blocks identity but operatorLineId never creates evidence', () => {
  pending(resolve(report(contract('5807', 'AJUNTAMENT DE SORT', { operatorLineId: '973133288', operatorLineIdConflict: true })), 'T', '973133288'), 'NATIVE_CENSUS_CONFLICT');
});
test('Rosalia explicit pending supersedes unique normalized name-only candidate', () => {
  pending(resolve(report(contract('9001', 'ROSALIA BARIOS BAQUERO')), 'T', '973834828'), 'DOCUMENTARY_VICTOR_PENDING_ROSALIA_UNCONFIRMED');
});
test('NO EN HOJA explicit conservative legal-name alias resolves Automáticos Mariano', () => {
  matched(resolve(report(contract('9001', 'AUTOMÁTICOS MARIANO S.L')), 'T', '973443349'), '9001');
});
test('NO EN HOJA multiple active tariffs never choose the closest price', () => {
  const value = resolve(report(contract('9001', 'AUTOMÁTICOS MARIANO S.L', { clientCode: 'CLIENT_MARIANO', price: 58.79 }),
    contract('9002', 'AUTOMÁTICOS MARIANO S.L', { clientCode: 'CLIENT_MARIANO', tariff: 'T-FIBRA 1000 CL', price: 1 })), 'T', '973443349');
  pending(value, 'DOCUMENTARY_CLIENT_CONTRACT_AMBIGUOUS'); assert.deepEqual(value.candidates, sort('9001', '9002'));
});
test('NO EN HOJA one active and one cancelled compatible contract resolves only the active', () => {
  matched(resolve(report(contract('9001', 'AUTOMÁTICOS MARIANO S.L', { clientCode: 'MARIANO', active: false }),
    contract('9002', 'AUTOMÁTICOS MARIANO S.L', { clientCode: 'MARIANO' })), 'T', '973443349'), '9002');
});
test('NO EN HOJA only inactive native contracts return cancellation without client charge', () => {
  const value = resolve(report(contract('9001', 'AUTOMÁTICOS MARIANO S.L', { active: false })), 'T', '973443349');
  assert.equal(value.status, 'CANCELLED'); assert.equal(value.contractCode, undefined);
});
test('NO EN HOJA same exact name under multiple native client codes stays pending', () => {
  pending(resolve(report(contract('9001', 'AUTOMÁTICOS MARIANO S.L'), contract('9002', 'AUTOMÁTICOS MARIANO S.L')), 'T', '973443349'), 'DOCUMENTARY_NATIVE_CLIENT_AMBIGUOUS');
});
test('NO EN HOJA does not allow a fuzzy customer prefix or price coincidence', () => {
  pending(resolve(report(contract('9001', 'AUTOMATICOS MARIANO OTRO CLIENTE', { price: 58.79 })), 'T', '973443349'), 'DOCUMENTARY_CLIENT_ABSENT');
});
test('NO EN HOJA T must not select a unique mobile tariff', () => {
  pending(resolve(report(mobile('9001', 'AUTOMÁTICOS MARIANO S.L')), 'T', '973443349'), 'DOCUMENTARY_CLIENT_NO_UNIQUE_ACTIVE_COMPATIBLE_CONTRACT');
});
test('explicit pending M forbids even a unique exact declared-client mobile contract', () => {
  pending(resolve(report(mobile('9001', 'Generación de energía sostenible')), 'M', '618109948'), 'DOCUMENTARY_VICTOR_PENDING_MOBILE_UNCONFIRMED');
});
test('explicit pending M does not select a unique fibre contract either', () => {
  pending(resolve(report(contract('9001', 'Generación de energía sostenible')), 'M', '618109948'), 'DOCUMENTARY_VICTOR_PENDING_MOBILE_UNCONFIRMED');
});
test('NO EN HOJA native mirror customer conflict blocks, not hides, a candidate', () => {
  const r = report(contract('9001', 'AUTOMÁTICOS MARIANO S.L')); r.contracts[0].clientName = 'ANOTHER';
  pending(resolve(r, 'T', '973443349'), 'NATIVE_CENSUS_CONFLICT');
});
test('Castillo explicit Montcada cannot substitute any other same-client site', () => {
  const value = resolve(report(contract('9001', 'CASTILLO Y GASPAR SL', { clientCode: 'CASTILLO', site: 'Moncada' }),
    contract('9002', 'CASTILLO Y GASPAR SL', { clientCode: 'CASTILLO', site: 'Les Basses' })), 'T', '934940043');
  pending(value, 'NATIVE_CONTRACT_ABSENT'); assert.deepEqual(value.candidates, ['5230']);
});
test('two Mont Romies T phones share explicitly confirmed 5022/client2509', () => {
  const r = report(contract('5022', 'HOTEL MONT ROMIES, S.L.', { clientCode: '2509', provider: 'IO', tariff: 'TRENCALOS30' }),
    mobile('5025', 'HOTEL MONT ROMIES, S.L.', { clientCode: '2509' }));
  matched(resolve(r, 'T', '973280500'), '5022'); matched(resolve(r, 'T', '973500477'), '5022'); matched(resolve(r, 'M', '690309730'), '5025');
});
test('Mont Romies confirmation cannot substitute another native client code', () => {
  pending(resolve(report(contract('5022', 'HOTEL MONT ROMIES, S.L.')), 'T', '973280500'), 'MONT_ROMIES_NATIVE_CLIENT_2509_REQUIRED');
});
test('Mont Romies confirmation cannot create missing 5022 from a similar contract', () => {
  pending(resolve(report(contract('9001', 'HOTEL MONT ROMIES, S.L.', { clientCode: '2509' })), 'T', '973280500'), 'NATIVE_CONTRACT_ABSENT');
});
test('Yoigo Lleragent resolves only its unique active native CONVERGENTE F.O. YOIGO', () => {
  matched(resolve(report(fibre('9001', 'LLERAGENT INVERSIONES, S.L.', { tariff: 'CONVERGENTE F.O. YOIGO' }),
    fibre('9002', 'LLERAGENT INVERSIONES, S.L.', { clientCode: 'CLIENT_9001', tariff: 'CM- FIBRA 300' })), 'YOIGO', '973829553'), '9001');
});
test('Yoigo Lleragent cannot substitute a unique MASMOVIL tariff', () => {
  pending(resolve(report(fibre('9001', 'LLERAGENT INVERSIONES, S.L.', { tariff: 'CONVERGENTE F.O. MASMOVIL' })), 'YOIGO', '973829553'), 'DOCUMENTARY_CLIENT_NO_UNIQUE_ACTIVE_COMPATIBLE_CONTRACT');
});
test('Yoigo Lleragent multiple active convergent contracts stay pending', () => {
  pending(resolve(report(fibre('9001', 'LLERAGENT INVERSIONES, S.L.', { clientCode: 'LLERAGENT', tariff: 'CONVERGENTE F.O. YOIGO' }),
    fibre('9002', 'LLERAGENT INVERSIONES, S.L.', { clientCode: 'LLERAGENT', tariff: 'CONVERGENTE F.O. YOIGO' })), 'YOIGO', '973829553'), 'DOCUMENTARY_CLIENT_CONTRACT_AMBIGUOUS');
});
test('Yoigo Claveria resolves exact native customer and unique MASMOVIL convergent', () => {
  matched(resolve(report(fibre('9001', 'CLAVERIA ALCALA BINEFAR SL', { tariff: 'CONVERGENTE F.O. MASMOVIL' })), 'YOIGO', '974096460'), '9001');
});
test('Yoigo Bar Tofol 877651091 validates native client before matching 4588', () => {
  matched(resolve(report(fibre('4588', 'BAR TOFOL SL', { tariff: 'CONVERGENTE F.O. MASMOVIL' })), 'YOIGO', '877651091'), '4588');
  pending(resolve(report(fibre('4588', 'UNRELATED', { tariff: 'CONVERGENTE F.O. MASMOVIL' })), 'YOIGO', '877651091'), 'DOCUMENTARY_NATIVE_CLIENT_CONFLICT');
});
test('Yoigo Vall/Picber group with several candidates stays pending and has no split/structure', () => {
  const value = resolve(report(fibre('9001', 'VALL COMPANYS', { tariff: 'CONVERGENTE F.O. YOIGO' }),
    fibre('9002', 'PICBER, S. A.', { tariff: 'CONVERGENTE F.O. MASMOVIL' })), 'YOIGO', '973093609');
  pending(value, 'DOCUMENTARY_NATIVE_CLIENT_AMBIGUOUS'); assert.deepEqual(value.candidates, sort('9001', '9002'));
  assert.equal('structureLabel' in value, false); assert.equal('allocations' in value, false); assert.equal('amount' in value, false);
});
test('Yoigo Vall/Picber only a safe unique group identity can resolve', () => {
  matched(resolve(report(fibre('9001', 'VALL COMPANYS', { tariff: 'CONVERGENTE F.O. YOIGO' })), 'YOIGO', '973093609'), '9001');
});
test('Yoigo Vall/Picber unknown identity is pending, never structure or guessed split', () => {
  const value = resolve(report(fibre('9001', 'VALL COMPANY OTHER', { tariff: 'CONVERGENTE F.O. YOIGO', price: 83 })), 'YOIGO', '973093609');
  pending(value, 'DOCUMENTARY_CLIENT_ABSENT'); assert.equal('structureLabel' in value, false);
});
test('month and phone are exact, with no normalization or extrapolation of scope', () => {
  pending(resolve({ ...report(), month: '2026-12' }, 'T', '973133288'), 'CARRIER_MAP_MONTH_OUT_OF_SCOPE');
  pending(resolve(report(), 'T', '+34973133288'), 'CARRIER_MAP_INPUT_INVALID');
  pending(resolve(report(), 'M', '973133288'), 'DOCUMENTARY_MAP_LINE_ABSENT');
});
test('all inputs and native classifications remain unchanged, including frozen mirrors and evidence', () => {
  const r = freeze(report(contract('5807', 'AJUNTAMENT DE SORT'), fibre('5367', 'DRINKPOINT, S.L'),
    contract('9001', 'AUTOMÁTICOS MARIANO S.L')));
  const e = freeze(evidence('973133288', 'NOT_FOUND'));
  const before = JSON.stringify(r), evidenceBefore = JSON.stringify(e);
  resolve(r, 'T', '973133288', e); resolve(r, 'XFERA', '973094024'); resolve(r, 'T', '973443349');
  assert.equal(JSON.stringify(r), before); assert.equal(JSON.stringify(e), evidenceBefore);
  assert.equal(Object.isFrozen(CARRIER_CONTRACT_MAP_ROWS), true); assert.equal(Object.isFrozen(CARRIER_CONTRACT_MAP_ROWS[0]), true);
});
test('returned candidates are independent arrays, not mutable views of documentary data', () => {
  const first = resolve(report(), 'M', '690359527'); first.candidates.push('9999');
  assert.deepEqual(resolve(report(), 'M', '690359527').candidates, ['5855']);
});

test('offline-reviewed Yoigo native identities 25/3641 and 95/2800 resolve without ISP provenance', () => {
  const r = report(fibre('3641', 'LLERAGENT INVERSIONES, S.L.', { clientCode: '25', tariff: 'CONVERGENTE F.O. YOIGO' }),
    fibre('2800', 'CLAVERIA ALCALA BINEFAR SL', { clientCode: '95', tariff: 'CONVERGENTE F.O. MASMOVIL' }),
    fibre('4588', 'BAR TOFOL SL', { clientCode: '37', tariff: 'CONVERGENTE F.O. MASMOVIL' }));
  matched(resolve(r, 'YOIGO', '973829553'), '3641'); matched(resolve(r, 'YOIGO', '974096460'), '2800');
  matched(resolve(r, 'YOIGO', '877651091'), '4588');
});
test('SIC24 SECURITY SYSTEMS client108/3901+3923 IO4G are ambiguous group candidates', () => {
  const value = resolve(report(mobile('3901', 'SIC24 SECURITY SYSTEMS, S.L.', { clientCode: '108', tariff: 'IO 4G (T-INFINITO + ROUTER)' }),
    mobile('3923', 'SIC24 SECURITY SYSTEMS, S.L.', { clientCode: '108', tariff: 'IO 4G (T-INFINITO + ROUTER)' })), 'YOIGO', '973093609');
  pending(value, 'DOCUMENTARY_CLIENT_CONTRACT_AMBIGUOUS'); assert.deepEqual(value.candidates, sort('3901', '3923'));
  assert.equal('allocations' in value, false);
});
test('native 5276 Santber false cannot be reactivated by the map', () => {
  const value = resolve(report(mobile('5276', 'SANTBER 2020 SL', { clientCode: '8', active: false, tariff: 'T-15' })), 'M', '693487894');
  assert.equal(value.status, 'CANCELLED'); assert.equal(value.contractCode, undefined); assert.deepEqual(value.candidates, ['5276']);
});
test('documented 4864/4865 cancellations survive their absence from native census', () => {
  const a = resolve(report(), 'M', '669811576'), b = resolve(report(), 'M', '649053436');
  assert.equal(a.status, 'CANCELLED'); assert.deepEqual(a.candidates, ['4864']); assert.equal(a.contractCode, undefined);
  assert.equal(b.status, 'CANCELLED'); assert.deepEqual(b.candidates, ['4865']); assert.equal(b.contractCode, undefined);
});
test('name-only ambiguity between native clients remains pending even if one tariff is incompatible', () => {
  pending(resolve(report(contract('9001', 'AUTOMÁTICOS MARIANO S.L'), mobile('9002', 'AUTOMÁTICOS MARIANO S.L')),
    'T', '973443349'), 'DOCUMENTARY_NATIVE_CLIENT_AMBIGUOUS');
});

// Keep the 75 original regressions above; only explicitly superseded decisions
// changed, with generic name-only coverage retained on Automáticos Mariano.
interface ExplicitCase {
  kind: CarrierMapKind;
  phone: string;
  code: string;
  name: string;
  clientCode: string;
  extra?: Record<string, unknown>;
}
const assignments: readonly ExplicitCase[] = [
  { kind: 'T', phone: '973187178', code: '4801', name: 'CASTILLO Y GASPAR, S.L.', clientCode: '14' },
  { kind: 'T', phone: '973662295', code: '5227', name: 'CASTILLO Y GASPAR, S.L.', clientCode: '14' },
  { kind: 'T', phone: '974352076', code: '5228', name: 'CASTILLO Y GASPAR, S.L.', clientCode: '14' },
  { kind: 'T', phone: '974352689', code: '5229', name: 'CASTILLO Y GASPAR, S.L.', clientCode: '14' },
  { kind: 'T', phone: '934940043', code: '5230', name: 'CASTILLO Y GASPAR, S.L.', clientCode: '14' },
  { kind: 'T', phone: '935909760', code: '5231', name: 'CASTILLO Y GASPAR, S.L.', clientCode: '14' },
  { kind: 'T', phone: '973694080', code: '5259', name: 'BAR TOFOL SL', clientCode: '37' },
  { kind: 'T', phone: '973670961', code: '5063', name: 'BAR TOFOL SL', clientCode: '37' },
  { kind: 'T', phone: '973301746', code: '4851', name: 'BAR TOFOL SL', clientCode: '37' },
  { kind: 'T', phone: '973642477', code: '5136', name: 'ASOCRO RESTAURACIÓN, S.L.', clientCode: '20' },
  { kind: 'T', phone: '973208760', code: '5278', name: 'BANDIDO LLEIDA 2025 SL', clientCode: '39' },
  { kind: 'T', phone: '973278298', code: '3863', name: 'HABIT DE NEGOCIOS 2019, S.L.', clientCode: '119', extra: { tariff: 'CONVERGENTE F.O. MOVISTAR' } },
  { kind: 'T', phone: '973200428', code: '5070', name: 'EL BARRI 2020, S.L.', clientCode: '36' },
  { kind: 'T', phone: '973347051', code: '5073', name: 'GRUP ISIDRE 2022 S.L.', clientCode: '34' },
  { kind: 'M', phone: '690359527', code: '5855', name: 'FONSECA & SATORRA, LDA.', clientCode: '41' },
  { kind: 'M', phone: '639116168', code: '4944', name: 'EXCLUSIVAS ISMA S.A.U.', clientCode: '54' },
  { kind: 'M', phone: '639157330', code: '5770', name: 'FIBERTANK IBERICA DEPOSITOS DE POLIESTER SL.', clientCode: '56' },
];
const unresolved: readonly { kind: CarrierMapKind; phone: string; reason: string; code: string; name: string }[] = [
  { kind: 'T', phone: '973473715', reason: 'DOCUMENTARY_VICTOR_PENDING_NO_FIBRE_CONTRACT', code: '5073', name: 'GRUP ISIDRE 2022 SL' },
  { kind: 'T', phone: '973834828', reason: 'DOCUMENTARY_VICTOR_PENDING_ROSALIA_UNCONFIRMED', code: '5914', name: 'ROSALÍA BARIOS BAQUERO' },
  { kind: 'M', phone: '618109948', reason: 'DOCUMENTARY_VICTOR_PENDING_MOBILE_UNCONFIRMED', code: '5774', name: 'GENERACIÓN DE ENERGÍA SOSTENIBLE, S.L.' },
  { kind: 'M', phone: '616207939', reason: 'DOCUMENTARY_VICTOR_PENDING_MOBILE_UNCONFIRMED', code: '9001', name: 'IRB Lleida (Creba)' },
  { kind: 'M', phone: '676836763', reason: 'DOCUMENTARY_VICTOR_PENDING_MOBILE_UNCONFIRMED', code: '5770', name: 'FIBERTANK IBERICA DEPOSITOS DE POLIESTER SL.' },
  { kind: 'M', phone: '690255292', reason: 'DOCUMENTARY_VICTOR_PENDING_MOBILE_UNCONFIRMED', code: '5855', name: 'FONSECA & SATORRA, LDA.' },
  { kind: 'M', phone: '629545834', reason: 'DOCUMENTARY_VICTOR_PENDING_MOBILE_UNCONFIRMED', code: '9001', name: 'PICBER, S. A.' },
  { kind: 'M', phone: '681124612', reason: 'DOCUMENTARY_VICTOR_PENDING_MOBILE_UNCONFIRMED', code: '5840', name: 'VALL COMPANYS' },
];
const cancellations: readonly ExplicitCase[] = [
  { kind: 'M', phone: '669811576', code: '4864', name: 'SVENDBORG PV VI SLU', clientCode: '10112' },
  { kind: 'M', phone: '649053436', code: '4865', name: 'HEDENSTED PV IV SLU', clientCode: '10113' },
  { kind: 'M', phone: '693487894', code: '5276', name: 'SANTBER 2020 SL', clientCode: '8' },
];
const reclaimMovistar = 'DOCUMENTED_CANCELLED_COST_RECLAIM_MOVISTAR_NO_CLIENT_CHARGE';
function nativeFor(value: ExplicitCase, extra: Record<string, unknown> = {}): Row {
  const factory = value.kind === 'M' ? mobile : contract;
  return factory(value.code, value.name, { clientCode: value.clientCode, ...value.extra, ...extra });
}

test('new provenance is exact and distinct from Lorena and any ISP export', () => {
  assert.equal(CARRIER_CONTRACT_DECISIONS_PROVENANCE, VICTOR);
  assert.notEqual(VICTOR, DOC); assert.doesNotMatch(VICTOR, /^ISP_/);
  assert.equal(assignments.length, 17); assert.equal(unresolved.length, 8); assert.equal(cancellations.length, 3);
});
for (const value of assignments) {
  test(`Victor ${value.kind} ${value.phone} explicitly selects ${value.code}, preserving native surfaces`, () => {
    const r = freeze(report(...assignments.filter(other => other.clientCode === value.clientCode).map(other => nativeFor(other))));
    const before = JSON.stringify(r), resolution = resolve(r, value.kind, value.phone);
    matched(resolution, value.code, VICTOR);
    assert.equal(resolution.reason, 'DOCUMENTARY_VICTOR_EXPLICIT_ACTIVE_NATIVE_CONTRACT');
    assert.deepEqual(resolution.candidates, [value.code]);
    assert.equal(JSON.stringify(r), before);
    assert.equal('product' in resolution, false); assert.equal('provider' in resolution, false);
  });
  test(`Victor ${value.phone} cannot create ${value.code} or substitute another same-client contract`, () => {
    const r = freeze(report(nativeFor(value, { contractCode: '9999', codigoContratoIsp: '9999' })));
    const before = JSON.stringify(r), resolution = resolve(r, value.kind, value.phone);
    pending(resolution, 'NATIVE_CONTRACT_ABSENT'); assert.deepEqual(resolution.candidates, [value.code]);
    assert.equal(resolution.provenance, VICTOR); assert.equal(JSON.stringify(r), before);
  });
  const blocked: readonly { label: string; extra: Record<string, unknown>; reason: string }[] = [
    { label: 'inactive', extra: { active: false }, reason: 'DOCUMENTARY_ACTIVE_NATIVE_CANCELLED_CONFLICT' },
    { label: 'unknown active', extra: { active: undefined }, reason: 'NATIVE_ACTIVE_UNPROVEN' },
    { label: 'pre-November end', extra: { endDate: '2026-10-31' }, reason: 'DOCUMENTARY_ACTIVE_NATIVE_CANCELLED_CONFLICT' },
    { label: 'native fechaBaja', extra: { fechaBaja: '2026-09-30' }, reason: 'DOCUMENTARY_ACTIVE_NATIVE_CANCELLED_CONFLICT' },
    { label: 'wrong client', extra: { clientName: 'UNRELATED CUSTOMER' }, reason: 'DOCUMENTARY_NATIVE_CLIENT_CONFLICT' },
    { label: 'unproven client', extra: { clientName: undefined }, reason: 'NATIVE_CLIENT_UNPROVEN' },
    { label: 'Draxton', extra: { product: 'Draxton telecomunicaciones' }, reason: 'PROTECTED_NATIVE_PRODUCT' },
    { label: 'Servicios IT', extra: { product: 'Servicios IT' }, reason: 'PROTECTED_NATIVE_PRODUCT' },
    { label: 'missing product', extra: { product: undefined }, reason: 'NATIVE_PRODUCT_UNPROVEN' },
    { label: 'identity conflict', extra: { identityConflict: true }, reason: 'NATIVE_CENSUS_CONFLICT' },
    { label: 'line conflict', extra: { operatorLineIdConflict: true }, reason: 'NATIVE_CENSUS_CONFLICT' },
    { label: 'native code mismatch', extra: { codigoContratoIsp: '9999' }, reason: 'NATIVE_CENSUS_CONFLICT' },
  ];
  test(`Victor ${value.phone} retains all native activation, client and protected-product gates`, () => {
    for (const item of blocked) {
      const r = freeze(report(nativeFor(value, item.extra))), before = JSON.stringify(r);
      const resolution = resolve(r, value.kind, value.phone);
      assert.equal(resolution.reason, item.reason, item.label); pending(resolution, item.reason);
      assert.equal(resolution.provenance, VICTOR); assert.equal(JSON.stringify(r), before);
    }
    const absentClient = report(nativeFor(value)); absentClient.clients = [];
    pending(resolve(absentClient, value.kind, value.phone), 'NATIVE_CLIENT_UNPROVEN');
  });
  test(`Victor ${value.phone} rejects contradictory native mirrors and duplicate census identities`, () => {
    for (const extra of [{ active: false }, { clientName: 'ANOTHER CLIENT' }, { provider: 'OTHER' }, { product: 'Red propia' }]) {
      const r = report(nativeFor(value)); Object.assign(r.contracts[0], extra);
      pending(resolve(freeze(r), value.kind, value.phone), 'NATIVE_CENSUS_CONFLICT');
    }
    const duplicate = report(nativeFor(value)); duplicate.contracts.push({ ...duplicate.contracts[0] });
    pending(resolve(duplicate, value.kind, value.phone), 'NATIVE_CENSUS_CONFLICT');
    const parent = report(nativeFor(value)); parent.clients[0].contracts[0].clientCode = 'OTHER';
    pending(resolve(parent, value.kind, value.phone), 'NATIVE_CENSUS_CONFLICT');
  });
}
for (const value of unresolved) {
  test(`explicit pending ${value.kind} ${value.phone} never picks ${value.code}, even uniquely active`, () => {
    for (const active of [true, false, undefined]) {
      const r = freeze(report((value.kind === 'M' ? mobile : contract)(value.code, value.name, { active })));
      const before = JSON.stringify(r), resolution = resolve(r, value.kind, value.phone);
      pending(resolution, value.reason); assert.equal(resolution.provenance, VICTOR);
      assert.deepEqual(resolution.candidates, []); assert.equal(JSON.stringify(r), before);
    }
    pending(resolve(report(), value.kind, value.phone), value.reason);
  });
}
for (const value of cancellations) {
  test(`Movistar ${value.phone}/${value.code} is documentary reclaim only, never a customer charge`, () => {
    for (const rows of [[], [nativeFor(value, { active: false })], [nativeFor(value, { active: true })]]) {
      const r = freeze(report(...rows)), before = JSON.stringify(r), resolution = resolve(r, value.kind, value.phone);
      assert.equal(resolution.status, 'CANCELLED'); assert.equal(resolution.reason, reclaimMovistar);
      assert.deepEqual(resolution.candidates, [value.code]); assert.equal(resolution.contractCode, undefined);
      assert.equal(resolution.provenance, VICTOR); assert.equal(JSON.stringify(r), before);
      assert.equal('amount' in resolution, false); assert.equal('allocations' in resolution, false);
    }
  });
}
// Every documentary branch must remain strictly behind real, complete ISP evidence.
for (const value of [...assignments, ...unresolved, ...cancellations]) {
  test(`ISP complete discordant MATCHED beats Victor ${value.kind} ${value.phone}`, () => {
    const r = freeze(report(contract('9999', 'ISP AUTHORITATIVE CUSTOMER', { product: 'Red propia', provider: 'IO' })));
    const e = freeze(evidence(value.phone, 'MATCHED', ['9999'])), before = JSON.stringify([r, e]);
    const resolution = resolve(r, value.kind, value.phone, e);
    matched(resolution, '9999', 'ISP_READONLY'); assert.equal(resolution.reason, 'ISP_TELEFONO_CONTRATO_EXACT');
    assert.equal(JSON.stringify([r, e]), before); assert.notEqual(resolution.reason, reclaimMovistar);
  });
  test(`ISP negatives and invalid evidence forbid any Victor fallback for ${value.phone}`, () => {
    const r = report(contract(value.code, value.name));
    const notFound = resolve(r, value.kind, value.phone, evidence(value.phone, 'NOT_FOUND'));
    pending(notFound, 'ISP_NOT_FOUND'); assert.equal(notFound.provenance, 'ISP_READONLY');
    const ambiguous = resolve(r, value.kind, value.phone, evidence(value.phone, 'AMBIGUOUS', [value.code, '9999']));
    pending(ambiguous, 'ISP_AMBIGUOUS'); assert.equal(ambiguous.provenance, 'ISP_READONLY');
    assert.deepEqual(ambiguous.candidates, sort(value.code, '9999'));
    pending(resolve(r, value.kind, value.phone, evidence(value.phone, 'NOT_FOUND', [], { lookups: [] })), 'ISP_LOOKUP_ABSENT');
    for (const extra of [{ declarationHash: 'INVALID' }, { complete: false }, { readOnly: false }, { month: '2026-12' }, { provenance: VICTOR }]) {
      pending(resolve(r, value.kind, value.phone, evidence(value.phone, 'MATCHED', [value.code], extra)), 'ISP_EVIDENCE_INVALID');
    }
  });
  test(`Victor ${value.phone} is November-only with no implicit month or mismatched period`, () => {
    const r = report(contract(value.code, value.name));
    for (const extra of [
      { month: '2026-10' }, { month: '2026-12' }, { period: '2026-12' },
      { month: undefined, period: undefined }, { month: '2025-11', period: '2026-11' },
    ]) pending(resolve({ ...r, ...extra }, value.kind, value.phone, evidence(value.phone, 'MATCHED', [value.code])), 'CARRIER_MAP_MONTH_OUT_OF_SCOPE');
  });
}

test('Rosalia 973834828 never assigns either 4971 or 5914 nor cancels by name', () => {
  const r = freeze(report(contract('4971', 'ROSALÍA BARIOS BAQUERO', { clientCode: '32', product: 'Aire Networks', provider: 'Aire Networks', tariff: 'CACATUA EMPRESA' }),
    contract('5914', 'ROSALÍA BARIOS BAQUERO', { clientCode: '32' })));
  pending(resolve(r, 'T', '973834828'), 'DOCUMENTARY_VICTOR_PENDING_ROSALIA_UNCONFIRMED');
  matched(resolve(r, 'T', '973500473'), '5914');
});
test('Collserola cannot substitute non-fibre 5506 and Asocro cannot substitute 1502', () => {
  pending(resolve(report(contract('5506', 'CASTILLO Y GASPAR SL', { product: 'Aire Networks', tariff: 'CACATUA EMPRESA (Aire)' })), 'T', '935909760'), 'NATIVE_CONTRACT_ABSENT');
  pending(resolve(report(fibre('1502', 'ASOCRO RESTAURACIÓN, S.L.', { tariff: 'CACATUA (Cablemóvil)' })), 'T', '973642477'), 'NATIVE_CONTRACT_ABSENT');
});
test('Bandido 2025, Habit 2019 and El Barri legal names are exact decision-local proofs only', () => {
  for (const [phone, code, rejected] of [
    ['973208760', '5278', 'BANDIDO LLEIDA SL'], ['973208760', '5278', 'BANDIDO LLEIDA 2024 SL'],
    ['973200428', '5070', 'BLASI 2020 SL'], ['973200428', '5070', 'EL BARRI 2021 SL'],
    ['973278298', '3863', 'HABIT DE NEGOCIOS SL'],
  ]) pending(resolve(report(contract(code, rejected)), 'T', phone), 'DOCUMENTARY_NATIVE_CLIENT_CONFLICT');
  // Do not let one new legal name corroborate an old label through global aliases.
  for (const [phone, code, nativeName, parentName] of [
    ['973208760', '5278', 'BANDIDO LLEIDA 2025 SL', 'BANDIDO LLEIDA SL'],
    ['973200428', '5070', 'EL BARRI 2020 SL', 'BLASI 2020 SL'],
  ]) {
    const r = report(contract(code, nativeName)); r.clients[0].clientName = parentName;
    pending(resolve(r, 'T', phone), 'NATIVE_CENSUS_CONFLICT');
  }
});
test('4994 Aire Networks cannot be invented from an unrelated declaration or operatorLineId', () => {
  const r = freeze(report(contract('4994', 'ALDIA CONSULTECH S.L.', {
    product: 'Aire Networks', provider: 'Aire Networks', tariff: 'CANARIO 40', operatorLineId: '722825156',
  })));
  const before = JSON.stringify(r);
  pending(resolve(r, 'M', '722825156'), 'NATIVE_CONTRACT_ABSENT');
  matched(resolve(r, 'M', '722825156', evidence('722825156', 'MATCHED', ['4994'])), '4994', 'ISP_READONLY');
  assert.equal(JSON.stringify(r), before);
});
test('explicit assignments retain native product/provider, even IO or Red propia', () => {
  for (const value of assignments) {
    const r = freeze(report(nativeFor(value, { product: 'Red propia', provider: 'IO' }))), before = JSON.stringify(r);
    matched(resolve(r, value.kind, value.phone), value.code, VICTOR);
    assert.equal(JSON.stringify(r), before);
  }
});
test('UNAVAILABLE evidence permits explicit decisions without simulating ISP_EXPORT', () => {
  for (const complete of [true, false]) {
    for (const value of assignments) matched(resolve(report(nativeFor(value)), value.kind, value.phone,
      evidence(value.phone, 'UNAVAILABLE', [], { complete })), value.code, VICTOR);
    for (const value of cancellations) {
      const resolution = resolve(report(), value.kind, value.phone, evidence(value.phone, 'UNAVAILABLE', [], { complete }));
      assert.equal(resolution.status, 'CANCELLED'); assert.equal(resolution.provenance, VICTOR);
      assert.equal(resolution.reason, reclaimMovistar);
    }
  }
});
test('ISP matches cancelled native never acquire a documentary Movistar reclaim reason', () => {
  for (const value of cancellations) {
    const resolution = resolve(report(nativeFor(value, { active: false })), value.kind, value.phone, evidence(value.phone, 'MATCHED', [value.code]));
    assert.equal(resolution.status, 'CANCELLED'); assert.equal(resolution.reason, 'ISP_NATIVE_CANCELLED_NO_CLIENT_CHARGE');
    assert.equal(resolution.contractCode, undefined); assert.equal(resolution.provenance, 'ISP_READONLY');
    assert.notEqual(resolution.reason, reclaimMovistar);
  }
});
test('unrelated documentary/native mobile cancellations are not Movistar reclamables', () => {
  const resolution = resolve(report(mobile('9001', 'AUTOMÁTICOS MARIANO S.L', { active: false })), 'T', '973443349');
  assert.notEqual(resolution.reason, reclaimMovistar);
  const other = resolve(report(mobile('9999', 'OTHER CUSTOMER', { active: false })), 'M', '618109948', evidence('618109948', 'MATCHED', ['9999']));
  assert.equal(other.status, 'CANCELLED'); assert.notEqual(other.reason, reclaimMovistar);
});
test('period-only November is explicit scope and wrong carrier kind never selects Victor code', () => {
  const value = assignments[0], r = report(nativeFor(value));
  delete r.month; r.period = '2026-11'; matched(resolve(r, 'T', value.phone), value.code, VICTOR);
  pending(resolve(r, 'M', value.phone), 'DOCUMENTARY_MAP_LINE_ABSENT');
});
