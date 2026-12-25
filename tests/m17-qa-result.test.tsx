import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import SavingsResult, { ProcessResults, QuickSummary, SavingsCalculationDetails, ScenarioCard, summaryHours, summaryRepetitiveHours } from '../components/m17/SavingsResult'
import { decimal, euro } from '../components/m17/PublicParts'
import { calculateSavings, createSavingsInput, savingsQuickSummary, type SavingsInput, type SavingsResult as ModelResult } from '../lib/m17/model'

// Render SSR y contrato de CSS local. No inicia Next ni usa APIs, DB o servicios externos.
// La comprobación geométrica real a 390 px corresponde al harness de navegador.
const render = (element: React.ReactElement) => renderToStaticMarkup(element)
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
const typicalNotice = 'Ejemplo con datos típicos de tu sector; añade tus procesos para afinar'
const typicalWarning = 'Estimación con datos típicos del sector; no es una garantía. Ver cómo lo calculamos'
const ownWarning = 'Estimación con las horas que habéis indicado; no es una garantía. Ver cómo lo calculamos'
const typical = calculateSavings(createSavingsInput())
const section = (html: string, id: string) => html.match(new RegExp(`<section[^>]*aria-labelledby="${id}"[^>]*>(.*?)<\\/section>`, 's'))?.[1] ?? ''
const processRows = (html: string) => (html.match(/<tbody>(.*?)<\/tbody>/s)?.[1] ?? '').match(/<tr>.*?<\/tr>/gs) ?? []
const occurrences = (html: string, needle: string) => html.split(needle).length - 1
const statBlocks = (html: string) => [...html.matchAll(/<div class="m17-stat-block">(.*?)<\/div>/gs)].map(match => match[1])
const stat = (html: string) => text(html.match(/<p class="m17-stat(?: m17-summary-range)?">(.*?)<\/p>/s)?.[1] ?? '')

function measured(choices: SavingsInput['processes'][number]['automation'][]): ModelResult {
  const input = createSavingsInput()
  input.processes = choices.map((automation, taskId) => ({ taskId, hoursPerMonth: 30 + taskId * 10, information: taskId === 0 ? ['Excel', 'Correo'] : [], automation }))
  return calculateSavings(input)
}

test('QA resultado SSR: resumen → tabla de procesos → escenarios, con títulos accesibles', () => {
  const html = render(<SavingsResult result={typical} />)
  const summaryIndex = html.indexOf('aria-labelledby="m17-quick-summary-title"')
  const tableIndex = html.indexOf('aria-labelledby="m17-process-results-title"')
  const scenariosIndex = html.indexOf('aria-labelledby="m17-scenarios-title"')
  assert.ok(summaryIndex >= 0 && summaryIndex < tableIndex && tableIndex < scenariosIndex)
  assert.match(html, /<h2 id="m17-quick-summary-title">/)
  assert.match(html, /<h2 id="m17-process-results-title">/)
  assert.match(html, /<h2 id="m17-scenarios-title">/)
  assert.equal(occurrences(html, 'aria-label="Escenario '), 3)
  assert.doesNotMatch(html, /Víctor|Claude|Preferencia declarada|por decidir|h liberadas|h útiles|Tiempo útil|Valor útil:/i)
})

