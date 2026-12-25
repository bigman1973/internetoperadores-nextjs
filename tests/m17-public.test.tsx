import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync, readdirSync } from 'node:fs'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ToolsPage, { metadata as landingMetadata } from '../app/herramientas-gratis/page'
import SavingsPage from '../app/herramientas-gratis/ahorro-ia/page'
import CyberPage from '../app/herramientas-gratis/ciberseguridad/page'
import PaidPage from '../app/herramientas-gratis/diagnostico/page'
import { CyberQuestions, CyberResultSummary } from '../components/m17/CyberWizard'
import { MaturityQuestions, MATURITY_UI } from '../components/m17/MaturityQuestions'
import { OriginalSavingsQuestions, ProcessQuestions, ProgramsAndAdvanced } from '../components/m17/SavingsQuestions'
import SavingsResult, { SavingsCalculationDetails } from '../components/m17/SavingsResult'
import { PaidResult } from '../components/m17/PaidDiagnosticWizard'
import OptionalReview, { retryDelay, sendReview, type ReviewPayload } from '../components/m17/OptionalReview'
import { processCapacityError } from '../components/m17/SavingsWizard'
import { Assumptions, Recommendations, StepProgress, MethodNotice, ReviewOffer, PRIVACY_PATH, ZERO_RISK_PATH, euro } from '../components/m17/PublicParts'
import { CALIBRATION_SOURCES, calculateCyber, calculateSavings, calculatePaidDiagnostic, createSavingsInput, diagnosticReport, CYBER_QUESTIONS, SECTORS, type PaidDiagnosticInput } from '../lib/m17/model'

// SSR y HTTP simulado exclusivamente: no acreditan despliegue, DB, gate HTTP o autorización real.
const render = (element: React.ReactElement) => renderToStaticMarkup(element)
const noop = () => {}
const source = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8')
const input = createSavingsInput()
const result = calculateSavings(input)
const paidInput: PaidDiagnosticInput = { savings: input, maturity: Array(18).fill(null), blockers: Array(4).fill(false), sectorAnswers: [], billing: 'fixed', goal: 'Reducir trabajo repetitivo sin horas extra', maxPaybackMonths: 24, dataTypes: ['public'], humanReview: true, aiPolicy: true, ownerAssigned: true, reversible: true }

function checked(html: string) { return (html.match(/ checked=""/g) ?? []).length }
function htmlInput(html: string, id: string) { return html.match(new RegExp(`<input[^>]*id="${id}"[^>]*>`))?.[0] ?? '' }

test('landing SSR: dos herramientas gratuitas, diagnóstico opcional y ningún muro de correo', () => {
  const html = render(<ToolsPage />)
  assert.match(html, /href="\/herramientas-gratis\/ahorro-ia"/)
  assert.match(html, /href="\/herramientas-gratis\/ciberseguridad"/)
  assert.match(html, /href="\/herramientas-gratis\/diagnostico"/)
  assert.match(html, /100.*IVA/)
  assert.match(html, /60 días/)
  assert.doesNotMatch(html, /<input|<iframe|<img/)
  assert.equal((html.match(/<h1/g) ?? []).length, 1)
  assert.equal(landingMetadata.alternates?.canonical, 'https://internetoperadores.com/herramientas-gratis')
})

