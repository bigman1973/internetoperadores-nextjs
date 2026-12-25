import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'
import {
  calculateCyber, calculatePaidDiagnostic, calculateSavings, createSavingsInput,
  diagnosisDraft, diagnosticReport, savingSchema, savingsQuickSummary, SECTORS, typicalTaskHours,
  type DiagnosticResult, type PaidDiagnosticInput, type SavingsInput, type SavingsResult, type ScenarioId, type SectorId,
} from '../lib/m17/model'

const NOW = '2026-12-25T08:00:00Z'
const SCENARIOS: ScenarioId[] = ['pru', 'pro', 'opt']
const NOTICE = 'Ejemplo con datos típicos de tu sector; añade tus procesos para afinar'
const HUMAN_REVIEW = 'Un consultor de Internet Operadores revisa tu caso antes de la sesión'
const CONVENTIONAL = 'Ahorro convencional pendiente de medición'
const sum = (values: number[]) => values.reduce((total, value) => total + value, 0)
// Same tolerance as the existing original/XLSX fixtures; their stored amounts have historical rounding.
const close = (actual: number, expected: number, message = '') => assert.ok(Math.abs(actual - expected) <= 1e-7 * Math.max(1, Math.abs(expected)), `${message}: ${actual} != ${expected}`)
const count = (text: string, fragment: string) => text.split(fragment).length - 1
const normalized = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ')
function measured(hours = 100): SavingsInput {
  return { ...createSavingsInput(), processes: [{ taskId: 2, hoursPerMonth: hours, information: ['Excel', 'Correo'], automation: 'mixta' }] }
}
function paid(savings = createSavingsInput()): PaidDiagnosticInput {
  return { savings, maturity: Array(18).fill(2), blockers: [false, false, false, false], sectorAnswers: [], billing: 'fixed', goal: 'Reducir tareas repetidas sin perder calidad', maxPaybackMonths: 24, dataTypes: ['public'], humanReview: true, aiPolicy: true, ownerAssigned: true, reversible: true }
}
function assertQuickMatchesPlan(result: SavingsResult) {
  const quick = savingsQuickSummary(result)
  close(quick.hoursMonthly.conservative, sum(result.scenarios.pru.tasks.map(task => task.hoursFreedMonthly)))
  close(quick.hoursMonthly.likely, sum(result.scenarios.pro.tasks.map(task => task.hoursFreedMonthly)))
  close(quick.reusableHoursMonthly.conservative, sum(result.scenarios.pru.tasks.map(task => task.hoursUsefulMonthly)))
  close(quick.reusableHoursMonthly.likely, sum(result.scenarios.pro.tasks.map(task => task.hoursUsefulMonthly)))
  close(quick.planHoursMonthly.conservative, result.scenarios.pru.hoursMonthly)
  close(quick.planHoursMonthly.likely, result.scenarios.pro.hoursMonthly)
  close(quick.planAnnualTimeValue.conservative, sum(result.scenarios.pru.curve.slice(0, 12).map(month => month.value)))
  close(quick.planAnnualTimeValue.likely, sum(result.scenarios.pro.curve.slice(0, 12).map(month => month.value)))
  assert.equal(quick.usesTypicalProcesses, result.usesTypicalProcesses)
  assert.ok(quick.startingProcesses.length <= 3)
  assert.equal(new Set(quick.startingProcesses.map(process => process.id)).size, quick.startingProcesses.length)
  for (const process of quick.startingProcesses) {
    const task = result.tasks.find(task => String(task.id) === process.id)!
    assert.ok(task && task.selected && result.selected.includes(task.initiativeId))
    assert.ok(task.hoursMonthly > 0 && task.hoursUsefulMonthly > 0)
    assert.equal(process.name, task.name)
  }
  assert.ok(quick.firstStep.length > 0)
}