test('QA resumen: cuatro cifras exactas y ordenadas, equivalencia anual de F en régimen y arranque del año 1', () => {
  const html = render(<QuickSummary result={typical} />)
  const content = text(html)
  const summary = savingsQuickSummary(typical)
  const blocks = statBlocks(html)
  assert.equal(blocks.length, 4)
  assert.deepEqual(blocks.map(stat), ['350 h al mes', '13 y 54 h al mes', text(`${euro(summary.annualRegimeTimeValue.conservative)} y ${euro(summary.annualRegimeTimeValue.likely)} al año`), '59 y 350 h'])
  assert.deepEqual(blocks.map(text), [
    'Dedicáis unas 350 h al mes a tareas repetitivas.',
    'Podríais ahorrar entre 13 y 54 h al mes cuando esté en marcha.',
    text(`Eso equivale a entre ${euro(summary.annualRegimeTimeValue.conservative)} y ${euro(summary.annualRegimeTimeValue.likely)} al año en horas ahorrables al coste de cada perfil.`),
    'El primer año, con el arranque, ahorraríais entre 59 y 350 h de tiempo.',
  ])
  for (const [index, unit] of ['h al mes', 'h al mes', 'al año', 'h'].entries()) {
    assert.equal(occurrences(blocks[index], '<p class="m17-stat-note">'), 1)
    assert.equal(occurrences(blocks[index], `<small class="m17-stat-unit">${unit}</small>`), 1)
    if (index > 0) assert.match(blocks[index], /<span>y<\/span>/)
  }
  assert.equal(occurrences(html, 'm17-summary-warning'), 1)
  assert.ok(content.includes(typicalWarning))
  assert.equal(occurrences(html, 'href="#m17-calculation-details"'), 1)
  assert.doesNotMatch(html, /<table|<dl|<details|<aside|m17-calculation-breakdown/)
  assert.doesNotMatch(content, /ESTIMADO|Mes 6|Mes 12|Media mensual|reaprovechables|Son una parte|Potencial técnico|fuera del plan de inversión|cuotas|software|ahorro de caja|caja ·|ROI/i)
  assert.ok(Math.abs(summary.repetitiveHoursMonthly - 346.4) < 1e-9)
  for (const [id, key] of [['pru', 'conservative'], ['pro', 'likely']] as const) {
    const tasks = typical.scenarios[id].tasks.filter(task => task.automation !== 'sin-ia' && task.hoursMonthly > 0)
    const annualF = tasks.reduce((sum, task) => sum + task.hoursFreedMonthly * task.hourlyCost * 12, 0)
    assert.ok(Math.abs(summary.annualRegimeTimeValue[key] - annualF) < 1e-9)
    assert.ok(summary.annualRegimeTimeValue[key] > summary.annualTimeValue[key])
    assert.notEqual(stat(blocks[2]), text(`${euro(summary.annualTimeValue.conservative)} y ${euro(summary.annualTimeValue.likely)} al año`))
  }
  assert.ok(content.includes(text(summary.firstStep)))
  assert.ok(content.includes('Primer paso'))
  assert.ok(Math.abs(summary.hoursMonthly.likely - typical.tasks.reduce((sum, task) => sum + task.hoursFreedMonthly, 0)) < 1e-9)
  assert.ok(summary.hoursMonthly.likely > typical.scenarios.pro.hoursMonthly)
  assert.equal(occurrences(html, '<li>'), 3)
  assert.equal(summary.startingProcesses.length, 3)
  const listed = [...html.matchAll(/<li>(.*?)<\/li>/gs)].map(match => text(match[1]))
  assert.deepEqual(listed, summary.startingProcesses.map(process => process.name))
})

test('QA detalle separado: conserva F, U, valor del año 1, arranque y reservas sin recargar la tarjeta', () => {
  const html = render(<SavingsCalculationDetails result={typical} />)
  const content = text(html)
  const summary = savingsQuickSummary(typical)
  const range = (value: { conservative: number; likely: number }) => `${decimal(value.conservative, 2)} – ${decimal(value.likely, 2)} h al mes`
  for (const value of [summary.technicalHoursMonthly, summary.hoursMonthly, summary.reusableHoursMonthly, summary.averageHoursMonthlyYear1]) assert.ok(content.includes(range(value)))
  assert.ok(content.includes(text(`${euro(summary.annualTimeValue.conservative)} – ${euro(summary.annualTimeValue.likely)}`)))
  for (const label of ['346,4 h al mes', 'ESTIMADO', '20 %', 'no una media española verificada', 'todos los procesos cuantificados', 'fuera del plan de inversión', 'doce meses, antes de costes', 'No es dinero en el banco', 'Son una parte de las horas anteriores, no se suman a ellas', 'primer año con arranque', 'separado del equivalente anual en régimen', 'arranque gradual de cada fase', 'Sin gasto evitable declarado, el ahorro de caja sigue siendo cero']) assert.ok(content.includes(label), label)
  assert.equal(occurrences(html, 'm17-stat-block'), 0)
  assert.doesNotMatch(html, /m17-summary-warning/)
  for (const id of ['pru', 'pro'] as const) assert.equal(typical.scenarios[id].cashYear1, 0)
})

