import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import SavingsResult, { ProcessResults, QuickSummary, ScenarioCard } from '../components/m17/SavingsResult'
import { decimal, euro } from '../components/m17/PublicParts'
import { calculateSavings, createSavingsInput, savingsQuickSummary, type SavingsInput, type SavingsResult as ModelResult } from '../lib/m17/model'

// Render SSR y contrato de CSS local. No inicia Next ni usa APIs, DB o servicios externos.
// La comprobación geométrica real a 390 px corresponde al harness de navegador.
const render = (element: React.ReactElement) => renderToStaticMarkup(element)
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
const typicalNotice = 'Ejemplo con datos típicos de tu sector; añade tus procesos para afinar'
const typical = calculateSavings(createSavingsInput())
const section = (html: string, id: string) => html.match(new RegExp(`<section[^>]*aria-labelledby="${id}"[^>]*>(.*?)<\\/section>`, 's'))?.[1] ?? ''
const processRows = (html: string) => (html.match(/<tbody>(.*?)<\/tbody>/s)?.[1] ?? '').match(/<tr>.*?<\/tr>/gs) ?? []
const occurrences = (html: string, needle: string) => html.split(needle).length - 1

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

test('QA resumen: rango mensual aprovechable y valor anual del año 1, no cuotas ni caja', () => {
  const html = render(<QuickSummary result={typical} />)
  const content = text(html)
  const summary = savingsQuickSummary(typical)
  assert.ok(content.includes(`${decimal(summary.hoursMonthly.conservative)} – ${decimal(summary.hoursMonthly.likely)} h/mes`))
  assert.ok(content.includes(text(`${euro(summary.annualTimeValue.conservative)} – ${euro(summary.annualTimeValue.likely)}`)))
  for (const label of ['Horas que podríais ahorrar', 'Valor del tiempo · primer año', 'prudente al probable', 'Euros al año', 'arranque gradual', 'Primer paso', 'no es dinero en el banco']) assert.ok(content.includes(label), label)
  assert.ok(content.includes(text(summary.firstStep)))
  assert.doesNotMatch(content, /cuotas|software|ahorro de caja|caja ·|inversión|ROI/i)
  assert.equal(occurrences(html, '<li>'), summary.startingProcesses.length)
  assert.ok(summary.startingProcesses.length <= 3)
})

test('QA datos típicos: un solo aviso, sin ubicaciones pendientes por fila ni otro aviso equivalente', () => {
  const html = render(<SavingsResult result={typical} />)
  assert.equal(occurrences(html, typicalNotice), 1)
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
    assert.equal(occurrences(html, '<li>'), choices.length)
    assert.doesNotMatch(html, /3 procesos|datos típicos/)
    assert.equal(occurrences(html, typicalNotice), 0)
    for (const process of summary.startingProcesses) assert.ok(text(html).includes(process.name))
    assert.match(html, choices.length === 1 ? /Un proceso por donde empezar/ : /2 procesos por donde empezar/)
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
  typicalRows.forEach((row, index) => assert.ok(text(row).includes(typical.tasks[index].selected ? 'Incluido en el resumen' : 'Fuera del plan; no se suma al resumen')))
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
  for (const label of ['no es dinero en el banco', 'Solo gasto en horas extra o contratación evitada', 'no se suma otra vez', 'Pendiente de presupuesto validado', 'No invertir también es una decisión válida', '2026-11-25']) assert.ok(text(html).includes(label), label)
  const scenario = render(<ScenarioCard scenario={typical.scenarios.pro} budgetKnown={false} />)
  assert.match(scenario, /Horas que podríais ahorrar/)
  assert.match(scenario, /Valor del tiempo año 1/)
  assert.match(scenario, /Ahorro de caja año 1/)
  assert.doesNotMatch(scenario, /Tiempo útil|h útiles|liberadas|capacidad liberada/)
})

test('QA contrato CSS para 390 px: rangos flexibles, una columna, tabla apilada y foco visible', () => {
  const css = readFileSync(new URL('../components/m17/public.css', import.meta.url), 'utf8')
  assert.match(css, /\.m17-savings-result\{overflow-wrap:anywhere\}/)
  assert.match(css, /\.m17-summary-range\{display:flex;flex-wrap:wrap;/)
  assert.match(css, /\.m17-summary-range>span\{max-width:100%\}/)
  assert.match(css, /@media\(max-width:700px\)\{\.m17-grid,\.m17-grid-three\{grid-template-columns:minmax\(0,1fr\)\}/)
  assert.match(css, /@media\(max-width:700px\)\{\.m17-responsive-table[^}]*display:block;width:100%!important/)
  assert.match(css, /td\[data-label\]:before\{content:attr\(data-label\)/)
  assert.match(css, /:focus-visible\{outline:3px solid var\(--m17-orange\);outline-offset:4px\}/)
  assert.doesNotMatch(css, /(^|\n)(?:body|html|\*)\s*\{/)
})