test('QA: diez sectores y ochenta referencias típicas centrales, sin mutación del formulario', () => {
  assert.equal(SECTORS.length, 10)
  assert.equal(SECTORS.flatMap(sector => sector.tasks).length, 80)
  for (const sector of SECTORS) {
    const input = createSavingsInput(sector.id), before = structuredClone(input)
    const result = calculateSavings(input)
    assert.equal(result.usesTypicalProcesses, true)
    assert.equal(result.tasks.length, 8)
    for (const task of sector.tasks) {
      close(typicalTaskHours(input, task.id), task.hoursPerWeek * 4.33)
      close(typicalTaskHours(input, task.id), input.employees * 40 * 4.33 * 0.20 * ORIGINAL_WEEKLY[sector.id][task.id] / sum(ORIGINAL_WEEKLY[sector.id]))
      close(result.tasks.find(item => item.id === task.id)!.hoursMonthly, typicalTaskHours(input, task.id))
    }
    assert.equal(typicalTaskHours(input, 8), 0)
    assert.equal(typicalTaskHours(input, -1), 0)
    assert.deepEqual(input, before)
    assert.equal(input.processes.length, 0, 'La referencia visible no se convierte en mediciones')
    assert.match(result.assumptions.join(' '), /El 20 % es un supuesto visible y editable/)
    assert.match(result.assumptions.join(' '), /no una media sectorial española verificada/)
    assert.equal(Object.isFrozen(sector), true)
    assertQuickMatchesPlan(result)
  }
})

test('QA: asesoría diez personas reparte 346,4 h/mes repetitivas según los pesos históricos', () => {
  const input = createSavingsInput('S2'), result = calculateSavings(input)
  const repetitiveHours = 10 * 40 * 4.33 * 0.20
  close(typicalTaskHours(input, 0), repetitiveHours * 50 / 161)
  close(result.tasks.find(task => task.id === 0)!.hoursMonthly, repetitiveHours * 50 / 161)
  close(sum(result.tasks.map(task => task.hoursMonthly)), 346.4)
  close(savingsQuickSummary(result).repetitiveHoursMonthly, 346.4)
  assert.ok(result.tasks.every(task => task.hoursMonthly > 0))
})

test('QA: ejemplos por nombre real S2 asesorías y S1 clínicas para 1/5/10/25 personas', () => {
  assert.match(SECTORS.find(sector => sector.id === 'S2')!.name, /Asesorías y despachos/)
  assert.match(SECTORS.find(sector => sector.id === 'S1')!.name, /Clínicas privadas/)
  for (const employees of [1, 5, 10, 25]) {
    const repetitiveHours = employees * 40 * 4.33 * 0.20
    close(typicalTaskHours({ ...createSavingsInput('S2'), employees }, 0), repetitiveHours * 50 / 161)
    close(typicalTaskHours({ ...createSavingsInput('S1'), employees }, 5), repetitiveHours * 8 / 85)
  }
})

test('QA: monotonía de cada referencia típica para 1/5/10/25 personas en diez sectores', () => {
  for (const sector of SECTORS) for (const intensity of [0.5, 1, 1.5]) {
    let previous = Array(8).fill(0) as number[]
    let previousTotal = 0
    for (const employees of [1, 5, 10, 25]) {
      const input = { ...createSavingsInput(sector.id), employees, intensity }
      const result = calculateSavings(input)
      const current = sector.tasks.map(task => typicalTaskHours(input, task.id))
      current.forEach((hours, index) => {
        assert.ok(hours > previous[index], `${sector.id}, tarea ${index}, ${employees} personas`)
        close(hours / employees, typicalTaskHours({ ...input, employees: 1 }, index))
        close(result.tasks.find(task => task.id === index)!.hoursMonthly, hours)
      })
      const total = sum(current)
      assert.ok(total > previousTotal)
      close(total, employees * 40 * 4.33 * Math.min(1, 0.20 * intensity))
      previous = current; previousTotal = total
    }
  }
})

test('QA: hipótesis común de capacidad repetitiva y límite físico, extremos 1/250 y 0,5/1,5', () => {
  for (const sector of SECTORS) for (const employees of [1, 5, 10, 25, 250]) for (const intensity of [0.5, 1, 1.5]) {
    const input = { ...createSavingsInput(sector.id), employees, intensity }
    const result = calculateSavings(input), capacity = employees * 40 * 4.33
    const base = sum(result.tasks.map(task => task.hoursMonthly))
    close(base, capacity * Math.min(1, 0.20 * intensity))
    assert.ok(base <= capacity + 1e-8)
    for (const id of SCENARIOS) {
      const scenario = result.scenarios[id]
      const included = scenario.tasks.filter(task => task.selected)
      close(scenario.hoursMonthly, sum(included.map(task => task.hoursUsefulMonthly)))
      assert.ok(scenario.hoursMonthly <= scenario.hoursFreedMonthly + 1e-8)
      assert.ok(scenario.hoursFreedMonthly <= base + 1e-8)
      assert.ok(scenario.hoursMonthly <= capacity + 1e-8)
    }
  }
  const intense = calculateSavings({ ...createSavingsInput('S2'), intensity: 1.5 })
  close(sum(intense.tasks.map(task => task.hoursMonthly)), 10 * 40 * 4.33 * 0.30)
})

