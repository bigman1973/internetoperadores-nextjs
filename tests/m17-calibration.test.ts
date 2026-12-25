import assert from 'node:assert/strict'
import test from 'node:test'
import {
  CALIBRATION_SOURCES, calculateSavings, createSavingsInput, diagnosticReport, savingsQuickSummary, SECTORS, typicalTaskHours,
  type SavingsInput, type SavingsResult, type ScenarioId, type SectorId,
} from '../lib/m17/model'

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0)
// Same tolerance as the original-engine and XLSX fixtures. Do not widen it to fit a recalibration.
const close = (actual: number, expected: number, message = '') => assert.ok(Math.abs(actual - expected) <= 1e-7 * Math.max(1, Math.abs(expected)), `${message}: ${actual} != ${expected}`)
const SCENARIOS: ScenarioId[] = ['pru', 'pro', 'opt']
const DURATION: Record<ScenarioId, number> = { pru: 10, pro: 6, opt: 4 }
const PHASE_START: Record<number, number> = { 1: 1, 2: 4, 3: 7 }
const RANGE_SCENARIOS = [['conservative', 'pru'], ['likely', 'pro']] as const

// Requested illustrative fixtures, not measurements from real businesses and not success bands.
// These new defaults do not replace the historical financial oracle in m17-model / m17-qa-model.
const CASES: {
  sector: SectorId; employees: number; repetitive: number; technical: [number, number];
  freed: [number, number]; reusable: [number, number]; year1: [number, number];
  timeValue: [number, number]; regime: [number, number];
}[] = [
  { sector: 'S2', employees: 10, repetitive: 346.4,
    technical: [36.791552795, 89.82732919], freed: [12.877043478, 53.896397516],
    reusable: [3.21926087, 26.948198758], year1: [59.264521739, 349.519751553],
    timeValue: [319.170773463, 3774.838012616], regime: [16, 12] },
  { sector: 'S4', employees: 5, repetitive: 173.2,
    technical: [19.485, 38.97], freed: [6.81975, 23.382],
    reusable: [1.7049375, 11.691], year1: [37.671, 170.911285714],
    timeValue: [201.660501824, 1789.975371931], regime: [13, 9] },
  { sector: 'S6', employees: 30, repetitive: 1039.2,
    technical: [132.897692308, 256.802307692], freed: [46.514192308, 154.081384615],
    reusable: [11.628548077, 77.040692308], year1: [187.105961538, 904.703538462],
    timeValue: [935.028997078, 9043.97767551], regime: [16, 12] },
]

function inputFor(sector: SectorId, employees = 10): SavingsInput {
  return { ...createSavingsInput(sector), employees, intensity: 1, suite: 'M365', budgetYear1: null, processes: [], programs: [] }
}

// Independent reconstruction from public task fields and the unchanged phase calendar.
// Financial curves are selected-plan curves, so they are not an oracle for all-row opportunity.
function monthly(result: SavingsResult, scenario: ScenarioId, month: number, field: 'hoursFreedMonthly' | 'timeValueMonthly', selectedOnly = false) {
  return sum(result.scenarios[scenario].tasks.filter(task => !selectedOnly || task.selected).map(task => {
    const initiative = result.initiatives.find(item => item.id === task.initiativeId)
    assert.ok(initiative, `Falta la iniciativa de la tarea ${task.id}`)
    const relativeMonth = month - PHASE_START[initiative.phase] + 1
    const factor = relativeMonth <= 0 ? 0 : Math.min(1, (relativeMonth - 1) / (DURATION[scenario] - 1))
    return task[field] * factor
  }))
}

for (const fixture of CASES) test(`Calibración: fixture solicitada ${fixture.sector}, ${fixture.employees} personas, sin mediciones ni inventario`, () => {
  const input = inputFor(fixture.sector, fixture.employees), before = structuredClone(input)
  const result = calculateSavings(input), quick = savingsQuickSummary(result)
  assert.equal(result.usesTypicalProcesses, true)
  assert.equal(result.budgetKnown, false)
  assert.equal(result.softwareConservative, 0); assert.equal(result.softwareLikely, 0)
  close(quick.repetitiveHoursMonthly, fixture.repetitive, `${fixture.sector}/repetitive`)
  RANGE_SCENARIOS.forEach(([key], index) => {
    close(quick.technicalHoursMonthly[key], fixture.technical[index], `${fixture.sector}/${key}/technical`)
    close(quick.hoursMonthly[key], fixture.freed[index], `${fixture.sector}/${key}/F`)
    close(quick.reusableHoursMonthly[key], fixture.reusable[index], `${fixture.sector}/${key}/U`)
    close(quick.hoursYear1[key], fixture.year1[index], `${fixture.sector}/${key}/F-year1`)
    close(quick.annualTimeValue[key], fixture.timeValue[index], `${fixture.sector}/${key}/time-value-year1`)
    assert.equal(quick.regimeFromMonth[key], fixture.regime[index], `${fixture.sector}/${key}/regime`)
    close(quick.averageHoursMonthlyYear1[key], fixture.year1[index] / 12)
  })
  assert.deepEqual(input, before)
})

