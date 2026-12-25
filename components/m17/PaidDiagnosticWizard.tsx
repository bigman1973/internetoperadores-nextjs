'use client'

import { useEffect, useRef, useState, type FormEvent } from 'react'
import { CALIBRATION_SOURCES, calculatePaidDiagnostic, createSavingsInput, paidDiagnosticSchema, PAID_BLOCKERS, PAID_SECTOR_QUESTIONS, type PaidDiagnosticInput, type PaidDiagnosticResult, type SavingsInput } from '@/lib/m17/model'
import { Assumptions, IoStory, MethodNotice, Recommendations, StepProgress, decimal } from './PublicParts'
import { OriginalSavingsQuestions, ProcessQuestions, ProgramsAndAdvanced } from './SavingsQuestions'
import { MaturityQuestions } from './MaturityQuestions'
import SavingsResult, { SavingsCalculationDetails } from './SavingsResult'
import { processCapacityError } from './SavingsWizard'
import OptionalReview from './OptionalReview'
import PdfButton from './PdfButton'

const LABELS = ['Empresa', 'Procesos', 'Herramientas', 'Madurez', 'Sector y objetivo', 'Datos y control']
const DATA: { id: PaidDiagnosticInput['dataTypes'][number]; label: string }[] = [
  { id: 'public', label: 'Información pública' }, { id: 'customer', label: 'Datos de clientes (solo tipo, sin identidades)' }, { id: 'financial', label: 'Datos financieros' },
  { id: 'health', label: 'Salud' }, { id: 'minors', label: 'Menores' }, { id: 'other-sensitive', label: 'Otros datos sensibles' }, { id: 'unknown', label: 'No lo sé' },
]
const CONTROLS = [
  { id: 'humanReview', text: '¿Una persona puede revisar todos los resultados relevantes antes de usarlos?' },
  { id: 'aiPolicy', text: '¿Existe una política de uso de IA y de información que no se debe introducir?' },
  { id: 'ownerAssigned', text: '¿Hay una persona responsable del proceso, sin indicar aquí su identidad?' },
  { id: 'reversible', text: '¿Se puede parar, recuperar una copia y volver al trabajo manual?' },
] as const

function createDraft(): PaidDiagnosticInput {
  return { savings: createSavingsInput(), maturity: Array(18).fill(null), blockers: Array(4).fill(false), sectorAnswers: [], billing: 'fixed', goal: '', maxPaybackMonths: 24, dataTypes: [], humanReview: false, aiPolicy: false, ownerAssigned: false, reversible: false }
}

export function PaidResult({ result }: { result: PaidDiagnosticResult }) {
  return <div className="m17-stack">
    <section className="m17-card"><p className="m17-eyebrow">Borrador automático · sin cobro · pendiente de revisión</p><h2>Tu punto de partida para el diagnóstico</h2><p>{result.summary}</p><p className="m17-note">No es un informe revisado ni una aprobación para implantar. Un consultor de Internet Operadores revisa tu caso antes de la sesión. David te lo presenta en una sesión de 30 minutos. El informe no se envía automáticamente.</p></section>
    <SavingsResult result={result.savings} />
    <section className="m17-card"><h2>Madurez en seis áreas</h2><p>{result.maturity.complete ? `Índice de madurez: ${decimal(result.maturity.score, 0)} / 100.` : 'Evaluación incompleta: el modelo utiliza una referencia neutral, no una puntuación demostrada.'} {result.maturity.band}</p><div className="m17-grid-three">{result.maturity.dimensions.map(dimension => <article className="m17-row-card" key={dimension.id}><h3>{dimension.name}</h3><p>{dimension.score == null ? 'Sin evaluar' : `${decimal(dimension.score, 0)} / 100`} · {dimension.answered} respuestas</p><p className="m17-small">{dimension.recommendation}</p></article>)}</div></section>
    <section className="m17-card"><h2>Hoja de ruta en tres fases</h2><div className="m17-stack">{result.phases.map(phase => <article className="m17-row-card" key={phase.phase}><p className="m17-eyebrow">Fase {phase.phase}</p><h3>{phase.title}</h3><ul className="m17-list">{phase.actions.map((action, index) => <li key={index}>{action}</li>)}</ul></article>)}</div></section>
    <section className="m17-grid"><article className="m17-card"><h2>Riesgos y datos personales</h2><ul className="m17-list">{result.risks.map((risk, index) => <li key={index}>{risk}</li>)}</ul></article><article className="m17-card"><h2>Cómo medir y cuándo parar</h2><ul className="m17-list">{result.stopCriteria.map((criterion, index) => <li key={index}>{criterion}</li>)}</ul></article></section>
    {result.missingData.length > 0 && <section className="m17-card"><h2>Pendiente de confirmar con David</h2><ul className="m17-list">{result.missingData.map((item, index) => <li key={index}>{item}</li>)}</ul></section>}
  </div>
}