test('QA: procesos aportados sustituyen defaults, sin recorte ni multiplicación por empleados/intensidad', () => {
  const input: SavingsInput = { ...createSavingsInput(), employees: 5, processes: [
    { taskId: 0, hoursPerMonth: 216.5, information: ['Papel'], automation: 'mixta' },
    { taskId: 2, hoursPerMonth: 80, information: ['Correo'], automation: 'con-ia' },
  ] }
  const before = structuredClone(input)
  for (const employees of [5, 10, 25]) for (const intensity of [0.5, 1, 1.5]) {
    const result = calculateSavings({ ...input, employees, intensity })
    assert.equal(result.usesTypicalProcesses, false)
    close(result.tasks.find(task => task.id === 0)!.hoursMonthly, 216.5)
    close(result.tasks.find(task => task.id === 2)!.hoursMonthly, 80)
    close(sum(result.tasks.map(task => task.hoursMonthly)), 296.5)
    assert.ok(result.tasks.filter(task => ![0, 2].includes(task.id)).every(task => task.hoursMonthly === 0))
    assert.equal(count(diagnosisDraft(result), NOTICE), 0)
  }
  assert.deepEqual(calculateSavings({ ...input, intensity: 0.5 }).scenarios, calculateSavings({ ...input, intensity: 1.5 }).scenarios)
  assert.deepEqual(input, before)
})

test('QA: medición a cero no reactiva defaults y capacidad física inválida se rechaza, no recorta', () => {
  const result = calculateSavings(measured(0))
  assert.equal(result.usesTypicalProcesses, false)
  for (const scenario of Object.values(result.scenarios)) {
    assert.equal(scenario.investmentYear1, 0); assert.equal(scenario.timeValueYear1, 0)
    assert.equal(scenario.hoursMonthly, 0); assert.equal(scenario.payback, null)
  }
  const onePerson = { ...measured(40 * 4.33), employees: 1 }
  assert.equal(savingSchema.safeParse(onePerson).success, true)
  assert.equal(savingSchema.safeParse({ ...onePerson, processes: [{ ...onePerson.processes[0], hoursPerMonth: 174 }] }).success, false)
  assert.throws(() => calculateSavings({ ...onePerson, processes: [{ ...onePerson.processes[0], hoursPerMonth: 174 }] }), /capacidad de la plantilla/)
})

test('QA: resumen usa todas las horas cuantificadas y valor del tiempo año uno tras rampa, sin software ni caja', () => {
  const input = measured(300)
  input.timeDestinations = ['overtime']
  input.advanced.paidOvertimeAnnual = 10000
  const result = calculateSavings(input), quick = savingsQuickSummary(result)
  const inventoried = calculateSavings({ ...input, programs: [{ category: 'CRM', name: 'Programa genérico', users: 1000, monthlyFee: 500, usage: 'bajo' }] })
  assertQuickMatchesPlan(result)
  assert.deepEqual(savingsQuickSummary(inventoried), quick)
  assert.ok(inventoried.annualLikely > quick.annualTimeValue.likely)
  assert.ok(result.scenarios.pro.cashYear1 > 0)
  assert.notEqual(quick.annualTimeValue.likely, result.scenarios.pro.cashYear1)
  close(quick.hoursMonthly.likely, result.scenarios.pro.hoursFreedMonthly)
  assert.notEqual(quick.hoursMonthly.likely, quick.reusableHoursMonthly.likely)
  assert.ok(quick.annualTimeValue.likely < sum(result.tasks.map(task => task.timeValueMonthly)) * 12)
  assert.equal(quick.startingProcesses.length, 1)
  assert.equal(quick.startingProcesses[0].id, '2')
  const before = structuredClone(result)
  savingsQuickSummary(result)
  assert.deepEqual(result, before)
})

