import assert from 'node:assert/strict'
import test from 'node:test'
import { createRequire } from 'node:module'
import { calculateSavings, calculateCyber, calculatePaidDiagnostic, createSavingsInput, savingSchema, cyberSchema, paidDiagnosticSchema, SECTORS, CYBER_QUESTIONS, MATURITY_DIMENSIONS, PAID_SECTOR_QUESTIONS, diagnosticReport, diagnosisDraft, type SavingsInput, type PaidDiagnosticInput, type DiagnosticResult, type ScenarioId, type SectorId } from '../lib/m17/model'

const scenarioIds: ScenarioId[] = ['pru', 'pro', 'opt']
const NOW = '2026-12-25T08:00:00Z'
const close = (actual: number, expected: number, message = '') => assert.ok(Math.abs(actual - expected) <= 1e-7 * Math.max(1, Math.abs(expected)), `${message}: ${actual} != ${expected}`)
function measured(hours = 100): SavingsInput {
  return { ...createSavingsInput(), processes: [{ taskId: 2, hoursPerMonth: hours, information: ['Excel', 'Correo'], automation: 'mixta' }] }
}
function paid(savings = measured()): PaidDiagnosticInput {
  return { savings, maturity: Array(18).fill(2), blockers: [false, false, false, false], sectorAnswers: PAID_SECTOR_QUESTIONS[savings.sector].map(question => ({ id: question.id, answer: 'Volúmenes orientativos anonimizados; pendiente medir excepciones.' })), billing: 'fixed', goal: 'Reducir tiempo administrativo sin perder calidad', maxPaybackMonths: 24, dataTypes: ['public'], humanReview: true, aiPolicy: true, ownerAssigned: true, reversible: true }
}
function finiteTree(value: unknown) {
  if (typeof value === 'number') assert.ok(Number.isFinite(value))
  else if (Array.isArray(value)) value.forEach(finiteTree)
  else if (value && typeof value === 'object') Object.values(value).forEach(finiteTree)
}

test('España, diez sectores, ochenta tareas originales y casos con reservas', () => {
  assert.equal(SECTORS.length, 10)
  assert.equal(new Set(SECTORS.map(sector => sector.id)).size, 10)
  for (const sector of SECTORS) {
    assert.equal(sector.tasks.length, 8)
    assert.ok(sector.cases.length >= 2)
    assert.ok(sector.tasks.every(task => task.question && task.name && task.unit))
    assert.equal(Object.isFrozen(sector), true)
    assert.equal(savingSchema.parse(createSavingsInput(sector.id)).country, 'ES')
  }
  assert.equal(MATURITY_DIMENSIONS.length, 6)
  assert.equal(MATURITY_DIMENSIONS.flatMap(dimension => dimension.questions).length, 18)
})

test('esquemas estrictos rechazan campos extra en todos los niveles', () => {
  const input = measured()
  for (const invalid of [
    { ...input, score: 100 }, { ...input, advanced: { ...input.advanced, inventedBudget: 2 } },
    { ...input, processes: [{ ...input.processes[0], secret: 'no' }] },
    { ...input, programs: [{ category: 'CRM', name: 'CRM', users: 1, monthlyFee: 1, usage: 'bajo', pricePerUser: 1 }] },
  ]) assert.equal(savingSchema.safeParse(invalid).success, false)
  assert.equal(cyberSchema.safeParse({ answers: Array(15).fill('si'), score: 0 }).success, false)
  assert.equal(paidDiagnosticSchema.safeParse({ ...paid(), status: 'pagado' }).success, false)
  assert.equal(paidDiagnosticSchema.safeParse({ ...paid(), sectorAnswers: [{ id: 's1', answer: 'Anónimo', extra: true }] }).success, false)
})

test('números finitos, límites cerrados y no coerción de strings', () => {
  const input = measured()
  for (const employees of [0, 251, 1.2, NaN, Infinity, -Infinity, '10']) assert.equal(savingSchema.safeParse({ ...input, employees }).success, false)
  for (const intensity of [0.49, 1.51, NaN, Infinity]) assert.equal(savingSchema.safeParse({ ...input, intensity }).success, false)
  for (const budgetYear1 of [-1, 1000001, NaN, Infinity, '5000']) assert.equal(savingSchema.safeParse({ ...input, budgetYear1 }).success, false)
  for (const field of ['hourlyValue', 'consultantRate', 'captureMax', 'paidOvertimeAnnual', 'avoidedHireAnnual']) for (const value of [NaN, Infinity, -Infinity, -1]) assert.equal(savingSchema.safeParse({ ...input, advanced: { ...input.advanced, [field]: value } }).success, false)
  for (const hoursPerMonth of [-1, 10001, NaN, Infinity]) assert.equal(savingSchema.safeParse({ ...input, processes: [{ ...input.processes[0], hoursPerMonth }] }).success, false)
  for (const bounds of [{ employees: 1, intensity: 0.5, budgetYear1: 0 }, { employees: 250, intensity: 1.5, budgetYear1: 1000000 }]) assert.equal(savingSchema.safeParse({ ...createSavingsInput(), ...bounds }).success, true)
  for (const hourlyValue of [10, 150]) assert.equal(savingSchema.safeParse({ ...input, advanced: { ...input.advanced, hourlyValue } }).success, true)
})