test('Calibración: los diez sectores comparten R, sin el antiguo recorte del snapshot ni techo del 10 %', () => {
  for (const sector of SECTORS) for (const employees of [1, 5, 10, 25, 250]) for (const intensity of [0.5, 1, 1.5]) {
    const input = { ...inputFor(sector.id, employees), intensity }
    const capacity = employees * 40 * 4.33
    const reference = sector.tasks.map(task => typicalTaskHours(input, task.id))
    const repetitive = capacity * Math.min(1, 0.20 * intensity)
    close(sum(reference), repetitive, `${sector.id}/${employees}/${intensity}/R`)
    assert.ok(sum(reference) <= capacity + 1e-8)
    assert.ok(reference.every(hours => hours > 0))
    const referenceAtTen = sector.tasks.map(task => typicalTaskHours(inputFor(sector.id), task.id))
    reference.forEach((hours, index) => close(hours / repetitive, referenceAtTen[index] / sum(referenceAtTen)))
  }
})

test('Calibración: técnico, F y U se separan; el resumen principal incluye filas fuera del plan', () => {
  for (const sector of SECTORS) {
    const result = calculateSavings(inputFor(sector.id)), quick = savingsQuickSummary(result)
    close(quick.repetitiveHoursMonthly, sum(result.tasks.map(task => task.hoursMonthly)))
    for (const [key, scenarioId] of RANGE_SCENARIOS) {
      const scenario = result.scenarios[scenarioId]
      const technical = sum(scenario.tasks.map(task => task.hoursMonthly * task.technicalRate))
      const freed = sum(scenario.tasks.map(task => task.hoursFreedMonthly))
      const reusable = sum(scenario.tasks.map(task => task.hoursUsefulMonthly))
      close(quick.technicalHoursMonthly[key], technical)
      close(quick.hoursMonthly[key], freed)
      close(quick.reusableHoursMonthly[key], reusable)
      close(freed, technical * scenario.adoption)
      close(reusable, freed * scenario.capture)
      assert.ok(reusable <= freed && freed <= technical && technical <= quick.repetitiveHoursMonthly + 1e-8)
      close(quick.planHoursMonthly[key], scenario.hoursMonthly)
      close(quick.planHoursMonthly[key], sum(scenario.tasks.filter(task => task.selected).map(task => task.hoursUsefulMonthly)))
      close(quick.planAnnualTimeValue[key], scenario.timeValueYear1)
      close(quick.planAnnualTimeValue[key], sum(scenario.curve.slice(0, 12).map(month => month.value)))
    }
    for (const process of quick.startingProcesses) {
      const task = result.tasks.find(task => String(task.id) === process.id)!
      assert.ok(task && task.selected && result.selected.includes(task.initiativeId))
      assert.ok(task.hoursMonthly > 0 && task.hoursUsefulMonthly > 0)
    }
  }
  const result = calculateSavings({ ...inputFor('S2'), budgetYear1: 1 }), quick = savingsQuickSummary(result)
  assert.deepEqual(result.selected, [])
  assert.deepEqual(quick.startingProcesses, [])
  assert.ok(quick.hoursMonthly.likely > 0)
  assert.ok(quick.annualTimeValue.likely > 0)
  assert.equal(quick.planHoursMonthly.likely, 0)
  assert.equal(quick.planAnnualTimeValue.likely, 0)
})