test('QA: máximo tres procesos, prioridad, plan, fase y capacidad sin inventar tareas omitidas', () => {
  const input: SavingsInput = { ...createSavingsInput(), budgetYear1: 1000000, processes: [
    { taskId: 0, hoursPerMonth: 90, information: [], automation: 'mixta' },
    { taskId: 2, hoursPerMonth: 80, information: [], automation: 'con-ia' },
    { taskId: 7, hoursPerMonth: 20, information: [], automation: 'con-ia' },
  ] }
  const result = calculateSavings(input)
  assertQuickMatchesPlan(result)
  assert.deepEqual(savingsQuickSummary(result).startingProcesses.map(process => process.id), ['2', '0', '7'])
  const all: SavingsInput = { ...input, processes: Array.from({ length: 8 }, (_, taskId) => ({ taskId, hoursPerMonth: 50 + taskId, information: [], automation: 'mixta' })) }
  const quick = savingsQuickSummary(calculateSavings(all))
  assert.equal(quick.startingProcesses.length, 3)
  assert.ok(quick.firstStep.includes(quick.startingProcesses[0].name))
  for (const empty of [calculateSavings(measured(0)), calculateSavings({ ...measured(100), budgetYear1: 1 }), calculateSavings({ ...measured(100), advanced: { ...input.advanced, captureMax: 0 } })]) {
    assert.deepEqual(savingsQuickSummary(empty).startingProcesses, [])
    assert.equal(savingsQuickSummary(empty).planHoursMonthly.likely, 0)
    if (empty.tasks.some(task => task.hoursFreedMonthly > 0)) assert.ok(savingsQuickSummary(empty).hoursMonthly.likely > 0)
    else assert.equal(savingsQuickSummary(empty).hoursMonthly.likely, 0)
  }
})

test('QA: una alternativa Sin IA y una Con IA descriptivas por proceso, aviso convencional global único', () => {
  const input = measured(160)
  input.processes[0].automation = 'sin-ia'
  input.processes[0].information = ['Papel', 'Varios programas']
  for (const result of [calculateSavings(input), calculateSavings(createSavingsInput()), calculatePaidDiagnostic(paid(input)), calculatePaidDiagnostic(paid())]) {
    const savings = result.kind === 'ahorro' ? result : result.savings
    const report = diagnosticReport(result, NOW), draft = diagnosisDraft(result)
    assert.equal(count(draft, CONVENTIONAL), 1)
    const processes = savings.tasks.filter(task => task.hoursMonthly > 0)
    assert.equal(count(draft, 'Sin IA:'), processes.length)
    assert.equal(count(draft, 'Con IA:'), processes.length)
    assert.doesNotMatch(draft, /sin origen declarado|ubicación pendiente|No sumar este valor estable/)
    for (const task of processes) {
      assert.ok(task.withoutAI && task.withAI)
      assert.doesNotMatch(task.withoutAI + task.withAI, /Ahorro convencional|no se ha cuantificado|acciones irreversibles/)
      const section = report.sections.find(section => section.title === `Proceso ${task.id + 1} · ${task.name}`)!
      assert.equal(section.text.filter(text => text.startsWith('Sin IA:')).length, 1)
      assert.equal(section.text.filter(text => text.startsWith('Con IA:')).length, 1)
      if (task.information.length) assert.ok(section.text.some(text => text.includes(task.information.join(', '))))
    }
  }
  const conventional = calculateSavings(input)
  assert.equal(conventional.tasks.find(task => task.id === 2)!.hoursMonthly, 160)
  assert.equal(conventional.tasks.find(task => task.id === 2)!.priority, 'alta')
  assert.equal(conventional.scenarios.pro.timeValueYear1, 0)
  assert.equal(conventional.scenarios.pro.investmentYear1, 0)
  assert.deepEqual(savingsQuickSummary(conventional).startingProcesses, [])
})