test('discriminantes de entrada y colecciones acotadas, únicas y sin controles', () => {
  const input = measured()
  for (const override of [{ country: 'MX' }, { sector: 'S11' }, { suite: 'personal' }, { start: 'today' }, { timeDestinations: [] }, { timeDestinations: ['unknown', 'capacity'] }, { timeDestinations: ['capacity', 'capacity'] }]) assert.equal(savingSchema.safeParse({ ...input, ...override }).success, false)
  for (const process of [{ ...input.processes[0], taskId: 8 }, { ...input.processes[0], information: ['Excel', 'Excel'] }, { ...input.processes[0], automation: 'auto' }]) assert.equal(savingSchema.safeParse({ ...input, processes: [process] }).success, false)
  assert.equal(savingSchema.safeParse({ ...input, processes: [input.processes[0], input.processes[0]] }).success, false)
  const program = { category: 'Otros' as const, name: 'Programa', users: 10000, monthlyFee: 100000, usage: 'bajo' as const }
  assert.equal(savingSchema.safeParse({ ...input, programs: Array(20).fill(program) }).success, true)
  assert.equal(savingSchema.safeParse({ ...input, programs: Array(21).fill(program) }).success, false)
  for (const override of [{ name: '' }, { name: ' '.repeat(10) }, { name: 'x'.repeat(121) }, { name: 'Programa\u0000' }, { users: 0 }, { users: 10001 }, { users: 1.5 }, { monthlyFee: NaN }, { monthlyFee: Infinity }, { monthlyFee: -1 }, { monthlyFee: 100001 }, { usage: 'inexistente' }]) assert.equal(savingSchema.safeParse({ ...input, programs: [{ ...program, ...override }] }).success, false)
})

test('coherencia horas-personas y sustitución de medias sin duplicar tareas', () => {
  const input = { ...measured(40 * 4.33), employees: 1 }
  assert.equal(savingSchema.safeParse(input).success, true)
  const invalid = savingSchema.safeParse({ ...input, processes: [{ ...input.processes[0], hoursPerMonth: 174 }] })
  assert.equal(invalid.success, false)
  if (!invalid.success) assert.match(invalid.error.issues[0].message, /capacidad de la plantilla/)
  const result = calculateSavings(measured(80))
  close(result.tasks.reduce((total, task) => total + task.hoursMonthly, 0), 80)
  assert.equal(result.tasks.filter(task => task.hoursMonthly > 0).length, 1)
  const intense = calculateSavings({ ...measured(80), intensity: 1.5 })
  close(intense.scenarios.pro.timeValueYear1, result.scenarios.pro.timeValueYear1)
})

test('cero volumen: no costes inventados, cash, ROI ni payback', () => {
  const result = calculateSavings(measured(0))
  for (const id of scenarioIds) {
    const scenario = result.scenarios[id]
    for (const key of ['investmentYear1', 'timeValueYear1', 'cashYear1', 'netYear1', 'net36', 'hoursMonthly'] as const) assert.equal(scenario[key], 0)
    assert.equal(scenario.payback, null); assert.equal(scenario.paybackCash, null); assert.equal(scenario.roi12, null)
    assert.ok(scenario.curve.every(month => month.value === 0 && month.cost === 0))
  }
  assert.equal(result.score, 0); assert.equal(result.annualLikely, 0); assert.deepEqual(result.selected, [])
  finiteTree(result)
})

test('alternativa sin IA no se factura ni atribuye como ahorro de IA', () => {
  const input = measured(100)
  input.processes[0].automation = 'sin-ia'
  const result = calculateSavings(input)
  assert.equal(result.tasks.find(task => task.id === 2)!.hoursMonthly, 100)
  assert.equal(result.scenarios.pro.timeValueYear1, 0)
  assert.equal(result.scenarios.pro.investmentYear1, 0)
  assert.ok(result.tasks.every(task => task.withoutAI && task.withAI))
})

test('cuota TOTAL una sola vez, inventario opcional y fuera de neto/curva', () => {
  const input = measured(0)
  const program = { category: 'CRM' as const, name: 'Programa de prueba', users: 1, monthlyFee: 100, usage: 'bajo' as const }
  const a = calculateSavings({ ...input, programs: [program] }), b = calculateSavings({ ...input, programs: [{ ...program, users: 10000 }] })
  assert.equal(a.softwareConservative, 240); assert.equal(a.softwareLikely, 480)
  assert.equal(a.annualLikely, 480); assert.equal(a.timeValueLikely, 0)
  assert.deepEqual(a.candidates, ['Programa de prueba'])
  assert.equal(b.softwareLikely, a.softwareLikely)
  assert.deepEqual(a.scenarios.pro.curve, calculateSavings(input).scenarios.pro.curve)
  for (const usage of ['alto', 'medio'] as const) assert.equal(calculateSavings({ ...input, programs: [{ ...program, usage }] }).softwareLikely, 0)
  assert.equal(calculateSavings({ ...input, programs: [{ ...program, monthlyFee: 0 }] }).softwareLikely, 0)
  assert.match(a.assumptions.join(' '), /verificación humana/)
  assert.match(a.assumptions.join(' '), /exportar información/)
  assert.match(a.assumptions.join(' '), /conservación contable y RGPD/)
})

