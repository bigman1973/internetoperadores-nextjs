import assert from 'node:assert/strict';
import { classifyPayrollFile, findCostesFiles, payrollMonthFromFolder } from '../lib/microsoft-graph';
import { liquidationFileMatchesPerson, nameSuffixMatchesPerson, payrollAmountsMatch, requiresDavidSeparatePayslip, syncPayrollMonth } from '../lib/nominas-sync';
import { extractPayrollSeniorityDate, parseCombinedSettlementReceipt, parseCostesIO } from '../lib/nominas-parser';

async function main() {
  const synthetic = { nombre: 'Persona de prueba', nif: '00000000T', mes: 9, anio: 2026, fechaCobro: '',
    devengadoTotal: 1200, netoPercibir: 1000, irpf: 100, ssTrabajador: 100,
    ssEmpresa: 200, baseIrpf: 1200, costeTotalEmpresa: 1400, complementoEspecie: 0 };
  assert.equal(payrollAmountsMatch(synthetic, { ...synthetic }), true);
  assert.equal(payrollAmountsMatch(synthetic, { ...synthetic, netoPercibir: 1001 }), false);
  assert.equal(payrollAmountsMatch(synthetic, { ...synthetic, costeTotalEmpresa: 1401 }), false);
  assert(nameSuffixMatchesPerson('DAVIDPEREZ', 'PEREZ MONTANO DAVID JAVIER'));
  assert(!nameSuffixMatchesPerson('OTRA PERSONA', 'PEREZ MONTANO DAVID JAVIER'));
  assert(liquidationFileMatchesPerson('LIQUIDACION PERSONA PRUEBA (1).pdf', 'PRUEBA, PERSONA'));
  assert(liquidationFileMatchesPerson('LIQUIDACIÓN INTERNET OPERADORES SEPTIEMBRE 2026_PERSONA PRUEBA (1).pdf', 'PRUEBA, PERSONA'));
  assert(liquidationFileMatchesPerson('FINIQUITO_PERSONAPRUEBA(2).pdf', 'PRUEBA, PERSONA'));
  assert(!liquidationFileMatchesPerson('LIQUIDACION OTRA PERSONA (1).pdf', 'PRUEBA, PERSONA'));
  assert(!liquidationFileMatchesPerson('LIQUIDACION (1).pdf', 'PRUEBA, PERSONA'));
  assert.equal(requiresDavidSeparatePayslip(2026, 8), false);
  assert.equal(requiresDavidSeparatePayslip(2026, 9), true);
  assert.equal(requiresDavidSeparatePayslip(2026, 10), true);
  assert.equal(requiresDavidSeparatePayslip(2027, 1), true);
  assert.equal(extractPayrollSeniorityDate('ANTIGUEDAD\nNOMBRE CATEGORIA\n  10 MAR 25   DNI'), '2025-03-10');
  assert.equal(extractPayrollSeniorityDate('ANTIGÜEDAD\n  2 SEP 2025'), '2025-09-02');
  assert.equal(extractPayrollSeniorityDate('ANTIGUEDAD\n  31 FEB 25'), null);
  assert.equal(extractPayrollSeniorityDate('ANTIGUEDAD' + ' '.repeat(150) + '01 SEP 26'), null);
  assert.equal(extractPayrollSeniorityDate('PERIODO: 01 SEP 26 - 30 SEP 26'), null);
  const incompleteOctober = await syncPayrollMonth(2026, 10, [{ id: 'test-david-oct', name: 'NÓMINA INTERNET OPERADORES OCTUBRE 2026_DAVIDPÉREZ.pdf', month: 'OCTUBRE', monthNum: 10, tipo: 'nomina_individual' }], true);
  assert.equal(incompleteOctober.success, false);
  assert.match(incompleteOctober.error || '', /Falta el resumen de costes/);
  const settlementSummary = parseCostesIO([
    'Resumen de NóminaPAGA TOTAL DEL 01/09/2026 AL 30/09/2026',
    '00000000T', 'MENSUAL', '21/09/2026', '-50,00 950,00 1.000,00 1.000,00 200,00 250,00',
    '000004 PERSONA DE PRUEBA',
    '00000000T', 'FINIQUITO', '21/09/2026', '1.560,84 1.560,84',
    '000004 PERSONA DE PRUEBA',
  ].join('\n'));
  assert.equal(settlementSummary.nominas.length, 2);
  assert.equal(settlementSummary.nominas[1].tipo, 'LIQUIDACION');
  assert.equal(settlementSummary.nominas[1].netoPercibir, 1560.84);
  assert.equal(settlementSummary.nominas[0].ssEmpresa, 200);
  assert.equal(settlementSummary.nominas[0].costeTotalEmpresa, 1200);
  assert.equal(settlementSummary.verificado, true);
  const mixedReceipt = [
    'DOCUMENTO DE LIQUIDACIÓN Y FINIQUITO', 'Apellidos y Nombre: PRUEBA, PERSONA N.I.F.: 00000000T',
    '33,33 Indemnización 1.560,84', 'Totales 2.560,84 50,00',
    'Importe Líquido a percibir 2.510,84', 'En LLEIDA, a 21 de SEPTIEMBRE de 2026',
  ].join('\n');
  const parsedReceipt = parseCombinedSettlementReceipt(mixedReceipt);
  assert.equal(parsedReceipt?.mes, 9);
  assert.equal(parsedReceipt?.anio, 2026);
  assert.equal(parsedReceipt?.devengado, 256084);
  assert.equal(parsedReceipt?.liquido, 251084);
  assert.equal(parsedReceipt?.indemnizacion, 156084);
  assert.equal(parseCombinedSettlementReceipt(mixedReceipt.replace('2.510,84', '2.509,84')), null);
  const compensatedErrors = parseCostesIO([
    'Resumen de NóminaPAGA TOTAL DEL 01/09/2026 AL 30/09/2026',
    '00000000T', 'MENSUAL', '30/09/2026', '-51,00 950,00 1.000,00 1.000,00 200,00 251,00', '000001 PERSONA UNO',
    '00000001R', 'MENSUAL', '30/09/2026', '-49,00 950,00 1.000,00 1.000,00 200,00 249,00', '000002 PERSONA DOS',
  ].join('\n'));
  assert.equal(compensatedErrors.nominas.length, 2);
  assert.equal(compensatedErrors.verificado, false);
  assert.equal(payrollMonthFromFolder('SEPTIEMBRE 2026'), 9);
  assert.equal(payrollMonthFromFolder('09 - SEPTIEMBRE'), 9);
  assert.equal(payrollMonthFromFolder('OCTUBRE 2026'), 10);
  assert.equal(classifyPayrollFile('COSTES INTERNET OPERADORES SEPTIEMBRE 2026.pdf'), 'costes_io');
  assert.equal(classifyPayrollFile('NÓMINA INTERNET OPERADORES SEPTIEMBRE 2026_DAVID PEREZ.pdf'), 'nomina_individual');
  assert.equal(classifyPayrollFile('NÓMINA INTERNET OPERADORES OCTUBRE 2026_DAVIDPÉREZ.pdf'), 'nomina_individual');
  assert.equal(classifyPayrollFile('NÓMINA INTERNET OPERADORES SEPTIEMBRE 2026_IVAN PEREZ.pdf'), 'nomina_individual');
  assert.equal(classifyPayrollFile('LIQUIDACIÓN INTERNET OPERADORES SEPTIEMBRE 2026_IVAN PEREZ.pdf'), 'liquidacion');
  assert.equal(classifyPayrollFile('COSTES SOTIC XXI SEPTIEMBRE 2026.pdf'), null);
  assert.equal(classifyPayrollFile('NÓMINA SOTIC XXI SEPTIEMBRE 2026_VICTOR GIRO.pdf'), null);

  // Variantes de gestoría desde octubre: no cambiar nombres ni identidad del PDF.
  for (const prefix of ['NÓMINA', 'NÓMINAS', 'NOMINA', 'NOMINAS']) {
    for (const company of ['INTERNET OPERADORES', 'IO']) {
      for (const separator of ['_', '__', '___']) {
        const name = `${prefix} ${company} NOVIEMBRE 2026${separator}DAVIDPÉREZ.pdf`;
        assert.equal(classifyPayrollFile(name), 'nomina_individual', name);
        const suffix = name.toUpperCase().split('_').pop()!.replace(/\.PDF$/, '').trim();
        assert(nameSuffixMatchesPerson(suffix, 'PEREZ MONTANO DAVID JAVIER'), name);
        assert(!nameSuffixMatchesPerson(suffix, 'OTRA PERSONA'), name);
      }
    }
  }
  assert.equal(classifyPayrollFile('COSTES IO OCTUBRE 2026.pdf'), 'costes_io');
  for (const name of [
    'NÓMINAS SOTIC XXI NOVIEMBRE 2026__PERSONA.pdf',
    'NÓMINAS IO SOTIC NOVIEMBRE 2026__PERSONA.pdf',
    'NÓMINAS OTRA EMPRESA NOVIEMBRE 2026__PERSONA.pdf',
    'NÓMINAS IOT NOVIEMBRE 2026__PERSONA.pdf',
    'NÓMINASX IO NOVIEMBRE 2026__PERSONA.pdf',
    'NÓMINAS IOX NOVIEMBRE 2026__PERSONA.pdf',
    'NÓMINAS INTERNET OPERADORESX NOVIEMBRE 2026__PERSONA.pdf',
    'NÓMINAS IO NOVIEMBRE 2026__PERSONA.xlsx',
    'COSTES IO OCTUBRE 2026.pdf.exe',
  ]) assert.equal(classifyPayrollFile(name), null, name);

  process.env.SHAREPOINT_DRIVE_ID = 'test-drive';
  process.env.MICROSOFT_GRAPH_TENANT_ID = 'test-tenant';
  process.env.MICROSOFT_GRAPH_CLIENT_ID = 'test-client';
  process.env.MICROSOFT_GRAPH_CLIENT_SECRET = 'test-secret';
  const originalFetch = global.fetch;
  let calls = 0;
  const people = ['ALEJANDRO', 'DAVID', 'ESTEVE', 'GONZALO', 'JESUS', 'LORENA', 'PATRICIA'];
  const monthlyReads: string[] = [];
  global.fetch = async (request: RequestInfo | URL) => {
    const url = String(request);
    calls++;
    if (url.includes('/oauth2/v2.0/token')) return new Response(JSON.stringify({ access_token: 'test-token', expires_in: 3600 }), { status: 200 });
    if (url.includes('page2')) return new Response(JSON.stringify({ value: [
      { id: 'ivan-liquidacion', name: 'LIQUIDACIÓN INTERNET OPERADORES SEPTIEMBRE 2026_IVAN PEREZ.pdf', file: { mimeType: 'application/pdf' } },
    ] }), { status: 200 });
    if (url.includes('3.%20N%C3%B3minas/2026:/children')) return new Response(JSON.stringify({ value: [
      { id: 'sep-folder', name: 'SEPTIEMBRE 2026', folder: { childCount: 5 } },
      { id: 'oct-folder', name: 'OCTUBRE 2026', folder: { childCount: 8 } },
      { id: 'nov-folder', name: 'NOVIEMBRE 2026', folder: { childCount: 8 } },
    ] }), { status: 200 });
    for (const [month, label] of [[10, 'OCTUBRE'], [11, 'NOVIEMBRE']] as const) {
      if (!url.includes(`${label}%202026:/children`)) continue;
      monthlyReads.push(label);
      return new Response(JSON.stringify({ value: [
        { id: `bulk-${month}`, name: `COSTES IO ${label} 2026.pdf`, file: { mimeType: 'application/pdf' } },
        ...people.map(person => ({ id: `${person}-${month}`,
          name: `NÓMINAS IO ${label} 2026${month === 11 && person !== 'PATRICIA' ? '__' : '_'}${person}.pdf`,
          file: { mimeType: 'application/pdf' } })),
      ] }), { status: 200 });
    }
    if (url.includes('SEPTIEMBRE%202026:/children')) return new Response(JSON.stringify({ value: [
      { id: 'bulk', name: 'COSTES INTERNET OPERADORES SEPTIEMBRE 2026.pdf', file: { mimeType: 'application/pdf' } },
      { id: 'david', name: 'NÓMINA INTERNET OPERADORES SEPTIEMBRE 2026_DAVID PEREZ.pdf', file: { mimeType: 'application/pdf' } },
      { id: 'ivan', name: 'NÓMINA INTERNET OPERADORES SEPTIEMBRE 2026_IVAN PEREZ.pdf', file: { mimeType: 'application/pdf' } },
      { id: 'sotic', name: 'NÓMINA SOTIC XXI SEPTIEMBRE 2026_VICTOR GIRO.pdf', file: { mimeType: 'application/pdf' } },
    ], '@odata.nextLink': 'https://graph.microsoft.com/v1.0/drives/test-drive/page2' }), { status: 200 });
    throw new Error(`Unexpected Graph path ${url}`);
  };
  try {
    const results = await findCostesFiles(2026, [9]);
    assert.deepEqual(results.map(f => f.tipo), ['costes_io', 'nomina_individual', 'nomina_individual', 'liquidacion']);
    assert.equal(results.length, 4);
    assert.equal(results.every(f => f.monthNum === 9), true);
    assert.equal(calls, 4);
    const october = await findCostesFiles(2026, [10]);
    assert.equal(october.filter(f => f.tipo === 'nomina_individual').length, 7);
    assert.equal(october.filter(f => f.tipo === 'costes_io').length, 1);
    assert(october.every(f => f.monthNum === 10));
    assert(october.some(f => f.id === 'DAVID-10'));
    assert(october.some(f => f.id === 'ALEJANDRO-10'));
    assert.deepEqual(monthlyReads, ['OCTUBRE']);
    assert.equal(calls, 6);
    const november = await findCostesFiles(2026, [11]);
    assert.equal(november.filter(f => f.tipo === 'nomina_individual').length, 7);
    assert.equal(november.filter(f => f.tipo === 'costes_io').length, 1);
    assert(november.every(f => f.monthNum === 11));
    assert(november.some(f => f.id === 'DAVID-11' && f.name.includes('__DAVID')));
    assert(november.some(f => f.id === 'ALEJANDRO-11'));
    assert(november.some(f => f.id === 'PATRICIA-11' && f.name.includes('2026_PATRICIA')));
    assert.deepEqual(monthlyReads, ['OCTUBRE', 'NOVIEMBRE']);
    assert.equal(calls, 8);
    console.log('Nóminas: septiembre conservado; 7 individuales por mes oct/nov, IO, plural y guiones bajos correctos (Graph sintético)');
  } finally { global.fetch = originalFetch; }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