test('QA: aviso típico único; PDF y borrador comparten resumen y procesos antes del inventario', () => {
  for (const result of [calculateSavings(createSavingsInput()), calculatePaidDiagnostic(paid()), calculateSavings(measured())]) {
    const savings = result.kind === 'ahorro' ? result : result.savings
    const report = diagnosticReport(result, NOW), draft = diagnosisDraft(result), quick = savingsQuickSummary(savings)
    const summary = report.sections.find(section => section.title === 'Resumen para decidir')!
    assert.equal(count(draft, NOTICE), savings.usesTypicalProcesses ? 1 : 0)
    assert.ok(summary.text[0].startsWith('Horas que hoy dedicáis a tareas repetitivas:'))
    assert.ok(summary.text[1].startsWith('Horas/mes que podríais ahorrar:'))
    assert.ok(summary.text[2].startsWith('Valor anual del tiempo ahorrable en régimen:'))
    assert.ok(summary.text[3].startsWith('Año 1 con arranque gradual:'))
    assert.ok(summary.text[2].includes('Todas las horas ahorrables por el coste de su perfil'))
    const detail = report.sections.find(section => section.title === 'Interpretación de importes, horas y puntuación')!
    assert.ok(detail.text.some(text => text.startsWith('Valor reutilizable del tiempo en el año 1:')))
    assert.ok(summary.text.includes(`Primer paso: ${quick.firstStep}`))
    quick.startingProcesses.forEach(process => assert.ok(summary.text.some(text => text.includes(process.name))))
    assert.ok(draft.indexOf('Resumen para decidir') < draft.indexOf('Detalle de tareas'))
    assert.ok(report.tables[0].title.startsWith('Detalle de tareas'))
    const firstProcess = report.sections.findIndex(section => section.title.startsWith('Proceso '))
    const inventory = report.sections.findIndex(section => section.title.startsWith('Inventario opcional'))
    assert.ok(firstProcess >= 0 && inventory > firstProcess)
    const publicLabels = report.tables.flatMap(table => table.columns.map(column => column.label))
    const metrics = report.tables.flatMap(table => table.rows.map(row => typeof row.metric === 'string' ? row.metric : ''))
    assert.doesNotMatch([...publicLabels, ...metrics].join(' '), /útiles|liberadas/i)
    for (const id of SCENARIOS) {
      const table = report.tables.find(table => table.title === `Detalle de tareas · ${savings.scenarios[id].name}`)!
      assert.equal(table.rows.length, savings.tasks.filter(task => task.hoursMonthly > 0).length)
      assert.equal(table.columns.find(column => column.key === 'hoursMonthly')!.label, savings.usesTypicalProcesses ? 'Horas que dedicáis (h/mes estimadas)' : 'Horas que dedicáis (h/mes aportadas)')
      assert.equal(table.columns.find(column => column.key === 'hoursFreedMonthly')!.label, 'Horas que podríais ahorrar (h/mes)')
      assert.equal(table.columns.find(column => column.key === 'hoursUsefulMonthly')!.label, 'De ellas, parte reaprovechable (h/mes)')
      for (const row of table.rows) {
        const task = savings.scenarios[id].tasks.find(task => task.name === row.name)!
        close(row.hoursMonthly as number, task.hoursMonthly)
        close(row.hoursFreedMonthly as number, task.hoursFreedMonthly)
        close(row.hoursUsefulMonthly as number, task.hoursUsefulMonthly)
      }
    }
    assert.ok(report.tables.some(table => table.title === 'Tres escenarios · plan financiero seleccionado, simulación histórica, no presupuesto ni garantía'))
  }
})

test('QA: resultados, borradores y reportes sin nombres públicos retirados y frase humana exacta', () => {
  const results: DiagnosticResult[] = [calculateSavings(createSavingsInput()), calculateCyber({ answers: Array(15).fill('si') }), calculatePaidDiagnostic(paid())]
  for (const result of results) {
    assert.doesNotMatch(JSON.stringify(result), /\b(?:Víctor|Victor|Claude)\b/i)
    const report = diagnosticReport(result, NOW), draft = diagnosisDraft(result)
    assert.doesNotMatch(JSON.stringify(report) + draft, /\b(?:Víctor|Victor|Claude)\b/i)
    assert.equal(count(draft, HUMAN_REVIEW), 1)
    assert.match(draft, /100 € \+ IVA/); assert.match(draft, /60 días/)
    assert.match(draft, /sesión de 30 minutos con David/); assert.match(draft, /no activan cobro automático/)
    assert.equal(report.audience, 'internal')
  }
})