test('monotonicidad local de horas y valor-hora; prudente ≤ probable ≤ optimista', () => {
  const a = calculateSavings(measured(80)), b = calculateSavings(measured(160))
  for (const id of scenarioIds) assert.ok(b.scenarios[id].timeValueYear1 >= a.scenarios[id].timeValueYear1)
  for (const result of [a, b]) {
    assert.ok(result.scenarios.pru.hoursMonthly <= result.scenarios.pro.hoursMonthly)
    assert.ok(result.scenarios.pro.hoursMonthly <= result.scenarios.opt.hoursMonthly)
    assert.ok(result.scenarios.pru.timeValueYear1 <= result.scenarios.pro.timeValueYear1)
    assert.ok(result.scenarios.pro.timeValueYear1 <= result.scenarios.opt.timeValueYear1)
    for (const scenario of Object.values(result.scenarios)) assert.ok(scenario.hoursMonthly <= scenario.hoursFreedMonthly)
  }
  const input = measured(100)
  const low = calculateSavings({ ...input, advanced: { ...input.advanced, hourlyValue: 10 } })
  const high = calculateSavings({ ...input, advanced: { ...input.advanced, hourlyValue: 150 } })
  assert.ok(high.timeValueLikely > low.timeValueLikely)
  const noCapture = calculateSavings({ ...input, advanced: { ...input.advanced, captureMax: 0 } })
  assert.equal(noCapture.hoursLikely, 0)
})

test('licencias ya pagadas evitan recomprar asistente, no todas las herramientas', () => {
  const input = { ...measured(100), suite: 'none' as const }
  const none = calculateSavings(input), paid = calculateSavings({ ...input, copilotPaid: true }), office = calculateSavings({ ...input, suite: 'M365' })
  assert.ok(paid.scenarios.pro.investmentYear1 < none.scenarios.pro.investmentYear1)
  close(paid.scenarios.pro.investmentYear1, office.scenarios.pro.investmentYear1)
  close(paid.scenarios.pro.timeValueYear1, none.scenarios.pro.timeValueYear1)
  assert.match(paid.assumptions.join(' '), /no convierte todas las herramientas/)
})

test('caja requiere destino Y gasto declarado, tiene techo y nunca duplica valor', () => {
  const input = measured(200)
  assert.equal(calculateSavings({ ...input, timeDestinations: ['overtime'] }).scenarios.pro.cashYear1, 0)
  const withSpend = { ...input, advanced: { ...input.advanced, paidOvertimeAnnual: 12, avoidedHireAnnual: 24 } }
  assert.equal(calculateSavings(withSpend).scenarios.pro.cashYear1, 0)
  const result = calculateSavings({ ...withSpend, timeDestinations: ['overtime', 'hiring'] })
  for (const scenario of Object.values(result.scenarios)) {
    assert.ok(scenario.cashYear1 > 0 && scenario.cashYear1 <= 36)
    assert.ok(scenario.curve.every(month => month.cash <= 3 && month.cash <= month.value))
    close(scenario.netYear1, scenario.timeValueYear1 - scenario.investmentYear1)
  }
  close(result.annualLikely, result.timeValueLikely + result.softwareLikely)
})

test('presupuesto, precios históricos y recuperación inexistente se explicitan', () => {
  const a = calculateSavings(measured(1))
  assert.equal(a.pricesAsOf, '2026-11-25'); assert.equal(a.financialStatus, 'reference-simulation'); assert.equal(a.budgetKnown, false)
  assert.equal(a.scenarios.pro.roi12, null); assert.equal(a.scenarios.pro.payback, null)
  assert.match(a.missingData.join(' '), /presupuesto/)
  assert.match(a.assumptions.join(' '), /4,33/)
  assert.match(a.assumptions.join(' '), /no se sustituye por 46/)
  const constrained = calculateSavings({ ...measured(200), budgetYear1: 1 })
  assert.deepEqual(constrained.selected, []); assert.equal(constrained.belowThreshold, true)
  const budget = calculateSavings({ ...measured(1000), budgetYear1: 1000000 })
  assert.equal(budget.budgetKnown, true); assert.ok(budget.scenarios.pro.roi12 !== null)
  assert.ok(budget.scenarios.pro.investmentYear1 <= 1000000)
})

test('cascada reconcilia neto y curvas tienen 36 meses sin dobles sumas', () => {
  for (const sector of SECTORS) {
    const result = calculateSavings(createSavingsInput(sector.id)); finiteTree(result)
    for (const scenario of Object.values(result.scenarios)) {
      assert.equal(scenario.curve.length, 36)
      close(scenario.cascade.slice(0, -1).reduce((total, step) => total + step.value, 0), scenario.netYear1)
      close(scenario.cascade.at(-1)!.value, scenario.netYear1)
      close(scenario.curve.at(-1)!.cumulative, scenario.net36)
      close(scenario.curve.slice(0, 12).reduce((total, month) => total + month.cost, 0), scenario.investmentYear1)
      for (const month of scenario.curve) close(month.net, month.value - month.cost)
      if (scenario.payback !== null) assert.ok(scenario.curve.slice(scenario.payback - 1).every(month => month.cumulative >= 0))
    }
  }
})

test('ciber: quince preguntas y respuestas exactas, todos los discriminantes', () => {
  assert.equal(CYBER_QUESTIONS.length, 15)
  assert.equal(new Set(CYBER_QUESTIONS.map(question => question.id)).size, 15)
  for (const question of CYBER_QUESTIONS) assert.ok(question.weight >= 2 && question.weight <= 5 && question.recommendation)
  for (const length of [0, 14, 16]) assert.equal(cyberSchema.safeParse({ answers: Array(length).fill('si') }).success, false)
  for (const answer of [null, '', 'yes', 0]) assert.equal(cyberSchema.safeParse({ answers: [answer, ...Array(14).fill('si')] }).success, false)
  const yes = calculateCyber({ answers: Array(15).fill('si') }), no = calculateCyber({ answers: Array(15).fill('no') }), unknown = calculateCyber({ answers: Array(15).fill('no-se') })
  assert.equal(yes.score, 0); assert.equal(yes.risk, 'bajo'); assert.match(yes.summary, /no asegura seguridad/)
  assert.equal(no.score, 100); assert.equal(no.risk, 'critico'); assert.equal(unknown.score, no.score)
  assert.equal(yes.steps.length, 3); assert.ok(yes.steps.every(step => /Mantener/.test(step)))
  assert.match(no.steps[0], /copias/); assert.match(no.steps[1], /restauración/); assert.match(no.steps[2], /MFA/)
})