test('QA redondeo de cifras grandes: típicas a decenas, propias a enteros y subhora no convertida en cero', () => {
  for (const [value, typical, expected] of [[346.4, true, '350'], [104.4, true, '100'], [99.4, true, '99'], [346.4, false, '346'], [37.4, false, '37'], [0, false, '0']] as const) assert.equal(summaryRepetitiveHours(value, typical), expected)
  for (const [value, expected] of [[12.877, '13'], [53.896, '54'], [59.264, '59'], [349.52, '350'], [0.4, '0,4'], [1.4, '1'], [0, '0']] as const) assert.equal(summaryHours(value), expected)
  const own = calculateSavings({ ...createSavingsInput(), processes: [{ taskId: 0, hoursPerMonth: 37.4, information: [], automation: 'mixta' }] })
  const ownHtml = render(<QuickSummary result={own} />)
  assert.equal(stat(statBlocks(ownHtml)[0]), '37 h al mes')
  assert.ok(text(ownHtml).includes(ownWarning))
  assert.doesNotMatch(text(statBlocks(ownHtml)[0]), /unas|ESTIMADO|típico/)
  const fractional = calculateSavings({ ...createSavingsInput(), processes: [{ taskId: 0, hoursPerMonth: 2, information: [], automation: 'mixta' }] })
  const fractionalSummary = savingsQuickSummary(fractional)
  assert.ok(fractionalSummary.hoursMonthly.likely > 0 && fractionalSummary.hoursMonthly.likely < 1)
  assert.match(stat(statBlocks(render(<QuickSummary result={fractional} />))[1]), /\d,\d/)
})

test('QA datos típicos: un solo aviso, sin ubicaciones pendientes por fila ni otro aviso equivalente', () => {
  const html = render(<SavingsResult result={typical} />)
  assert.equal(occurrences(text(html), typicalWarning), 1)
  assert.equal(occurrences(html, 'm17-summary-warning'), 1)
  assert.equal(occurrences(html, typicalNotice), 0)
  assert.doesNotMatch(html, /Ubicación de los datos pendiente|Faltan horas medidas por proceso/)
  const rows = processRows(section(html, 'm17-process-results-title'))
  assert.equal(rows.length, typical.tasks.length)
  for (const row of rows) {
    assert.doesNotMatch(row, /pendiente de confirmar|Preferencia declarada|por decidir/)
    assert.equal(occurrences(row, '<strong>Sin IA:</strong>'), 1)
    assert.equal(occurrences(row, '<strong>Con IA:</strong>'), 1)
  }
})

test('QA procesos propios: uno o dos procesos de inicio, sin inventar un tercero', () => {
  for (const choices of [['mixta'], ['con-ia', 'no-se']] as const) {
    const result = measured([...choices])
    const summary = savingsQuickSummary(result)
    const html = render(<QuickSummary result={result} />)
    const eligible = result.tasks.filter(task => task.selected && task.hoursFreedMonthly > 0)
    assert.equal(summary.startingProcesses.length, Math.min(3, eligible.length))
    assert.equal(occurrences(html, '<li>'), eligible.length)
    assert.doesNotMatch(html, /3 procesos|datos típicos/)
    assert.equal(occurrences(html, typicalNotice), 0)
    assert.equal(occurrences(text(html), ownWarning), 1)
    assert.equal(statBlocks(html).length, 4)
    for (const process of summary.startingProcesses) {
      assert.ok(text(html).includes(process.name))
      assert.ok(eligible.some(task => String(task.id) === String(process.id)))
    }
    assert.match(html, eligible.length === 0 ? /Elegid un proceso para empezar/ : eligible.length === 1 ? /Un proceso por donde empezar/ : /2 procesos por donde empezar/)
  }
})