// Unchanged historical inputs/expected figures from the existing original-engine fixtures.
// Feed them as explicit measurements: changed editorial defaults must not rewrite the financial oracle.
const ORIGINAL_WEEKLY: Record<SectorId, number[]> = {
  S2: [50, 20, 15, 12, 30, 20, 10, 4], S9: [24, 18, 16, 16, 12, 12, 14, 8],
  S10: [20, 24, 18, 20, 24, 12, 10, 12], S3: [32, 8, 10, 12, 14, 8, 10, 6],
  S4: [36, 16, 14, 8, 12, 10, 10, 6], S8: [18, 8, 12, 6, 10, 8, 6, 4],
  S1: [18, 8, 30, 10, 4, 8, 4, 3], S6: [12, 10, 8, 6, 5, 4, 3, 4],
  S5: [20, 8, 3, 4, 5, 3, 4, 3], S7: [8, 8, 10, 6, 6, 6, 5, 5],
}
// investmentYear1, timeValueYear1, net36, hoursMonthly, payback. Negative baselines remain negative.
const ORIGINAL_EXPECTED: Record<SectorId, { selected: string[]; scenarios: Record<ScenarioId, [number, number, number, number, number | null]> }> = {
  S2: { selected: ['A', 'C'], scenarios: {
    pru: [12608.44451345912, 559.9156740604875, -17655.731418624593, 5.4558, null],
    pro: [11278.851172220411, 6442.038687933, 8669.528902105765, 43.19175, 21],
    opt: [11537.948134730676, 21704.2881426224, 66855.38012228355, 126.33208000000002, 8],
  } },
  S9: { selected: ['A', 'B'], scenarios: {
    pru: [5557.731570116922, 564.287176585475, -6357.681880372673, 3.4098749999999995, null],
    pro: [5019.531570116922, 5904.722758491899, 13332.182166361965, 27.6687, 11],
    opt: [5019.531570116922, 16054.366532797598, 46266.37826340347, 67.65192000000002, 5],
  } },
  S10: { selected: ['A', 'B'], scenarios: {
    pru: [5481.938854803402, 381.2504405817625, -7092.480424504165, 2.5384625, null],
    pro: [4943.738854803402, 3885.6845040084, 6004.834615235988, 19.744799999999998, 16],
    opt: [4943.738854803402, 11363.622326683198, 30393.64067792802, 52.375679999999996, 6],
  } },
  S3: { selected: ['B'], scenarios: {
    pru: [2009.6272759957135, 140.49029306445, -3005.3014361302853, 0.9092999999999999, null],
    pro: [1844.0272759957134, 1122.0624913932, 652.3564011212629, 5.7156, 25],
    opt: [1844.0272759957134, 3425.2871451904, 8184.103559660215, 15.51872, 7],
  } },
  S4: { selected: ['A'], scenarios: {
    pru: [3524.477289999999, 394.2350119903999, -3459.6702997568054, 2.4248, null],
    pro: [3151.8772899999994, 2986.933636764, 6119.121791468, 14.288999999999998, 13],
    opt: [3151.8772899999994, 8673.1702637888, 24655.810686881938, 37.34192000000001, 6],
  } },
  S8: { selected: ['B'], scenarios: {
    pru: [3439.073978235293, 119.583028908525, -4590.582913068973, 0.8335250000000001, null],
    pro: [3066.4739782352935, 1386.2068129547995, 335.19341593230365, 7.5341999999999985, 33],
    opt: [3066.4739782352935, 4699.585650088001, 11231.026312063892, 23.035600000000002, 8],
  } },
  S1: { selected: ['B'], scenarios: {
    pru: [3989.8696969999996, 17.2950693755, -6269.895131371509, 0.18943749999999998, null],
    pro: [3493.0696969999995, 800.514639666, -1891.5874186700034, 5.8454999999999995, null],
    opt: [3493.0696969999995, 3292.9812090952005, 8689.041880421595, 20.610800000000005, 13],
  } },
  S6: { selected: ['A'], scenarios: {
    pru: [3485.783619687499, 82.9111327513, -4799.696666074605, 0.54936875, null],
    pro: [3113.1836196874992, 770.9973513416999, -1967.284251434603, 3.96195, null],
    opt: [3113.1836196874992, 2440.1665928975995, 3502.2918761643423, 11.275319999999997, 16],
  } },
  S5: { selected: ['A'], scenarios: {
    pru: [3611.707263214285, 76.99902577937502, -4951.802497619917, 0.47359375000000004, null],
    pro: [3239.107263214285, 776.6885815820998, -2072.34005074659, 3.44235, null],
    opt: [3239.107263214285, 2517.8282085376004, 3640.417725813554, 9.82044, 16],
  } },
  S7: { selected: ['A'], scenarios: {
    pru: [3458.52845707317, 169.6027484879875, -4388.521490912088, 1.15556875, null],
    pro: [3085.9284570731697, 1859.4910769409, 2051.114571710129, 9.80745, 21],
    opt: [3085.9284570731697, 6039.483076844, 15767.223084196443, 28.73388, 7],
  } },
}