test('ciber: no-se penaliza y carencias críticas no quedan diluidas', () => {
  for (const critical of [0, 1, 3]) {
    const answers: ('si' | 'no-se')[] = Array(15).fill('si'); answers[critical] = 'no-se'
    const result = calculateCyber({ answers }); assert.ok(result.score >= 50); assert.equal(result.risk, 'alto'); assert.match(result.steps[0], /Verificar/)
  }
  const answers: ('si' | 'no')[] = Array(15).fill('si'); answers[0] = answers[3] = 'no'
  assert.equal(calculateCyber({ answers }).risk, 'critico')
})

test('ciber: mejorar una respuesta nunca aumenta el riesgo', () => {
  for (let seed = 0; seed < 5; seed++) for (let index = 0; index < 15; index++) {
    const baseline: ('si' | 'parcial' | 'no')[] = Array.from({ length: 15 }, (_, offset) => (['si', 'parcial', 'no'] as const)[(offset + seed) % 3])
    const scores = (['no', 'parcial', 'si'] as const).map(answer => { const answers = baseline.slice(); answers[index] = answer; return calculateCyber({ answers }).score })
    assert.ok(scores[0] >= scores[1] && scores[1] >= scores[2])
  }
})

test('diagnóstico: cuestionario acotado, ids sectoriales y madurez sin inventar evaluación', () => {
  assert.equal(paidDiagnosticSchema.safeParse(paid()).success, true)
  for (const maturity of [Array(17).fill(2), Array(19).fill(2), [NaN, ...Array(17).fill(2)], [4.1, ...Array(17).fill(2)], [5, ...Array(17).fill(2)]]) assert.equal(paidDiagnosticSchema.safeParse({ ...paid(), maturity }).success, false)
  assert.equal(paidDiagnosticSchema.safeParse({ ...paid(), blockers: [false] }).success, false)
  assert.equal(paidDiagnosticSchema.safeParse({ ...paid(), sectorAnswers: [{ id: 's99', answer: 'No corresponde' }] }).success, false)
  assert.equal(paidDiagnosticSchema.safeParse({ ...paid(), sectorAnswers: [{ id: 's1', answer: 'Anónimo' }, { id: 's1', answer: 'Duplicado' }] }).success, false)
  const noMaturity = calculatePaidDiagnostic({ ...paid(), maturity: Array(18).fill(null), sectorAnswers: [] })
  assert.equal(noMaturity.maturity.complete, false); assert.equal(noMaturity.score, 50); assert.match(noMaturity.maturity.band, /No evaluada/)
  const all = calculatePaidDiagnostic({ ...paid(), maturity: Array(18).fill(4) })
  assert.equal(all.maturity.complete, true); assert.equal(all.score, 100)
  const incomplete = Array(18).fill(3); incomplete[0] = null
  assert.equal(calculatePaidDiagnostic({ ...paid(), maturity: incomplete }).maturity.complete, true)
  incomplete[1] = null
  assert.equal(calculatePaidDiagnostic({ ...paid(), maturity: incomplete }).maturity.complete, false)
})

test('diagnóstico: tres fases, bloqueos, revisión, parada y sin cobro', () => {
  const input = paid({ ...measured(100), timeDestinations: ['overtime'], advanced: { ...measured().advanced, paidOvertimeAnnual: 10000 } })
  const result = calculatePaidDiagnostic({ ...input, billing: 'hourly', blockers: [true, true, false, true], dataTypes: ['health'], humanReview: false, aiPolicy: false, reversible: false, ownerAssigned: false })
  assert.equal(result.kind, 'diagnostico'); assert.equal(result.status, 'borrador-sin-cobro'); assert.equal(result.steps.length, 3)
  assert.deepEqual(result.phases.map(phase => phase.phase), [1, 2, 3]); assert.ok(result.stopCriteria.length >= 3)
  assert.match(result.risks.join(' '), /sensibles/); assert.match(result.risks.join(' '), /responsable/); assert.match(result.risks.join(' '), /por hora/)
  assert.equal(result.savings.scenarios.pro.cashYear1, 0)
  assert.match(result.assumptions.join(' '), /no activan pago, cobro/)
  finiteTree(result)
})