test('Calibración: año uno, meses seis/doce y régimen usan rampa por fase, no un plazo universal de 6–12 meses', () => {
  for (const sector of SECTORS) {
    const result = calculateSavings(inputFor(sector.id)), quick = savingsQuickSummary(result)
    for (const [key, scenarioId] of RANGE_SCENARIOS) {
      const hoursYear1 = sum(Array.from({ length: 12 }, (_, index) => monthly(result, scenarioId, index + 1, 'hoursFreedMonthly')))
      const timeValueYear1 = sum(Array.from({ length: 12 }, (_, index) => monthly(result, scenarioId, index + 1, 'timeValueMonthly')))
      close(quick.hoursYear1[key], hoursYear1)
      close(quick.averageHoursMonthlyYear1[key], hoursYear1 / 12)
      close(quick.annualTimeValue[key], timeValueYear1)
      close(quick.hoursMonth6[key], monthly(result, scenarioId, 6, 'hoursFreedMonthly'))
      close(quick.hoursMonth12[key], monthly(result, scenarioId, 12, 'hoursFreedMonthly'))
      assert.ok(quick.hoursYear1[key] < quick.hoursMonthly[key] * 12)
      assert.ok(quick.hoursMonth6[key] <= quick.hoursMonth12[key])
      assert.ok(quick.hoursMonth12[key] <= quick.hoursMonthly[key] + 1e-8)
      const activeTasks = result.scenarios[scenarioId].tasks.filter(task => task.hoursFreedMonthly > 0)
      const regime = Math.max(...activeTasks.map(task => PHASE_START[result.initiatives.find(item => item.id === task.initiativeId)!.phase] + DURATION[scenarioId] - 1))
      assert.equal(quick.regimeFromMonth[key], regime)
      close(monthly(result, scenarioId, regime, 'hoursFreedMonthly'), quick.hoursMonthly[key])
      assert.ok(monthly(result, scenarioId, regime - 1, 'hoursFreedMonthly') < quick.hoursMonthly[key])
    }
  }
})

test('Calibración: curvas seleccionadas conservan la rampa 10/6/4 y su alcance financiero en 36 meses', () => {
  for (const sector of SECTORS) {
    const result = calculateSavings({ ...inputFor(sector.id), budgetYear1: 1000000 })
    for (const scenarioId of SCENARIOS) {
      for (const month of result.scenarios[scenarioId].curve) {
        close(month.value, monthly(result, scenarioId, month.month, 'timeValueMonthly', true), `${sector.id}/${scenarioId}/${month.month}`)
      }
      assert.equal(result.scenarios[scenarioId].curve[0].value, 0)
    }
  }
})

test('Calibración: presupuesto e inventario no cambian la oportunidad de todas las filas ni la convierten en caja', () => {
  const input = inputFor('S2'), baseResult = calculateSavings(input), base = savingsQuickSummary(baseResult)
  const variants: SavingsInput[] = [
    { ...input, budgetYear1: 1 },
    { ...input, budgetYear1: 1000000 },
    { ...input, programs: [{ category: 'CRM', name: 'Contrato de prueba', users: 10000, monthlyFee: 500, usage: 'bajo' }] },
    { ...input, timeDestinations: ['overtime', 'hiring'] },
  ]
  for (const variant of variants) {
    const result = calculateSavings(variant), quick = savingsQuickSummary(result)
    for (const field of ['repetitiveHoursMonthly', 'technicalHoursMonthly', 'hoursMonthly', 'reusableHoursMonthly', 'hoursYear1', 'averageHoursMonthlyYear1', 'hoursMonth6', 'hoursMonth12', 'regimeFromMonth', 'annualTimeValue'] as const) {
      assert.deepEqual(quick[field], base[field], field)
    }
    assert.equal(result.scenarios.pro.cashYear1, 0)
    assert.equal(result.scenarios.pro.paybackCash, null)
  }
  assert.ok(base.hoursMonthly.likely > base.planHoursMonthly.likely)
  assert.ok(base.annualTimeValue.likely > base.planAnnualTimeValue.likely)
})