test('gate SSR: fuerza dynamic, 404 antes de renderizar y noindex sin tocar rutas existentes', () => {
  const layout = source('app/herramientas-gratis/layout.tsx')
  assert.match(layout, /dynamic = 'force-dynamic'/)
  assert.match(layout, /if \(!m17Enabled\(\)\) notFound\(\)/)
  assert.match(layout, /index: false, follow: false/)
  assert.match(layout, /<Header \/>/)
  assert.match(layout, /<EmpresaFooter \/>/)
  assert.match(layout, /Saltar a la herramienta/)
  for (const page of ['page.tsx', 'ahorro-ia/page.tsx', 'ciberseguridad/page.tsx', 'diagnostico/page.tsx']) assert.match(source(`app/herramientas-gratis/${page}`), /alternates: \{ canonical: 'https:\/\/internetoperadores.com\/herramientas-gratis/)
})

test('las rutas legales son las comprobadas en el repositorio', () => {
  assert.equal(PRIVACY_PATH, '/politica-privacidad')
  assert.equal(ZERO_RISK_PATH, '/cero-riesgos')
  assert.ok(source('app/politica-privacidad/page.js'))
  assert.ok(source('app/cero-riesgos/page.js'))
})

test('ahorro SSR inicial: ocho preguntas originales, España y 10 sectores; no registro', () => {
  const html = render(<SavingsPage />)
  assert.equal(SECTORS.length, 10)
  for (const text of ['¿Dónde está tu empresa?', '¿A qué se dedica principalmente?', 'Personas en la empresa', 'Trabajo repetitivo', 'paquete ofimático', 'Presupuesto del primer año', 'recuperaras horas', '¿Cuándo te gustaría empezar?']) assert.ok(html.includes(text), text)
  for (const sector of SECTORS) assert.ok(html.includes(sector.id))
  assert.match(html, /Copilot Chat/)
  assert.match(html, /Google Workspace/)
  assert.match(html, /Sin presupuesto definido/)
  assert.doesNotMatch(html, /type="email"/)
  assert.equal((html.match(/<h1/g) ?? []).length, 1)
})

test('procesos dinámicos: horas mensuales, datos dispersos, alternativas con y sin IA', () => {
  const measured = { ...input, processes: [{ taskId: 0, hoursPerMonth: 24, information: ['Excel', 'Correo'] as ('Excel' | 'Correo')[], automation: 'mixta' as const }] }
  const html = render(<ProcessQuestions value={measured} onChange={noop} />)
  assert.match(html, /Horas totales del equipo al mes/)
  for (const text of ['Excel', 'Correo', 'Papel', 'Varios programas', 'Programas conectados', 'Automatización sin IA', 'Ayuda de IA', 'Añadir proceso manual', 'Quitar proceso 1']) assert.ok(html.includes(text), text)
  assert.match(html, /solo cuentan tus horas declaradas/)
  assert.equal(checked(html), 2)
  assert.equal(processCapacityError(measured), null)
  assert.match(processCapacityError({ ...measured, employees: 1, processes: [{ ...measured.processes[0], hoursPerMonth: 200 }] })!, /Superan la capacidad/)
})

test('inventario opcional: usuarios, cuota TOTAL mensual, uso; no multiplica cuota en UI', () => {
  const html = render(<ProgramsAndAdvanced value={{ ...input, programs: [{ category: 'CRM', name: 'Programa sintético', users: 5, monthlyFee: 70, usage: 'bajo' }] }} onChange={noop} />)
  assert.match(html, /Inventario de programas \(opcional\)/)
  assert.match(html, /Usuarios del programa/)
  assert.match(html, /Cuota TOTAL mensual/)
  assert.match(html, /Uso real/)
  assert.match(html, /no por usuario/)
  assert.match(html, /Quitar programa 1/)
  assert.match(html, /20 · puedes continuar sin inventario/)
})

test('resultados: procesos primero, 3 escenarios, caja separada, cascada y curva 36', () => {
  const html = render(<SavingsResult result={result} />)
  assert.ok(html.indexOf('Dónde está el trabajo manual') < html.indexOf('Tu resultado, sin mezclar'))
  for (const text of ['Facturas', 'facturas', 'conciliación', 'correo', 'borrador', 'contratos'].slice(1)) assert.ok(html.toLowerCase().includes(text.toLowerCase()), text)
  for (const text of ['Prudente', 'Probable', 'Optimista', 'Ahorro de caja año 1', 'Valor del tiempo año 1', '36 meses', 'Sin IA:', 'Con IA:', 'Prioridad', 'Cascada']) assert.ok(html.includes(text), text)
  assert.match(html, /Pendiente de presupuesto validado/)
  assert.match(html, /2026-11-25/)
  assert.match(html, /no oferta|no presupuesto|no presupuesto vigente/)
  assert.equal((html.match(/<polyline/g) ?? []).length, 3)
  assert.equal((html.match(/<caption/g) ?? []).length, 2)
  assert.doesNotMatch(html, /type="email"/)
})

test('ciber: 15 preguntas, 60 radios, todos explícitos y ninguno marcado por defecto', () => {
  const html = render(<CyberQuestions answers={Array(15).fill('')} onChange={noop} />)
  assert.equal(CYBER_QUESTIONS.length, 15)
  assert.equal((html.match(/type="radio"/g) ?? []).length, 60)
  assert.equal(checked(html), 0)
  assert.equal((html.match(/<legend/g) ?? []).length, 15)
  assert.equal((html.match(/>No lo sé<|\/\/>No lo sé/g) ?? []).length > 0, true)
  for (const question of CYBER_QUESTIONS) assert.ok(html.includes(question.text.replace(/&/g, '&amp;')), question.id)
  const page = render(<CyberPage />)
  assert.match(page, /0 de 15 preguntas respondidas/)
  assert.match(page, /max="15"/)
  assert.doesNotMatch(page, /type="email"/)
})

test('riesgo bajo no promete seguridad y contiene 3 recomendaciones y supuestos visibles', () => {
  const cyber = calculateCyber({ answers: Array(15).fill('si') })
  const html = render(<><CyberResultSummary result={cyber} /><Recommendations steps={cyber.steps} /><Assumptions items={cyber.assumptions} /></>)
  assert.match(html, /riesgo bajo no asegura/i)
  assert.match(html, /ni certifica cumplimiento legal/)
  assert.match(html, /href="\/cero-riesgos"/)
  assert.equal(cyber.steps.length, 3)
  assert.match(html, /Supuestos y límites del cálculo/)
  assert.doesNotMatch(html, /<details/)
})

test('diagnóstico: 6 áreas originales, 18 preguntas sin evaluar, oferta sin cobro', () => {
  assert.equal(MATURITY_UI.length, 6)
  assert.equal(MATURITY_UI.flatMap(area => area.questions).length, 18)
  const html = render(<MaturityQuestions value={Array(18).fill(null)} onChange={noop} />)
  assert.equal((html.match(/<select/g) ?? []).length, 18)
  assert.equal((html.match(/value="" selected=""/g) ?? []).length, 18)
  const page = render(<PaidPage />)
  assert.match(page, /25 minutos/)
  assert.match(page, /30 minutos con David/)
  assert.doesNotMatch(page, /Víctor|Victor|Claude/i)
  assert.match(page, /Un consultor de Internet Operadores revisa tu caso antes de la sesión/)
  assert.match(page, /no contrata ni cobra/)
})

test('diagnóstico borrador: fases, riesgos/datos y cuándo parar; nunca informe revisado', () => {
  const paid = calculatePaidDiagnostic(paidInput)
  const html = render(<PaidResult result={paid} />)
  for (const text of ['Borrador automático', 'pendiente de revisión', 'Hoja de ruta en tres fases', 'Riesgos y datos personales', 'Cómo medir y cuándo parar', 'Madurez en seis áreas']) assert.ok(html.includes(text), text)
  assert.equal(paid.phases.length, 3)
})

test('contacto SSR: opcional, consentimiento expreso sin marcar, honeypot fuera de Tab', () => {
  const html = render(<OptionalReview kind="ahorro" answers={input} startedAt={123} />)
  assert.match(html, /Opcional/)
  assert.match(html, /no es una compra/)
  assert.equal(checked(html), 0)
  assert.match(htmlInput(html, 'm17-consent'), /required=""/)
  assert.match(htmlInput(html, 'm17-contact-email'), /type="email"/)
  assert.match(htmlInput(html, 'm17-contact-company'), /required=""/)
  assert.doesNotMatch(htmlInput(html, 'm17-contact-phone'), /required=""/)
  assert.match(htmlInput(html, 'm17-website'), /tabindex="-1"/)
  assert.match(html, /hidden="" aria-hidden="true"/)
  assert.match(html, /consentimiento|Acepto expresamente/)
  assert.match(html, /No autorizo comunicaciones comerciales/)
  assert.match(html, /type="submit" disabled=""/)
})

test('PDF solo importa renderer al click y no requiere API, datos de contacto ni consentimiento', () => {
  const pdf = source('components/m17/PdfButton.tsx')
  assert.match(pdf, /async function download\(\)/)
  assert.match(pdf, /import\('@\/lib\/m11\/report-pdf'\)/)
  assert.match(pdf, /downloadReportPdf\(diagnosticPdfReport\(result\)/)
  assert.match(pdf, /onClick=\{download\}/)
  assert.doesNotMatch(pdf, /fetch\(|email|consent:|localStorage/)
  const report = diagnosticReport(result, '2026-12-25T09:00:00.000Z')
  assert.ok(report.sections.length > 0)
  assert.equal(report.audience, 'internal')
})

test('progreso accesible: un aria-current step y etiquetas completas', () => {
  const html = render(<StepProgress current={1} labels={['Empresa', 'Procesos', 'Programas']} />)
  assert.equal((html.match(/aria-current="step"/g) ?? []).length, 1)
  assert.match(html, /Paso 2 de 3/)
})

test('todos los módulos UI evitan persistencia, telemetría y assets nuevos', () => {
  const files = readdirSync(new URL('../components/m17/', import.meta.url)).filter(name => /\.tsx?$/.test(name))
  for (const file of files) {
    const text = source(`components/m17/${file}`)
    assert.doesNotMatch(text, /localStorage\.|sessionStorage\.|document\.cookie|sendBeacon\(|gtag\(|metricool\(/, file)
    assert.doesNotMatch(text, /https:\/\/images\.unsplash|<iframe|@import.*fonts|generateText\(|invokeLLM/, file)
  }
  const css = source('components/m17/public.css')
  assert.match(css, /@media\(max-width:700px\)/)
  assert.match(css, /focus-visible/)
  assert.doesNotMatch(css, /(^|\n)(body|html|\*)\s*\{/)
  assert.ok(euro(1234).includes('€'))
})

test('POST simulado: solo respuestas y contacto, sin resultados cliente, ID estable en reintento', async () => {
  const original = globalThis.fetch
  const requests: ReviewPayload[] = []
  const payload: ReviewPayload = { kind: 'ahorro', answers: input, contact: { name: 'Persona Sintética', email: 'sintetico@example.invalid', company: 'Empresa Sintética' }, consent: true, consentVersion: 'm17-2026-12-25', website: '', startedAt: 123, requestId: 'b4902d53-2e30-4274-9d6f-489a8659f687' }
  globalThis.fetch = async (url, init) => {
    assert.equal(url, '/api/public/diagnosticos')
    assert.equal(init?.method, 'POST')
    const body = JSON.parse(String(init?.body)); requests.push(body)
    if (requests.length === 1) throw new Error('Fallo de red sintético')
    return new Response(JSON.stringify({ ok: true, repeated: true }), { status: 200 })
  }
  try {
    await assert.rejects(sendReview(payload), /Fallo de red/)
    assert.deepEqual(await sendReview(payload), { ok: true, repeated: true })
    assert.equal(requests[0].requestId, requests[1].requestId)
    assert.equal(requests[0].consent, true)
    assert.equal(requests[0].consentVersion, 'm17-2026-12-25')
    assert.equal(requests[0].website, '')
    assert.ok(!('score' in requests[0]) && !('result' in requests[0]))
  } finally { globalThis.fetch = original }
})

test('POST simulado: errores y 429 respetan Retry-After sin afirmar éxito', async () => {
  const original = globalThis.fetch
  const payload: ReviewPayload = { kind: 'diagnostico', answers: paidInput, contact: { name: 'Sintético', email: 'test@example.invalid', company: 'Sintética' }, consent: true, consentVersion: 'm17-2026-12-25', website: '', startedAt: 123, requestId: 'b4902d53-2e30-4274-9d6f-489a8659f687' }
  try {
    globalThis.fetch = async () => new Response(JSON.stringify({ error: 'Inténtalo más tarde' }), { status: 429, headers: { 'Retry-After': '12' } })
    await assert.rejects(sendReview(payload), error => error instanceof Error && error.message.includes('12 segundos') && 'retryAfter' in error && error.retryAfter === 12)
    globalThis.fetch = async () => new Response(JSON.stringify({ error: 'Datos no válidos' }), { status: 400 })
    await assert.rejects(sendReview(payload), /Datos no válidos/)
    assert.equal(retryDelay('Fri, 25 Dec 2026 09:01:00 GMT', Date.parse('2026-12-25T09:00:00Z')), 60)
  } finally { globalThis.fetch = original }
})

test('el proceso sin IA aparece primero con horas y prioridad, ahorro pendiente y no cero fingido', () => {
  const conventional = calculateSavings({ ...input, processes: [{ taskId: 0, hoursPerMonth: 30, information: ['Excel'], automation: 'sin-ia' }] })
  const html = render(<SavingsResult result={conventional} />)
  const firstRow = html.match(/<tbody><tr>(.*?)<\/tr>/s)?.[1] ?? ''
  assert.match(firstRow, /30(?:,0)? h\/mes/)
  assert.match(firstRow, /Excel/)
  assert.match(firstRow, /Pendiente de medir/)
  assert.match(firstRow, /aria-describedby="m17-conventional-note"/)
  assert.match(firstRow, /Sin IA:/)
  assert.match(firstRow, /data-label="Prioridad"/)
  assert.doesNotMatch(firstRow, /h liberadas|Valor útil:|Ahorro convencional pendiente de medición|no significa que sea cero/)
  assert.equal(html.split('El ahorro sin IA está pendiente de medir; no significa que sea cero.').length - 1, 1)
})

test('contacto opcional respeta nombre100 y teléfono30 que acepta el servidor', () => {
  const html = render(<OptionalReview kind="ahorro" answers={input} startedAt={Date.now()} />)
  assert.match(htmlInput(html, 'm17-contact-name'), /maxLength="100"/)
  assert.match(htmlInput(html, 'm17-contact-phone'), /maxLength="30"/)
})

test('QA público: aviso superior de dos frases claras, sin nombres privados ni jerga técnica', () => {
  const html = render(<MethodNotice />)
  assert.equal((html.match(/<p>/g) ?? []).length, 2)
  assert.match(html, /Estimación, no garantía/)
  assert.match(html, /No metas datos personales ni contraseñas/)
  assert.doesNotMatch(html, /Víctor|Victor|Claude|Reglas claras|generativa|navegador|modelos/i)
  for (const element of [<SavingsPage />, <CyberPage />, <PaidPage />, <ReviewOffer />, <OptionalReview kind="ciberseguridad" answers={{ answers: Array(15).fill('no-se') }} startedAt={123} />]) assert.doesNotMatch(render(element), /Víctor|Victor|Claude/i)
  assert.match(render(<ReviewOffer />), /Un consultor de Internet Operadores revisa tu caso antes de la sesión/)
  assert.match(render(<OptionalReview kind="ciberseguridad" answers={{ answers: Array(15).fill('no-se') }} startedAt={123} />), /Un consultor de Internet Operadores revisa tu caso antes de la sesión/)
})

test('QA referencias: horas típicas visibles como estimado y horas propias editables sin reemplazarlas', () => {
  const html = render(<ProcessQuestions value={{ ...input, employees: 10 }} onChange={noop} />)
  assert.match(html, /ESTIMADO/)
  assert.match(html, /h\/mes estimadas/)
  assert.match(html, /no horas medidas/)
  assert.match(html, /introduce tus horas mensuales/)
  const measured = render(<ProcessQuestions value={{ ...input, processes: [{ taskId: 0, hoursPerMonth: 37, information: ['Excel'], automation: 'mixta' }] }} onChange={noop} />)
  assert.match(htmlInput(measured, 'm17-hours-0'), /value="37"/)
})

test('QA cálculo: detalle plegado por defecto con cifras y tres fuentes completas y seguras, sin afirmar visibilidad SSR', () => {
  const detail = render(<SavingsCalculationDetails result={result} />)
  const html = render(<Assumptions items={result.assumptions} title="Cómo calculamos" sources={CALIBRATION_SOURCES} collapsed><SavingsCalculationDetails result={result} /></Assumptions>)
  assert.equal((html.match(/<details\b/g) ?? []).length, 1)
  const opening = html.match(/^<details\b[^>]*>/)?.[0] ?? ''
  assert.match(opening, /id="m17-calculation-details"/)
  assert.doesNotMatch(opening, /\bopen(?:=|\s|>)/)
  assert.match(html, /<summary[^>]*><h2 id="m17-assumptions-title">Cómo calculamos<\/h2><\/summary>/)
  assert.ok(html.includes(detail), 'El contenido numérico permanece en el DOM del detalle plegado; SSR no acredita que sea visible')
  assert.ok(html.indexOf('</summary>') < html.indexOf('m17-calculation-breakdown'))
  assert.ok(html.indexOf('m17-calculation-breakdown') < html.indexOf('Fuentes y alcance'))
  assert.equal(CALIBRATION_SOURCES.length, 3)
  assert.match(html, /Cómo calculamos/)
  assert.match(html, /20 % de trabajo repetitivo no es una media española validada/)
  assert.match(html, /Tus horas medidas sustituyen los datos típicos/)
  assert.match(html, /no coeficientes de ahorro por sector/)
  assert.match(html, /automatización sin IA queda pendiente de medir/)
  assert.equal((html.match(/target="_blank" rel="noopener noreferrer"/g) ?? []).length, CALIBRATION_SOURCES.length)
  for (const item of CALIBRATION_SOURCES) {
    assert.ok(String(item.source).startsWith('https://'))
    assert.ok(html.includes(render(<a className="m17-link" href={String(item.source)} target="_blank" rel="noopener noreferrer">{item.title}</a>)))
    assert.ok(html.includes(render(<p className="m17-help">Referencia: {item.asOf}. {item.note}</p>)))
  }
  for (const assumption of result.assumptions) assert.ok(html.includes(render(<li>{assumption}</li>)), assumption)
  for (const [file, childResult] of [['SavingsWizard.tsx', 'result'], ['PaidDiagnosticWizard.tsx', 'result.savings']] as const) {
    const wizard = source(`components/m17/${file}`)
    assert.match(wizard, /<Assumptions items=\{result\.assumptions\} title="Cómo calculamos" sources=\{CALIBRATION_SOURCES\} collapsed>/)
    assert.ok(wizard.includes(`<SavingsCalculationDetails result={${childResult}} /></Assumptions>`), file)
  }
  const expandedDefault = render(<Assumptions items={result.assumptions} title="Cómo calculamos" sources={CALIBRATION_SOURCES} />)
  assert.match(expandedDefault, /^<section/)
  assert.doesNotMatch(expandedDefault, /<details/)
  const cyber = calculateCyber({ answers: Array(15).fill('si') })
  const cyberAssumptions = render(<Assumptions items={cyber.assumptions} />)
  assert.match(cyberAssumptions, /Supuestos y límites del cálculo/)
  assert.doesNotMatch(cyberAssumptions, /<details|m17-calculation-details/)
  assert.doesNotMatch(cyberAssumptions, /Fuentes y alcance|media española|target="_blank"/)
  assert.doesNotMatch(source('components/m17/CyberWizard.tsx'), /CALIBRATION_SOURCES|sources=/)
})