test('tres autoinformes M11 conservan texto, recomendaciones, oferta y caso IO sin cifras', () => {
  const results: DiagnosticResult[] = [calculateSavings(measured()), calculateCyber({ answers: Array(15).fill('no-se') }), calculatePaidDiagnostic(paid())]
  for (const result of results) {
    const report = diagnosticReport(result, NOW)
    assert.equal(report.audience, 'internal'); assert.equal(report.kind, 'generic'); assert.equal(report.generatedAt, NOW)
    assert.equal(Object.isFrozen(report), true)
    const paragraphs = report.sections.flatMap(section => section.text)
    for (const assumption of result.assumptions) assert.ok(paragraphs.includes(assumption))
    assert.ok(paragraphs.includes(result.summary))
    const recommendations = report.sections.find(section => section.title === 'Tres recomendaciones priorizadas')!
    assert.equal(recommendations.text.length, 3)
    result.steps.forEach((step, index) => assert.equal(recommendations.text[index], `${index + 1}. ${step}`))
    const plain = diagnosisDraft(result)
    for (const section of report.sections) { assert.ok(plain.includes(section.title)); for (const line of section.text) assert.ok(plain.includes(line)) }
    assert.match(plain, /100 € \+ IVA/); assert.match(plain, /60 días/); assert.match(plain, /no activan cobro automático/)
    assert.match(plain, /no por IA generativa/); assert.match(plain, /Un consultor de Internet Operadores revisa tu caso antes de la sesión/)
    assert.doesNotMatch(plain, /\b(?:Víctor|Victor|Claude)\b/i)
    const io = report.sections.find(section => section.title === 'Caso IO · sin cifras')!
    assert.doesNotMatch(io.text.join(''), /\d|%|€/)
    if (result.kind === 'ciberseguridad') assert.match(plain, /MFA/)
    else {
      assert.ok(report.tables.some(table => table.title.includes('Cascada potencial a neto')))
      assert.equal(report.tables.filter(table => table.title.includes('Curva de 36 meses')).length, 3)
      assert.ok(report.tables.filter(table => table.title.includes('Curva de 36 meses')).every(table => table.rows.length === 36))
    }
  }
})

test('no exporta silenciosamente texto salarial filtrado; discriminantes y fechas inválidos fallan', () => {
  const r = calculateSavings({ ...measured(), programs: [{ category: 'Otros', name: 'Nóminas de personas', users: 1, monthlyFee: 1, usage: 'bajo' }] })
  assert.throws(() => diagnosticReport(r, NOW), /No se ha generado un informe parcial/)
  assert.throws(() => diagnosticReport({ kind: 'invalido' } as unknown as DiagnosticResult, NOW), /Tipo de diagnóstico/)
  assert.throws(() => diagnosisDraft({ kind: 'invalido' } as unknown as DiagnosticResult), /Tipo de diagnóstico/)
  assert.throws(() => diagnosticReport(calculateCyber({ answers: Array(15).fill('si') }), '2026-12-25'), /ISO 8601/)
})

test('cálculo y borrador no llaman a servicios externos ni mutan respuestas', () => {
  const originalFetch = globalThis.fetch
  let calls = 0
  globalThis.fetch = (() => { calls++; throw new Error('Llamada externa prohibida') }) as typeof fetch
  try {
    const input = measured(), snapshot = structuredClone(input)
    diagnosisDraft(calculateSavings(input)); diagnosticReport(calculatePaidDiagnostic(paid(input)), NOW); calculateCyber({ answers: Array(15).fill('si') })
    assert.deepEqual(input, snapshot); assert.equal(calls, 0)
  } finally { globalThis.fetch = originalFetch }
})

test('PDF real M11: secciones, tres recomendaciones, escenario y límites íntegros', async () => {
  const { renderToBuffer } = await import('@react-pdf/renderer')
  const { ReportPdfDocument } = await import('../lib/m11/report-pdf')
  const parse: (buffer: Buffer) => Promise<{ text: string }> = createRequire(import.meta.url)('pdf-parse/lib/pdf-parse.js')
  for (const result of [calculateSavings(measured()), calculateCyber({ answers: Array(15).fill('no') }), calculatePaidDiagnostic(paid())]) {
    const report = diagnosticReport(result, NOW)
    const pdf = await renderToBuffer(ReportPdfDocument({ document: report, logoUrl: '' }))
    assert.equal(pdf.subarray(0, 4).toString(), '%PDF')
    const content = (await parse(pdf)).text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ')
    for (const title of ['Aviso y alcance del autoinforme', 'Tres recomendaciones priorizadas', 'Supuestos y metodo', 'Caso IO', 'Revision opcional con David']) assert.ok(content.includes(title), `Falta sección ${title}`)
    assert.match(content, /no por IA generativa/); assert.match(content, /60 dias/); assert.match(content, /no activan cobro automatico/)
    if (result.kind === 'diagnostico') { assert.match(content, /Madurez en seis areas/); assert.match(content, /cuando parar/) }
    else if (result.kind === 'ahorro') { assert.match(content, /Curva de 36 meses/); assert.match(content, /Cascada potencial a neto/) }
    else assert.match(content, /contrasenas unicas|MFA/)
  }
})

