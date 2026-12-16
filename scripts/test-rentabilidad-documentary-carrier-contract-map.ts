import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { resolveCarrierContractMap as resolve, CARRIER_CONTRACT_MAP_ATTACHMENT, CARRIER_CONTRACT_MAP_ROWS,
  CARRIER_CONTRACT_MAP_SHA256, CARRIER_CONTRACT_MAP_PROVENANCE } from '../lib/rentabilidad/documentary-carrier-contract-map';
import { CARRIER_DECLARATION_HASH, type CarrierLookupEvidence, type CarrierPhoneLookup } from '../lib/rentabilidad/documentary-carrier-lookup';

type Row = Record<string, any>;
const DOC = 'LORENA_CONTRACTS_20261216';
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
test('two active map contracts 5033/5855 never choose by date or price', () => {
  const value = resolve(report(mobile('5033', 'FONSECA & SATORRA, LDA.'), mobile('5855', 'FONSECA & SATORRA, LDA.')), 'M', '690359527');
  pending(value, 'DOCUMENTARY_MULTIPLE_ACTIVE_MAP_CONTRACTS'); assert.deepEqual(value.candidates, sort('5033', '5855'));
});
test('two active map contracts 4944/5770 remain pending despite the declaration name', () => {
  const value = resolve(report(mobile('4944', 'EXCLUSIVAS ISMA S.A.U.'), mobile('5770', 'FIBERTANK IBERICA DEPOSITOS DE POLIESTER SL.')), 'M', '639116168');
  pending(value, 'DOCUMENTARY_MULTIPLE_ACTIVE_MAP_CONTRACTS'); assert.deepEqual(value.candidates, sort('4944', '5770'));
});
test('multiple active map rows stay pending even if only one is present in native census', () => {
  pending(resolve(report(mobile('5033', 'FONSECA & SATORRA, LDA.')), 'M', '690359527'), 'DOCUMENTARY_MULTIPLE_ACTIVE_MAP_CONTRACTS');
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
test('NO EN HOJA exact normalized customer and unique compatible active T contract resolves', () => {
  matched(resolve(report(contract('9001', 'ROSALIA BARIOS BAQUERO')), 'T', '973834828'), '9001');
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
  matched(resolve(report(contract('9001', 'ROSALÍA BARIOS BAQUERO', { clientCode: 'ROSALIA', active: false }),
    contract('9002', 'ROSALÍA BARIOS BAQUERO', { clientCode: 'ROSALIA' })), 'T', '973834828'), '9002');
});
test('NO EN HOJA only inactive native contracts return cancellation without client charge', () => {
  const value = resolve(report(contract('9001', 'ROSALÍA BARIOS BAQUERO', { active: false })), 'T', '973834828');
  assert.equal(value.status, 'CANCELLED'); assert.equal(value.contractCode, undefined);
});
test('NO EN HOJA same exact name under multiple native client codes stays pending', () => {
  pending(resolve(report(contract('9001', 'ROSALÍA BARIOS BAQUERO'), contract('9002', 'ROSALÍA BARIOS BAQUERO')), 'T', '973834828'), 'DOCUMENTARY_NATIVE_CLIENT_AMBIGUOUS');
});
test('NO EN HOJA does not allow a fuzzy customer prefix or price coincidence', () => {
  pending(resolve(report(contract('9001', 'AUTOMATICOS MARIANO OTRO CLIENTE', { price: 58.79 })), 'T', '973443349'), 'DOCUMENTARY_CLIENT_ABSENT');
});
test('NO EN HOJA T must not select a unique mobile tariff', () => {
  pending(resolve(report(mobile('9001', 'ROSALÍA BARIOS BAQUERO')), 'T', '973834828'), 'DOCUMENTARY_CLIENT_NO_UNIQUE_ACTIVE_COMPATIBLE_CONTRACT');
});
test('NO EN HOJA M supports exact declared client with a unique mobile contract', () => {
  matched(resolve(report(mobile('9001', 'Generación de energía sostenible')), 'M', '618109948'), '9001');
});
test('NO EN HOJA M does not select a unique fibre contract', () => {
  pending(resolve(report(contract('9001', 'Generación de energía sostenible')), 'M', '618109948'), 'DOCUMENTARY_CLIENT_NO_UNIQUE_ACTIVE_COMPATIBLE_CONTRACT');
});
test('NO EN HOJA native mirror customer conflict blocks, not hides, a candidate', () => {
  const r = report(contract('9001', 'ROSALÍA BARIOS BAQUERO')); r.contracts[0].clientName = 'ANOTHER';
  pending(resolve(r, 'T', '973834828'), 'NATIVE_CENSUS_CONFLICT');
});
test('Castillo y Gaspar sites with multiple compatible contracts remain pending', () => {
  const value = resolve(report(contract('9001', 'CASTILLO Y GASPAR SL', { clientCode: 'CASTILLO', site: 'Moncada' }),
    contract('9002', 'CASTILLO Y GASPAR SL', { clientCode: 'CASTILLO', site: 'Les Basses' })), 'T', '934940043');
  pending(value, 'DOCUMENTARY_CLIENT_CONTRACT_AMBIGUOUS');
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
  assert.deepEqual(resolve(report(), 'M', '690359527').candidates, sort('5033', '5855'));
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
  pending(resolve(report(contract('9001', 'ROSALÍA BARIOS BAQUERO'), mobile('9002', 'ROSALÍA BARIOS BAQUERO')),
    'T', '973834828'), 'DOCUMENTARY_NATIVE_CLIENT_AMBIGUOUS');
});