test('QA: oráculo original intacto en diez sectores × tres escenarios con horas históricas aportadas', () => {
  for (const sector of SECTORS) {
    const input: SavingsInput = { ...createSavingsInput(sector.id), processes: ORIGINAL_WEEKLY[sector.id].map((hours, taskId) => ({ taskId, hoursPerMonth: hours * 4.33, information: [], automation: 'mixta' })) }
    const result = calculateSavings(input), expected = ORIGINAL_EXPECTED[sector.id]
    assert.equal(result.usesTypicalProcesses, false)
    assert.deepEqual(result.selected, expected.selected)
    for (const id of SCENARIOS) {
      const scenario = result.scenarios[id], [investment, value, net36, hours, payback] = expected.scenarios[id]
      close(scenario.investmentYear1, investment, `${sector.id}/${id}/investment`)
      close(scenario.timeValueYear1, value, `${sector.id}/${id}/value`)
      close(scenario.net36, net36, `${sector.id}/${id}/net36`)
      close(scenario.hoursMonthly, hours, `${sector.id}/${id}/hours`)
      assert.equal(scenario.payback, payback, `${sector.id}/${id}/payback`)
    }
  }
})

test('QA: fixture XLSX once personas no cambia y conserva negativos, rates y rampa', () => {
  const savings: SavingsInput = { ...createSavingsInput(), employees: 11, processes: [57.5, 19, 16, 10, 33, 12, 6, 5].map((hours, taskId) => ({ taskId, hoursPerMonth: hours * 4.33, information: [], automation: 'mixta' })) }
  const result = calculatePaidDiagnostic({ ...paid(savings), maturity: [3, 2, 2, 2, 2, 2, 2, 1, 2, 3, 3, 3, 2, 1, 1, 3, 2, 3] })
  close(result.maturity.score, 54.166666666666664)
  const expected = {
    pru: [12933.176664331, 641.401874700284, -17572.8104407677, 6.2656453125],
    pro: [11590.0897588307, 7310.977729125, 12151.1581589991, 49.0643125],
    opt: [11873.6152992849, 24565.9953718879, 77975.4384409266, 143.073303333333],
  }
  for (const id of SCENARIOS) {
    const [investment, value, net36, hours] = expected[id], scenario = result.savings.scenarios[id]
    close(scenario.investmentYear1, investment); close(scenario.timeValueYear1, value)
    close(scenario.net36, net36); close(scenario.hoursMonthly, hours)
  }
  assert.equal(result.savings.scenarios.pru.payback, null)
  assert.equal(result.savings.scenarios.pro.payback, 19)
  assert.equal(result.savings.scenarios.opt.payback, 8)
})

test('QA: cascadas, caja, ROI y curvas preservan relaciones y resultados negativos', () => {
  for (const sector of SECTORS) {
    const input = createSavingsInput(sector.id)
    const result = calculateSavings(input)
    assert.equal(result.pricesAsOf, '2026-11-25')
    assert.equal(result.financialStatus, 'reference-simulation')
    assert.ok(result.scenarios.pru.netYear1 < 0)
    for (const scenario of Object.values(result.scenarios)) {
      assert.equal(scenario.roi12, null); assert.equal(scenario.roi36, null)
      assert.equal(scenario.cashYear1, 0); assert.equal(scenario.paybackCash, null)
      assert.equal(scenario.curve.length, 36)
      close(sum(scenario.cascade.slice(0, -1).map(step => step.value)), scenario.netYear1)
      close(scenario.netYear1, scenario.timeValueYear1 - scenario.investmentYear1)
      close(scenario.curve.at(-1)!.cumulative, scenario.net36)
    }
  }
  const input = measured(300)
  input.budgetYear1 = 1000000; input.timeDestinations = ['overtime', 'hiring']
  input.advanced.paidOvertimeAnnual = 12; input.advanced.avoidedHireAnnual = 24
  const result = calculateSavings(input)
  for (const scenario of Object.values(result.scenarios)) {
    assert.ok(scenario.roi12 !== null)
    close(scenario.roi12!, scenario.netYear1 / scenario.investmentYear1)
    assert.ok(scenario.cashYear1 > 0 && scenario.cashYear1 <= 36)
    scenario.curve.forEach(month => assert.ok(month.cash <= 3 && month.cash <= month.value))
  }
  assert.equal(calculateSavings({ ...input, advanced: { ...input.advanced, paidOvertimeAnnual: null, avoidedHireAnnual: null } }).scenarios.pro.cashYear1, 0)
  assert.equal(calculatePaidDiagnostic({ ...paid(input), billing: 'hourly' }).savings.scenarios.pro.cashYear1, 0)
})