// Frozen inputs and oracle from the supplied original JS engine, Spain, N=10,
// intensity=1, M365. These are historical team hours, NOT current UI defaults.
// QA 25/12 changes only the illustrative defaults; the financial oracle stays literal.
const originalWeeklyHoursAtTen: Record<SectorId, number[]> = {
  S2: [50, 20, 15, 12, 30, 20, 10, 4],
  S9: [24, 18, 16, 16, 12, 12, 14, 8],
  S10: [20, 24, 18, 20, 24, 12, 10, 12],
  S3: [32, 8, 10, 12, 14, 8, 10, 6],
  S4: [36, 16, 14, 8, 12, 10, 10, 6],
  S8: [18, 8, 12, 6, 10, 8, 6, 4],
  S1: [18, 8, 30, 10, 4, 8, 4, 3],
  S6: [12, 10, 8, 6, 5, 4, 3, 4],
  S5: [20, 8, 3, 4, 5, 3, 4, 3],
  S7: [8, 8, 10, 6, 6, 6, 5, 5],
}
const originalOracle = {
  "S2": {
    "selected": [
      "A",
      "C"
    ],
    "scenarios": {
      "pru": {
        "investmentYear1": 12608.44451345912,
        "timeValueYear1": 559.9156740604875,
        "net36": -17655.731418624593,
        "hoursMonthly": 5.4558,
        "payback": null
      },
      "pro": {
        "investmentYear1": 11278.851172220411,
        "timeValueYear1": 6442.038687933,
        "net36": 8669.528902105765,
        "hoursMonthly": 43.19175,
        "payback": 21
      },
      "opt": {
        "investmentYear1": 11537.948134730676,
        "timeValueYear1": 21704.2881426224,
        "net36": 66855.38012228355,
        "hoursMonthly": 126.33208000000002,
        "payback": 8
      }
    }
  },
  "S9": {
    "selected": [
      "A",
      "B"
    ],
    "scenarios": {
      "pru": {
        "investmentYear1": 5557.731570116922,
        "timeValueYear1": 564.287176585475,
        "net36": -6357.681880372673,
        "hoursMonthly": 3.4098749999999995,
        "payback": null
      },
      "pro": {
        "investmentYear1": 5019.531570116922,
        "timeValueYear1": 5904.722758491899,
        "net36": 13332.182166361965,
        "hoursMonthly": 27.6687,
        "payback": 11
      },
      "opt": {
        "investmentYear1": 5019.531570116922,
        "timeValueYear1": 16054.366532797598,
        "net36": 46266.37826340347,
        "hoursMonthly": 67.65192000000002,
        "payback": 5
      }
    }
  },
  "S10": {
    "selected": [
      "A",
      "B"
    ],
    "scenarios": {
      "pru": {
        "investmentYear1": 5481.938854803402,
        "timeValueYear1": 381.2504405817625,
        "net36": -7092.480424504165,
        "hoursMonthly": 2.5384625,
        "payback": null
      },
      "pro": {
        "investmentYear1": 4943.738854803402,
        "timeValueYear1": 3885.6845040084,
        "net36": 6004.834615235988,
        "hoursMonthly": 19.744799999999998,
        "payback": 16
      },
      "opt": {
        "investmentYear1": 4943.738854803402,
        "timeValueYear1": 11363.622326683198,
        "net36": 30393.64067792802,
        "hoursMonthly": 52.375679999999996,
        "payback": 6
      }
    }
  },
  "S3": {
    "selected": [
      "B"
    ],
    "scenarios": {
      "pru": {
        "investmentYear1": 2009.6272759957135,
        "timeValueYear1": 140.49029306445,
        "net36": -3005.3014361302853,
        "hoursMonthly": 0.9092999999999999,
        "payback": null
      },
      "pro": {
        "investmentYear1": 1844.0272759957134,
        "timeValueYear1": 1122.0624913932,
        "net36": 652.3564011212629,
        "hoursMonthly": 5.7156,
        "payback": 25
      },
      "opt": {
        "investmentYear1": 1844.0272759957134,
        "timeValueYear1": 3425.2871451904,
        "net36": 8184.103559660215,
        "hoursMonthly": 15.51872,
        "payback": 7
      }
    }
  },
  "S4": {
    "selected": [
      "A"
    ],
    "scenarios": {
      "pru": {
        "investmentYear1": 3524.477289999999,
        "timeValueYear1": 394.2350119903999,
        "net36": -3459.6702997568054,
        "hoursMonthly": 2.4248,
        "payback": null
      },
      "pro": {
        "investmentYear1": 3151.8772899999994,
        "timeValueYear1": 2986.933636764,
        "net36": 6119.121791468,
        "hoursMonthly": 14.288999999999998,
        "payback": 13
      },
      "opt": {
        "investmentYear1": 3151.8772899999994,
        "timeValueYear1": 8673.1702637888,
        "net36": 24655.810686881938,
        "hoursMonthly": 37.34192000000001,
        "payback": 6
      }
    }
  },
  "S8": {
    "selected": [
      "B"
    ],
    "scenarios": {
      "pru": {
        "investmentYear1": 3439.073978235293,
        "timeValueYear1": 119.583028908525,
        "net36": -4590.582913068973,
        "hoursMonthly": 0.8335250000000001,
        "payback": null
      },
      "pro": {
        "investmentYear1": 3066.4739782352935,
        "timeValueYear1": 1386.2068129547995,
        "net36": 335.19341593230365,
        "hoursMonthly": 7.5341999999999985,
        "payback": 33
      },
      "opt": {
        "investmentYear1": 3066.4739782352935,
        "timeValueYear1": 4699.585650088001,
        "net36": 11231.026312063892,
        "hoursMonthly": 23.035600000000002,
        "payback": 8
      }
    }
  },
  "S1": {
    "selected": [
      "B"
    ],
    "scenarios": {
      "pru": {
        "investmentYear1": 3989.8696969999996,
        "timeValueYear1": 17.2950693755,
        "net36": -6269.895131371509,
        "hoursMonthly": 0.18943749999999998,
        "payback": null
      },
      "pro": {
        "investmentYear1": 3493.0696969999995,
        "timeValueYear1": 800.514639666,
        "net36": -1891.5874186700034,
        "hoursMonthly": 5.8454999999999995,
        "payback": null
      },
      "opt": {
        "investmentYear1": 3493.0696969999995,
        "timeValueYear1": 3292.9812090952005,
        "net36": 8689.041880421595,
        "hoursMonthly": 20.610800000000005,
        "payback": 13
      }
    }
  },
  "S6": {
    "selected": [
      "A"
    ],
    "scenarios": {
      "pru": {
        "investmentYear1": 3485.783619687499,
        "timeValueYear1": 82.9111327513,
        "net36": -4799.696666074605,
        "hoursMonthly": 0.54936875,
        "payback": null
      },
      "pro": {
        "investmentYear1": 3113.1836196874992,
        "timeValueYear1": 770.9973513416999,
        "net36": -1967.284251434603,
        "hoursMonthly": 3.96195,
        "payback": null
      },
      "opt": {
        "investmentYear1": 3113.1836196874992,
        "timeValueYear1": 2440.1665928975995,
        "net36": 3502.2918761643423,
        "hoursMonthly": 11.275319999999997,
        "payback": 16
      }
    }
  },
  "S5": {
    "selected": [
      "A"
    ],
    "scenarios": {
      "pru": {
        "investmentYear1": 3611.707263214285,
        "timeValueYear1": 76.99902577937502,
        "net36": -4951.802497619917,
        "hoursMonthly": 0.47359375000000004,
        "payback": null
      },
      "pro": {
        "investmentYear1": 3239.107263214285,
        "timeValueYear1": 776.6885815820998,
        "net36": -2072.34005074659,
        "hoursMonthly": 3.44235,
        "payback": null
      },
      "opt": {
        "investmentYear1": 3239.107263214285,
        "timeValueYear1": 2517.8282085376004,
        "net36": 3640.417725813554,
        "hoursMonthly": 9.82044,
        "payback": 16
      }
    }
  },
  "S7": {
    "selected": [
      "A"
    ],
    "scenarios": {
      "pru": {
        "investmentYear1": 3458.52845707317,
        "timeValueYear1": 169.6027484879875,
        "net36": -4388.521490912088,
        "hoursMonthly": 1.15556875,
        "payback": null
      },
      "pro": {
        "investmentYear1": 3085.9284570731697,
        "timeValueYear1": 1859.4910769409,
        "net36": 2051.114571710129,
        "hoursMonthly": 9.80745,
        "payback": 21
      },
      "opt": {
        "investmentYear1": 3085.9284570731697,
        "timeValueYear1": 6039.483076844,
        "net36": 15767.223084196443,
        "hoursMonthly": 28.73388,
        "payback": 7
      }
    }
  }
} as const