test('QA tabla: lenguaje directo, encabezados semánticos y data-label móviles conservados', () => {
  const result = measured(['con-ia', 'mixta'])
  const html = render(<ProcessResults result={result} />)
  for (const label of ['Horas que dedicáis', 'Horas que podríais ahorrar', 'Alternativas', 'Prioridad']) {
    assert.ok(html.includes(`<th scope="col">${label}</th>`), label)
    assert.equal(occurrences(html, `data-label="${label}"`), result.tasks.length)
  }
  assert.equal(occurrences(html, 'scope="row"'), result.tasks.length)
  assert.match(html, /<caption/)
  assert.match(html, /Excel · Correo/)
  assert.doesNotMatch(html, /Ubicación|pendiente de confirmar|Preferencia declarada|liberadas|útiles|Valor útil/)
  for (const row of processRows(html)) {
    assert.equal(occurrences(row, '<strong>Sin IA:</strong>'), 1)
    assert.equal(occurrences(row, '<strong>Con IA:</strong>'), 1)
  }
  const typicalRows = processRows(render(<ProcessResults result={typical} />))
  assert.ok(typical.tasks.some(task => task.selected) && typical.tasks.some(task => !task.selected))
  typicalRows.forEach((row, index) => {
    const task = typical.tasks[index]
    assert.ok(text(row).includes(task.selected ? 'Incluido en el plan de inversión' : 'Fuera del plan de inversión; incluido en la oportunidad de tiempo'))
    assert.match(row, new RegExp(`<strong>${decimal(task.hoursFreedMonthly)} h/mes</strong>`))
    assert.ok(text(row).includes(`De ellas, ${decimal(task.hoursUsefulMonthly)} h/mes reaprovechables.`))
  })
  assert.doesNotMatch(html, /Fuera del plan; no se suma al resumen|Incluido en el resumen/)
})

test('QA convencional, IA, mixta y sin preferencia: una alternativa de cada tipo por fila, sin avisos apilados', () => {
  const result = measured(['sin-ia', 'con-ia', 'mixta', 'no-se'])
  const html = render(<SavingsResult result={result} />)
  const table = section(html, 'm17-process-results-title')
  assert.equal(occurrences(html, 'El ahorro sin IA está pendiente de medir; no significa que sea cero.'), 1)
  assert.match(table, /id="m17-conventional-note"/)
  assert.match(table, /no significa que sea cero/)
  const rows = processRows(table)
  for (let index = 0; index < rows.length; index++) {
    const row = rows[index]
    assert.equal(occurrences(row, '<strong>Sin IA:</strong>'), 1)
    assert.equal(occurrences(row, '<strong>Con IA:</strong>'), 1)
    assert.doesNotMatch(row, /Preferencia declarada|por decidir|No se atribuyen|pendiente de medición|no significa|no implica|No se ha cuantificado/i)
    if (result.tasks[index].automation === 'sin-ia') {
      assert.match(row, /data-label="Horas que podríais ahorrar" aria-describedby="m17-conventional-note">Pendiente de medir<\/td>/)
      assert.doesNotMatch(row, /data-label="Horas que podríais ahorrar"[^>]*>0(?:,0)? h/)
    }
  }
  assert.equal(occurrences(html, typicalNotice), 0)
})

test('QA dos convencionales: una sola nota al pie y ninguna cifra cero presentada como imposibilidad', () => {
  const result = measured(['sin-ia', 'sin-ia'])
  const html = render(<ProcessResults result={result} />)
  assert.equal(occurrences(html, 'id="m17-conventional-note"'), 1)
  assert.equal(occurrences(html, 'aria-describedby="m17-conventional-note"'), 2)
  assert.equal(occurrences(html, '>Pendiente de medir</td>'), 2)
  assert.doesNotMatch(html, /no (?:puede|podéis|podríais) ahorrar|ahorro imposible/i)
})

test('QA inventario opcional: no altera ni invade el resumen de procesos', () => {
  const base = createSavingsInput()
  const withPrograms = calculateSavings({ ...base, programs: [{ category: 'CRM', name: 'Contrato sintético', users: 4, monthlyFee: 100, usage: 'bajo' }] })
  assert.equal(render(<QuickSummary result={withPrograms} />), render(<QuickSummary result={typical} />))
  const html = render(<SavingsResult result={withPrograms} />)
  assert.ok(html.indexOf('m17-process-results-title') < html.indexOf('m17-software-result-title'))
  assert.match(html, /Revisión opcional, aparte de los procesos/)
  assert.match(html, /No están incluidos en el ahorro de tiempo, las curvas ni el ahorro de caja confirmado/)
  assert.doesNotMatch(render(<SavingsResult result={typical} />), /id="m17-software-result-title"/)
})