test('QA: copilot ya pagado, límites numéricos y rechazo payroll se mantienen sin elevar permisos', () => {
  const input = { ...measured(), suite: 'none' as const }
  const unpaid = calculateSavings(input), existing = calculateSavings({ ...input, copilotPaid: true })
  assert.ok(existing.scenarios.pro.investmentYear1 < unpaid.scenarios.pro.investmentYear1)
  close(existing.scenarios.pro.timeValueYear1, unpaid.scenarios.pro.timeValueYear1)
  for (const employees of [0, 251, 1.5, NaN, Infinity]) assert.equal(savingSchema.safeParse({ ...input, employees }).success, false)
  for (const intensity of [0.49, 1.51, NaN, Infinity]) assert.equal(savingSchema.safeParse({ ...input, intensity }).success, false)
  assert.equal(savingSchema.safeParse({ ...input, processes: [input.processes[0], input.processes[0]] }).success, false)
  const denied = calculateSavings({ ...input, programs: [{ category: 'Otros', name: 'Nóminas de personas', users: 1, monthlyFee: 1, usage: 'bajo' }] })
  assert.throws(() => diagnosticReport(denied, NOW), /No se ha generado un informe parcial/)
  assert.throws(() => diagnosticReport(calculateCyber({ answers: Array(15).fill('si') }), '2026-12-25'), /ISO 8601/)
})

test('QA: el cálculo, referencias, resumen y borrador no llaman a servicios ni mutan entradas', () => {
  const originalFetch = globalThis.fetch
  let calls = 0
  globalThis.fetch = (() => { calls++; throw new Error('Sin llamadas externas') }) as typeof fetch
  try {
    const input = createSavingsInput(), before = structuredClone(input)
    typicalTaskHours(input, 0)
    const result = calculateSavings(input)
    savingsQuickSummary(result); diagnosisDraft(result); diagnosticReport(result, NOW)
    assert.deepEqual(input, before); assert.equal(calls, 0)
  } finally { globalThis.fetch = originalFetch }
})

test('QA: PDF real de ahorro, diagnóstico y ciber conserva revisión humana y resumen antes de tablas', async () => {
  const { renderToBuffer } = await import('@react-pdf/renderer')
  const { ReportPdfDocument } = await import('../lib/m11/report-pdf')
  const parse: (buffer: Buffer) => Promise<{ text: string }> = createRequire(import.meta.url)('pdf-parse/lib/pdf-parse.js')
  for (const result of [calculateSavings(createSavingsInput()), calculatePaidDiagnostic(paid()), calculateCyber({ answers: Array(15).fill('si') })]) {
    const report = diagnosticReport(result, NOW)
    const buffer = await renderToBuffer(ReportPdfDocument({ document: report, logoUrl: '' }))
    assert.equal(buffer.subarray(0, 4).toString(), '%PDF')
    const content = normalized((await parse(buffer)).text)
    assert.doesNotMatch(content, /\b(?:Victor|Claude)\b/i)
    assert.equal(count(content, normalized(HUMAN_REVIEW)), 1)
    assert.match(content, /100.*IVA/); assert.match(content, /60 dias/)
    if (result.kind !== 'ciberseguridad') {
      assert.equal(count(content, normalized(NOTICE)), 1)
      assert.equal(count(content, normalized(CONVENTIONAL)), 1)
      assert.ok(content.indexOf('Horas/mes estimadas:') < content.indexOf('Detalle de tareas'))
      assert.ok(content.indexOf('Primer paso:') < content.indexOf('Detalle de tareas'))
      assert.match(content, /Valor del tiempo/)
      assert.match(content, /Curva de 36 meses/)
    }
  }
})