test("equivalencia financiera con motor original: diez sectores y tres escenarios, mismas horas históricas", () => {
  for (const [id, expected] of Object.entries(originalOracle)) {
    const initial = createSavingsInput(id as SectorId)
    const actual = calculateSavings({ ...initial, processes: originalWeeklyHoursAtTen[id as SectorId].map((hours, taskId) => ({ taskId, hoursPerMonth: hours * 4.33, information: [], automation: 'mixta' })) })
    assert.deepEqual(actual.selected, [...expected.selected])
    for (const scenarioId of scenarioIds) {
      for (const [key, value] of Object.entries(expected.scenarios[scenarioId])) {
        const found = actual.scenarios[scenarioId][key as keyof typeof actual.scenarios.pro]
        if (value === null) assert.equal(found, null)
        else close(found as number, value, `${id}/${scenarioId}/${key}`)
      }
    }
  }
})

test('M11 conserva íntegros todos los procesos, alternativas, supuestos y casos de diez sectores', () => {
  for (const sector of SECTORS) {
    const result = calculateSavings(createSavingsInput(sector.id))
    const report = diagnosticReport(result, NOW), paragraphs = report.sections.flatMap(section => section.text)
    const tableRows = report.tables.flatMap(table => table.rows)
    assert.ok(paragraphs.includes(result.sector.risk), `${sector.id}: riesgo propio omitido`)
    for (const assumption of result.assumptions) assert.ok(paragraphs.includes(assumption), `${sector.id}: supuesto omitido`)
    for (const sourceCase of result.sector.cases) assert.ok(paragraphs.includes(sourceCase), `${sector.id}: caso omitido`)
    for (const task of result.tasks) {
      const taskSection = report.sections.find(section => section.title === `Proceso ${task.id + 1} · ${task.name}`)
      assert.ok(taskSection, `${sector.id}: falta proceso ${task.name}`)
      assert.ok(taskSection.text.includes(`Sin IA: ${task.withoutAI}`))
      assert.ok(taskSection.text.includes(`Con IA: ${task.withAI}`))
      assert.equal(tableRows.filter(row => row.name === task.name).length, 3, `${sector.id}: tarea ausente de un escenario`)
    }
    const paidResult = calculatePaidDiagnostic({ ...paid(createSavingsInput(sector.id)), blockers: [true, true, true, true], ownerAssigned: false, humanReview: false, aiPolicy: false, reversible: false, dataTypes: ['other-sensitive'] })
    const paidReport = diagnosticReport(paidResult, NOW), paidParagraphs = paidReport.sections.flatMap(section => section.text)
    for (const risk of paidResult.risks) assert.ok(paidParagraphs.includes(risk), `${sector.id}: riesgo de diagnóstico omitido`)
    for (const phase of paidResult.phases) for (const action of phase.actions) assert.ok(paidParagraphs.includes(action), `${sector.id}: acción de fase omitida`)
    for (const criterion of paidResult.stopCriteria) assert.ok(paidParagraphs.includes(criterion))
  }
})

test('M11 interno no oculta recomendaciones benignas sobre contraseñas', () => {
  const answers: ('si' | 'no')[] = Array(15).fill('si'); answers[2] = 'no'
  const result = calculateCyber({ answers })
  assert.match(result.steps[0], /contraseñas únicas/)
  const report = diagnosticReport(result, NOW), text = report.sections.flatMap(section => section.text)
  for (const [index, step] of result.steps.entries()) assert.ok(text.includes(`${index + 1}. ${step}`))
  assert.equal(report.audience, 'internal')
  assert.equal(report.confidential, true)
})