test('QA conserva límites: presupuesto, tiempo distinto de caja y decisión de no invertir', () => {
  const html = render(<SavingsResult result={{ ...typical, belowThreshold: true }} />)
  const detail = render(<SavingsCalculationDetails result={typical} />)
  assert.match(detail, /No es dinero en el banco/)
  for (const label of ['Solo gasto en horas extra o contratación evitada', 'no se suma otra vez', 'Pendiente de presupuesto validado', 'No invertir también es una decisión válida', '2026-11-25']) assert.ok(text(html).includes(label), label)
  const scenario = render(<ScenarioCard scenario={typical.scenarios.pro} budgetKnown={false} />)
  assert.match(scenario, /Tiempo reaprovechable del plan/)
  assert.doesNotMatch(scenario, /Horas que podríais ahorrar/)
  assert.match(scenario, /Valor del tiempo año 1/)
  assert.match(scenario, /Ahorro de caja año 1/)
  assert.doesNotMatch(scenario, /Tiempo útil|h útiles|liberadas|capacidad liberada/)
})

test('QA contrato CSS para 390 px: rangos flexibles, una columna, tabla apilada y foco visible', () => {
  const css = readFileSync(new URL('../components/m17/public.css', import.meta.url), 'utf8')
  assert.match(css, /\.m17-savings-result\{overflow-wrap:anywhere\}/)
  assert.match(css, /\.m17-summary-range\{display:flex;flex-wrap:wrap;/)
  assert.match(css, /\.m17-summary-range>span\{max-width:100%;overflow-wrap:anywhere\}/)
  assert.match(css, /@media\(max-width:700px\)\{\.m17-grid,\.m17-grid-three\{grid-template-columns:minmax\(0,1fr\)\}/)
  assert.match(css, /@media\(max-width:700px\)\{\.m17-responsive-table[^}]*display:block;width:100%!important/)
  assert.match(css, /td\[data-label\]:before\{content:attr\(data-label\)/)
  assert.match(css, /:focus-visible\{outline:3px solid var\(--m17-orange\);outline-offset:4px\}/)
  assert.doesNotMatch(css, /(^|\n)(?:body|html|\*)\s*\{/)
})

test('QA arranque: mes 6, mes 12 y régimen salen del helper para cada sector, no de una promesa universal', () => {
  for (const sector of ['S2', 'S4', 'S6'] as const) {
    const result = calculateSavings({ ...createSavingsInput(), sector })
    const summary = savingsQuickSummary(result)
    const content = text(render(<SavingsCalculationDetails result={result} />))
    assert.ok(content.includes(`Mes 6: ${decimal(summary.hoursMonth6.conservative, 2)} – ${decimal(summary.hoursMonth6.likely, 2)} h al mes.`))
    assert.ok(content.includes(`Mes 12: ${decimal(summary.hoursMonth12.conservative, 2)} – ${decimal(summary.hoursMonth12.likely, 2)} h al mes.`))
    assert.ok(content.includes(`Probable: desde el mes ${decimal(summary.regimeFromMonth.likely, 0)}. Prudente: desde el mes ${decimal(summary.regimeFromMonth.conservative, 0)}.`))
    assert.ok(content.includes('Cada fase arranca por separado'))
    assert.doesNotMatch(content, /en 6[–-]12 meses|doce meses a pleno uso garantizados/i)
  }
})

test('QA cero medido: no inventa horas, procesos de inicio ni un tercero típico', () => {
  const result = calculateSavings({ ...createSavingsInput(), processes: [{ taskId: 0, hoursPerMonth: 0, information: [], automation: 'mixta' }] })
  const summary = savingsQuickSummary(result)
  const html = render(<QuickSummary result={result} />)
  assert.ok(result.tasks.some(task => task.id === 0 && task.hoursMonthly === 0))
  assert.ok(result.tasks.every(task => task.hoursMonthly === 0 && task.hoursFreedMonthly === 0 && task.hoursUsefulMonthly === 0))
  assert.equal(summary.usesTypicalProcesses, false)
  assert.equal(summary.repetitiveHoursMonthly, 0)
  assert.equal(summary.hoursMonthly.conservative, 0)
  assert.equal(summary.hoursMonthly.likely, 0)
  assert.deepEqual(summary.annualRegimeTimeValue, { conservative: 0, likely: 0 })
  assert.deepEqual(summary.annualTimeValue, { conservative: 0, likely: 0 })
  assert.equal(summary.startingProcesses.length, 0)
  assert.equal(occurrences(html, '<li>'), 0)
  assert.equal(statBlocks(html).length, 4)
  assert.equal(stat(statBlocks(html)[0]), '0 h al mes')
  assert.equal(occurrences(html, 'Pendiente de medir'), 3)
  assert.ok(text(html).includes(ownWarning))
  const detail = text(render(<SavingsCalculationDetails result={result} />))
  assert.ok(detail.includes('Se conservan las horas que habéis aportado; no se reactivan valores típicos.'))
  assert.match(html, /Elegid un proceso para empezar/)
  assert.doesNotMatch(html, /datos típicos|ESTIMADO|3 procesos|desde el mes 0/)
})

test('QA fuera del plan: sí aporta a la oportunidad total, nunca se ofrece como proceso de inicio ni cambia las tarjetas financieras', () => {
  const result: ModelResult = { ...typical, tasks: typical.tasks.map(task => ({ ...task, selected: false })) }
  const summary = savingsQuickSummary(result)
  const html = render(<SavingsResult result={result} />)
  assert.ok(summary.hoursMonthly.likely > 0)
  assert.equal(summary.startingProcesses.length, 0)
  assert.match(section(html, 'm17-quick-summary-title'), /Elegid un proceso para empezar/)
  assert.doesNotMatch(section(html, 'm17-quick-summary-title'), /<li>/)
  const rows = processRows(section(html, 'm17-process-results-title'))
  for (const row of rows) assert.ok(text(row).includes('Fuera del plan de inversión; incluido en la oportunidad de tiempo'))
  const scenarioSection = section(html, 'm17-scenarios-title')
  assert.match(scenarioSection, /Solo incluyen los procesos del plan de inversión, no toda la oportunidad/)
  assert.ok(typical.scenarios.pru.netYear1 < 0)
  assert.ok(typical.scenarios.pro.netYear1 < 0)
  for (const id of ['pru', 'pro', 'opt'] as const) {
    const expected = render(<ScenarioCard scenario={typical.scenarios[id]} budgetKnown={typical.budgetKnown} />)
    assert.ok(scenarioSection.includes(expected))
    assert.ok(text(expected).includes(text(euro(typical.scenarios[id].netYear1))))
  }
  assert.match(html, /Índice del plan seleccionado/)
  assert.match(html, /no mide toda la oportunidad de tiempo/)
  assert.doesNotMatch(html, /Índice de oportunidad:/)
})

test('QA convencional: la tarjeta no convierte una medición pendiente en cero ahorro afirmado', () => {
  const result = measured(['sin-ia'])
  const html = render(<QuickSummary result={result} />)
  assert.match(html, /Pendiente de medir/)
  assert.equal(statBlocks(html).length, 4)
  assert.equal(occurrences(html, 'Pendiente de medir'), 3)
  assert.ok(text(html).includes(ownWarning))
  assert.doesNotMatch(text(html), /0 [–y] 0 h|0 € y 0 €|desde el mes 0|Un proceso por donde empezar/)
  assert.equal(occurrences(html, '<li>'), 0)
})

test('QA euros: punto de miles desde cuatro dígitos, también en negativos y sin agrupar menores', () => {
  for (const [value, expected] of [[3376, '3.376 €'], [14119, '14.119 €'], [1000, '1.000 €'], [999, '999 €'], [100, '100 €'], [0, '0 €'], [-3376, '-3.376 €'], [-14119, '-14.119 €'], [-999, '-999 €']] as const) {
    assert.equal(text(euro(value)), expected)
  }
})

test('QA euros: conserva redondeo sin decimales de moneda y no cambia el formato de horas', () => {
  for (const [value, expected] of [[3375.538528933565, '3.376 €'], [14119.196932656894, '14.119 €'], [999.4, '999 €'], [999.6, '1.000 €'], [-3376.25, '-3.376 €'], [12.25, '12 €']] as const) {
    assert.equal(text(euro(value)), expected)
  }
  assert.equal(decimal(3376.25, 2), '3376,25')
  assert.equal(summaryHours(1039.2), '1039')
  assert.equal(summaryHours(0.4), '0,4')
})

test('QA tarjeta real: 3.376 € y 14.119 €, con las otras tres cifras y el modelo intactos', () => {
  const before = structuredClone(typical)
  const blocks = statBlocks(render(<QuickSummary result={typical} />))
  assert.deepEqual(blocks.map(stat), ['350 h al mes', '13 y 54 h al mes', '3.376 € y 14.119 € al año', '59 y 350 h'])
  assert.deepEqual(typical, before)
})