export default function PaidDiagnosticWizard() {
  const [draft, setDraft] = useState<PaidDiagnosticInput>(createDraft)
  const [step, setStep] = useState(0)
  const [blockerAnswers, setBlockerAnswers] = useState<string[]>(Array(4).fill(''))
  const [controlAnswers, setControlAnswers] = useState<string[]>(Array(4).fill(''))
  const [result, setResult] = useState<PaidDiagnosticResult | null>(null)
  const [submitted, setSubmitted] = useState<PaidDiagnosticInput | null>(null)
  const [error, setError] = useState('')
  const startedAt = useRef(0)
  const title = useRef<HTMLHeadingElement>(null)
  const shouldFocus = useRef(false)
  useEffect(() => { startedAt.current = Date.now() }, [])
  useEffect(() => { if (shouldFocus.current) title.current?.focus(); shouldFocus.current = false }, [step, result])
  function change(patch: Partial<PaidDiagnosticInput>) { setDraft(previous => ({ ...previous, ...patch })); setResult(null); setSubmitted(null); setError('') }
  function savings(value: SavingsInput) { change({ savings: value, ...(value.sector !== draft.savings.sector ? { sectorAnswers: [] } : {}) }) }
  function move(next: number) { shouldFocus.current = true; setStep(next); setError('') }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (step === 0 && draft.savings.timeDestinations.length === 0) { setError('Indica el destino del tiempo. Puedes elegir «No lo sé».'); return }
    if (step === 1) { const capacity = processCapacityError(draft.savings); if (capacity) { setError(capacity); return } }
    if (step < LABELS.length - 1) { move(step + 1); return }
    if (blockerAnswers.some(answer => !answer) || controlAnswers.some(answer => !answer)) { setError('Responde explícitamente las cuatro condiciones de bloqueo y las cuatro medidas de control.'); return }
    if (draft.dataTypes.length === 0) { setError('Indica al menos un tipo de datos. Si no puedes confirmarlo, elige «No lo sé».'); return }
    const parsed = paidDiagnosticSchema.safeParse(draft)
    if (!parsed.success) { setError(`Revisa el cuestionario: ${parsed.error.issues.map(issue => issue.message).join(' · ')}`); return }
    try { setSubmitted(parsed.data); setResult(calculatePaidDiagnostic(parsed.data)); shouldFocus.current = true; setError('') }
    catch { setError('No se ha podido generar el borrador. Revisa las horas y las respuestas; no se ha enviado ninguna información.') }
  }
  const sectorQuestions = PAID_SECTOR_QUESTIONS[draft.savings.sector] ?? []
  return <div className="m17-stack">
    <section className="m17-card m17-dark"><p className="m17-eyebrow">Diagnóstico · revisión opcional</p><h2>100 € + IVA · descontables si contratas en 60 días</h2><p>Cuestionario de unos 25 minutos, plan en tres fases y sesión de 30 minutos con David. Un consultor de Internet Operadores revisa tu caso antes de la sesión. Generar este borrador y descargarlo es gratis: solicitar la revisión no contrata ni cobra el diagnóstico.</p></section>
    {!result && <MethodNotice />}
    {result && submitted ? <>
      <div className="m17-result-header"><h2 className="m17-focus-title" ref={title} tabIndex={-1}>Borrador preparado, sin enviar</h2><button type="button" className="m17-button m17-secondary" onClick={() => { setResult(null); setSubmitted(null); move(0) }}>Editar respuestas</button></div>
      <PaidResult result={result} /><Assumptions items={result.assumptions} title="Cómo calculamos" sources={CALIBRATION_SOURCES} collapsed><SavingsCalculationDetails result={result.savings} /></Assumptions><Recommendations steps={result.steps} /><PdfButton result={result} />
      <OptionalReview kind="diagnostico" answers={submitted} startedAt={startedAt.current} detailed /><IoStory />
    </> : <section className="m17-card">
      <StepProgress current={step} labels={LABELS} /><h2 className="m17-focus-title" ref={title} tabIndex={-1}>{LABELS[step]}</h2><p className="m17-help">Paso {step + 1} de {LABELS.length} · avance solo en memoria de esta página; no se guarda al salir.</p>
      <form className="m17-form" onSubmit={submit}>
        {step === 0 && <OriginalSavingsQuestions value={draft.savings} onChange={savings} />}
        {step === 1 && <ProcessQuestions value={draft.savings} onChange={savings} />}
        {step === 2 && <ProgramsAndAdvanced value={draft.savings} onChange={savings} />}
        {step === 3 && <MaturityQuestions value={draft.maturity} onChange={value => change({ maturity: value })} />}
        {step === 4 && <div className="m17-stack">
          <div className="m17-field"><label htmlFor="m17-billing">¿Cómo cobráis a los clientes?</label><select className="m17-input" id="m17-billing" value={draft.billing} onChange={event => change({ billing: event.target.value as PaidDiagnosticInput['billing'] })}><option value="fixed">Cuota fija o iguala</option><option value="hourly">Por hora</option><option value="project">Por proyecto o asunto</option><option value="commission">Por venta o comisión</option><option value="mixed">Mixto</option></select><p className="m17-help">Si facturas por hora, liberar tiempo puede reducir ingresos: no se cuenta automáticamente como ahorro.</p></div>
          <div className="m17-field"><label htmlFor="m17-goal">¿Qué resultado medible quieres conseguir?</label><textarea className="m17-input" id="m17-goal" rows={3} required maxLength={1000} placeholder="Ej.: cerrar el trimestre sin horas extra. No incluyas identidades ni información confidencial." value={draft.goal} onChange={event => change({ goal: event.target.value })} /></div>
          <div className="m17-field"><label htmlFor="m17-max-payback">Plazo máximo deseado para recuperar la inversión</label><select className="m17-input" id="m17-max-payback" value={draft.maxPaybackMonths} onChange={event => change({ maxPaybackMonths: Number(event.target.value) as PaidDiagnosticInput['maxPaybackMonths'] })}>{[6, 12, 18, 24, 36].map(months => <option key={months} value={months}>{months} meses</option>)}</select><p className="m17-help">Es un objetivo, no una promesa de recuperación.</p></div>
          <h3>Preguntas propias de tu sector</h3><p className="m17-note">Solo volúmenes, tiempos y descripciones anonimizadas. Puedes dejar una respuesta pendiente; no introduzcas documentos, nombres de clientes, claves ni historiales.</p>
          {sectorQuestions.map(question => <div className="m17-field" key={question.id}><label htmlFor={`m17-sector-${question.id}`}>{question.text}</label><textarea className="m17-input" id={`m17-sector-${question.id}`} rows={3} maxLength={1000} value={draft.sectorAnswers.find(answer => answer.id === question.id)?.answer ?? ''} onChange={event => change({ sectorAnswers: [...draft.sectorAnswers.filter(answer => answer.id !== question.id), ...(event.target.value.trim() ? [{ id: question.id, answer: event.target.value }] : [])] })} /><p className="m17-help">{question.type} · {question.use}</p></div>)}
        </div>}
        {step === 5 && <div className="m17-stack">
          <fieldset className="m17-fieldset"><legend>¿Qué tipos de datos tocarían los procesos?</legend><div className="m17-choices">{DATA.map(item => <label className="m17-choice" key={item.id}><input type="checkbox" checked={draft.dataTypes.includes(item.id)} onChange={event => change({ dataTypes: event.target.checked ? [...draft.dataTypes, item.id] : draft.dataTypes.filter(value => value !== item.id) })} />{item.label}</label>)}</div><p className="m17-help">Solo identificamos la categoría, nunca el contenido. No implica autorización legal para tratarla.</p></fieldset>
          <h3>Condiciones que pueden impedir el despliegue</h3>
          {PAID_BLOCKERS.map((blocker, index) => <fieldset key={blocker} className="m17-fieldset m17-question"><legend>¿Existe esta situación? {blocker}</legend><div className="m17-choices">{[{ value: 'yes', text: 'Sí, existe' }, { value: 'no', text: 'No' }].map(option => <label className="m17-choice" key={option.value}><input type="radio" required name={`m17-blocker-${index}`} value={option.value} checked={blockerAnswers[index] === option.value} onChange={() => { setBlockerAnswers(previous => previous.map((value, i) => i === index ? option.value : value)); change({ blockers: draft.blockers.map((value, i) => i === index ? option.value === 'yes' : value) }) }} />{option.text}</label>)}</div></fieldset>)}
          <h3>Supervisión y reversibilidad</h3>
          {CONTROLS.map((control, index) => <fieldset className="m17-fieldset m17-question" key={control.id}><legend>{control.text}</legend><div className="m17-choices">{[{ value: 'yes', text: 'Sí' }, { value: 'no', text: 'No por ahora' }].map(option => <label className="m17-choice" key={option.value}><input type="radio" required name={`m17-control-${control.id}`} value={option.value} checked={controlAnswers[index] === option.value} onChange={() => { setControlAnswers(previous => previous.map((value, i) => i === index ? option.value : value)); change({ [control.id]: option.value === 'yes' }) }} />{option.text}</label>)}</div></fieldset>)}
        </div>}
        {error && <p className="m17-error" role="alert">{error}</p>}
        <div className="m17-nav">{step > 0 ? <button type="button" className="m17-button m17-secondary" onClick={() => move(step - 1)}>Anterior</button> : <span className="m17-help">Sin datos de contacto</span>}<button type="submit" className="m17-button">{step < LABELS.length - 1 ? 'Siguiente' : 'Generar mi borrador sin enviar'}</button></div>
      </form>
    </section>}
  </div>
}