test('ejemplo XLSX: once personas y madurez 54,1667 reproducen cifras almacenadas', () => {
  const weekly = [57.5, 19, 16, 10, 33, 12, 6, 5]
  const savings: SavingsInput = { ...createSavingsInput('S2'), employees: 11, timeDestinations: ['overtime'], processes: weekly.map((hours, taskId) => ({ taskId, hoursPerMonth: hours * 4.33, information: ['Excel'], automation: 'mixta' })), advanced: { ...createSavingsInput().advanced, paidOvertimeAnnual: 1000000 } }
  const result = calculatePaidDiagnostic({ ...paid(savings), maturity: [3, 2, 2, 2, 2, 2, 2, 1, 2, 3, 3, 3, 2, 1, 1, 3, 2, 3] })
  close(result.maturity.score, 54.166666666666664)
  const expected = {
    pru: { investmentYear1: 12933.176664331, timeValueYear1: 641.401874700284, net36: -17572.8104407677, hoursMonthly: 6.2656453125 },
    pro: { investmentYear1: 11590.0897588307, timeValueYear1: 7310.977729125, net36: 12151.1581589991, hoursMonthly: 49.0643125 },
    opt: { investmentYear1: 11873.6152992849, timeValueYear1: 24565.9953718879, net36: 77975.4384409266, hoursMonthly: 143.073303333333 },
  }
  for (const id of scenarioIds) for (const [key, value] of Object.entries(expected[id])) close(result.savings.scenarios[id][key as keyof typeof expected.pro], value, `XLSX/${id}/${key}`)
  assert.equal(result.savings.scenarios.pro.payback, 19)
  assert.equal(result.savings.scenarios.pru.payback, null)
  assert.equal(result.savings.scenarios.opt.payback, 8)
})

test('score superior entero compatible BD; madurez conserva precisión de cálculo', () => {
  const result = calculatePaidDiagnostic({ ...paid(), maturity: [3, 2, 2, 2, 2, 2, 2, 1, 2, 3, 3, 3, 2, 1, 1, 3, 2, 3] })
  assert.equal(result.score, 54)
  close(result.maturity.score, 54.166666666666664)
  for (const result of [calculateSavings(measured()), calculateCyber({ answers: Array(15).fill('parcial') }), calculatePaidDiagnostic(paid())]) assert.equal(Number.isInteger(result.score), true)
})

test('oferta final conserva sesión David30min y revisión de un consultor, sin fingir ejecución', () => {
  for (const result of [calculateSavings(measured()), calculateCyber({ answers: Array(15).fill('si') }), calculatePaidDiagnostic(paid())]) {
    const report = diagnosticReport(result, NOW), draft = diagnosisDraft(result)
    const notice = report.sections.find(section => section.title === 'Aviso y alcance del autoinforme')!.text
    const offer = report.sections.find(section => section.title === 'Revisión opcional con David · sin cobro automático')!.text.join(' ')
    assert.deepEqual(notice, ['Estimación, no garantía.', 'No metas datos personales ni contraseñas.'])
    assert.match(draft, /No se han leído fuentes internas ni información de terceros/)
    assert.match(draft, /no acredita una revisión ya realizada/)
    assert.match(offer, /sesión de 30 minutos con David/)
    assert.match(offer, /Un consultor de Internet Operadores revisa tu caso antes de la sesión/)
    assert.doesNotMatch(draft, /\b(?:Víctor|Victor|Claude)\b/i)
    for (const line of notice) assert.ok(draft.includes(line))
    assert.ok(draft.includes(offer))
  }
})

test('proceso sin IA sigue siendo oportunidad visible y cuantificación pendiente en PDF', () => {
  const input = measured(160)
  input.processes[0].automation = 'sin-ia'
  input.processes[0].information = ['Papel', 'Varios programas']
  const result = calculateSavings(input), task = result.tasks.find(task => task.id === 2)!
  assert.equal(task.hoursMonthly, 160); assert.equal(task.priority, 'alta')
  assert.deepEqual(task.information, ['Papel', 'Varios programas'])
  assert.ok(task.withoutAI.length > 0)
  assert.doesNotMatch(task.withoutAI, /Ahorro convencional pendiente|no implica ausencia/)
  assert.equal(result.assumptions.filter(text => text.includes('Ahorro convencional pendiente de medición')).length, 1)
  assert.match(result.assumptions.join(' '), /no implica ausencia de ahorro sin IA/)
  const report = diagnosticReport(result, NOW)
  const processSection = report.sections.find(section => section.title === `Proceso ${task.id + 1} · ${task.name}`)!
  assert.ok(processSection.text.includes(`Sin IA: ${task.withoutAI}`))
  assert.match(processSection.text.join(' '), /160 h\/mes/)
  assert.match(processSection.text.join(' '), /Papel, Varios programas/)
  assert.match(processSection.text.join(' '), /Horas que podríais ahorrar sin IA: pendiente de medir/)
  for (const table of report.tables.filter(table => table.title.startsWith('Detalle de tareas'))) {
    const row = table.rows.find(row => row.name === task.name)!
    assert.equal(row.hoursUsefulMonthly, 'Pendiente de medir')
    assert.equal(row.timeValueMonthly, 'Pendiente de medir')
  }
  const paidInput = paid(input), professional = calculatePaidDiagnostic(paidInput)
  assert.ok(professional.phases[0].actions.some(action => action.includes(paidInput.goal)))
})