test('Calibración: las horas propias sustituyen todo; las omitidas y el cero explícito no reactivan defaults', () => {
  const input: SavingsInput = { ...inputFor('S2'), processes: [
    { taskId: 0, hoursPerMonth: 30, information: ['Papel'], automation: 'sin-ia' },
    { taskId: 2, hoursPerMonth: 80, information: ['Excel', 'Correo'], automation: 'mixta' },
    { taskId: 7, hoursPerMonth: 0, information: [], automation: 'con-ia' },
  ] }
  const original = calculateSavings(input), before = structuredClone(input)
  for (const employees of [1, 5, 10, 25]) for (const intensity of [0.5, 1, 1.5]) {
    const result = calculateSavings({ ...input, employees, intensity }), quick = savingsQuickSummary(result)
    assert.equal(result.usesTypicalProcesses, false)
    close(quick.repetitiveHoursMonthly, 110)
    for (const scenarioId of SCENARIOS) {
      const tasks = result.scenarios[scenarioId].tasks
      close(tasks.find(task => task.id === 0)!.hoursMonthly, 30)
      close(tasks.find(task => task.id === 2)!.hoursMonthly, 80)
      assert.ok(tasks.filter(task => ![0, 2].includes(task.id)).every(task => task.hoursMonthly === 0))
      const conventional = tasks.find(task => task.id === 0)!
      assert.equal(conventional.technicalRate, 0)
      assert.equal(conventional.hoursFreedMonthly, 0)
      assert.equal(conventional.hoursUsefulMonthly, 0)
      assert.equal(conventional.timeValueMonthly, 0)
      close(tasks.find(task => task.id === 2)!.hoursFreedMonthly, original.scenarios[scenarioId].tasks.find(task => task.id === 2)!.hoursFreedMonthly)
    }
    assert.ok(quick.startingProcesses.every(task => task.id === '2'))
  }
  assert.deepEqual(input, before)
  const zero = savingsQuickSummary(calculateSavings({ ...input, processes: [{ ...input.processes[1], hoursPerMonth: 0 }] }))
  assert.equal(zero.usesTypicalProcesses, false)
  assert.equal(zero.repetitiveHoursMonthly, 0)
  for (const field of ['technicalHoursMonthly', 'hoursMonthly', 'reusableHoursMonthly', 'hoursYear1', 'averageHoursMonthlyYear1', 'hoursMonth6', 'hoursMonth12', 'annualTimeValue', 'planHoursMonthly', 'planAnnualTimeValue'] as const) {
    assert.deepEqual(zero[field], { conservative: 0, likely: 0 }, field)
  }
  assert.deepEqual(zero.regimeFromMonth, { conservative: 0, likely: 0 })
  assert.deepEqual(zero.startingProcesses, [])
})

test('Calibración: captura cero conserva F, pero no inventa U, valor o procesos de inicio', () => {
  const input = inputFor('S2'), before = savingsQuickSummary(calculateSavings(input))
  const result = calculateSavings({ ...input, advanced: { ...input.advanced, captureMax: 0 } }), quick = savingsQuickSummary(result)
  assert.deepEqual(quick.hoursMonthly, before.hoursMonthly)
  assert.deepEqual(quick.hoursYear1, before.hoursYear1)
  assert.deepEqual(quick.technicalHoursMonthly, before.technicalHoursMonthly)
  assert.deepEqual(quick.reusableHoursMonthly, { conservative: 0, likely: 0 })
  assert.deepEqual(quick.annualTimeValue, { conservative: 0, likely: 0 })
  assert.deepEqual(quick.startingProcesses, [])
  assert.ok(quick.firstStep.length > 0)
})

test('Calibración: tres fuentes de contraste preservan sus denominadores y llegan al informe sin servicios externos', () => {
  assert.equal(CALIBRATION_SOURCES.length, 3)
  assert.equal(Object.isFrozen(CALIBRATION_SOURCES), true)
  assert.deepEqual(CALIBRATION_SOURCES.map(source => source.source), [
    'https://www.nber.org/system/files/working_papers/w33777/revisions/w33777.rev0.pdf',
    'https://www.stlouisfed.org/on-the-economy/2025/nov/state-generative-ai-adoption-2025',
    'https://assets.publishing.service.gov.uk/media/683db42bd23a62e5d32680d0/M365_Copilot_Experiment_Findings_Report.pdf',
  ])
  const [nber, fed, gds] = CALIBRATION_SOURCES
  assert.match(nber.note, /2,8 %.*entre usuarios/)
  assert.match(nber.note, /No es una media de pymes españolas/)
  assert.match(fed.note, /1,6 % de todas las horas, incluyendo no usuarios/)
  assert.match(fed.note, /no se multiplica otra vez/)
  assert.match(gds.note, /20\.000.*7\.115.*26 minutos diarios declarados/)
  assert.match(gds.note, /ni demuestra ahorro de caja/)
  const report = diagnosticReport(calculateSavings(inputFor('S2')), '2026-12-25T08:00:00Z')
  const sources = report.sections.find(section => section.title === 'Fuentes de contraste y alcance · no coeficientes directos')!
  assert.ok(sources)
  for (const source of CALIBRATION_SOURCES) {
    assert.equal(Object.isFrozen(source), true)
    assert.ok(sources.text.some(text => text.includes(source.source) && text.includes(source.note)))
  }
})
