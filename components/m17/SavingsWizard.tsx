'use client'

import { useEffect, useRef, useState, type FormEvent } from 'react'
import { CALIBRATION_SOURCES, calculateSavings, createSavingsInput, savingSchema, type SavingsInput, type SavingsResult as SavingsModelResult } from '@/lib/m17/model'
import { Assumptions, IoStory, MethodNotice, Recommendations, ReviewOffer, StepProgress } from './PublicParts'
import { OriginalSavingsQuestions, ProcessQuestions, ProgramsAndAdvanced } from './SavingsQuestions'
import SavingsResult, { SavingsCalculationDetails } from './SavingsResult'
import OptionalReview from './OptionalReview'
import PdfButton from './PdfButton'

const LABELS = ['Tu empresa en 8 preguntas', 'Procesos y datos dispersos', 'Programas y ajustes']

export function processCapacityError(input: SavingsInput): string | null {
  const total = input.processes.reduce((sum, process) => sum + process.hoursPerMonth, 0)
  const capacity = input.employees * 40 * 4.33
  if (total > capacity) return `Has declarado ${new Intl.NumberFormat('es-ES', { maximumFractionDigits: 1 }).format(total)} horas al mes. Superan la capacidad de ${input.employees} personas (40 horas semanales × 4,33 semanas). Revisa que no estés contando el mismo tiempo en varios procesos.`
  return null
}

export default function SavingsWizard() {
  const [draft, setDraft] = useState<SavingsInput>(() => createSavingsInput())
  const [step, setStep] = useState(0)
  const [result, setResult] = useState<SavingsModelResult | null>(null)
  const [input, setInput] = useState<SavingsInput | null>(null)
  const [error, setError] = useState('')
  const title = useRef<HTMLHeadingElement>(null)
  const shouldFocus = useRef(false)
  const startedAt = useRef(0)
  useEffect(() => { startedAt.current = Date.now() }, [])
  useEffect(() => { if (shouldFocus.current) title.current?.focus(); shouldFocus.current = false }, [step, result])
  const change = (value: SavingsInput) => { setDraft(value); setResult(null); setInput(null); setError('') }
  const move = (next: number) => { setError(''); shouldFocus.current = true; setStep(next) }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (step === 0 && draft.timeDestinations.length === 0) { setError('Indica al menos un destino para las horas; «No lo sé» también es válido.'); return }
    if (step === 1) { const capacity = processCapacityError(draft); if (capacity) { setError(capacity); return } }
    if (step < 2) { move(step + 1); return }
    const parsed = savingSchema.safeParse(draft)
    if (!parsed.success) { setError(`Revisa las respuestas antes de calcular: ${parsed.error.issues.map(issue => issue.message).join(' · ')}`); return }
    try { setInput(parsed.data); setResult(calculateSavings(parsed.data)); shouldFocus.current = true; setError('') }
    catch { setError('No se ha podido calcular. Revisa las horas de los procesos y los importes; no se ha enviado ninguna información.') }
  }
  return <div className="m17-stack">
    {!result && <MethodNotice />}
    {result && input ? <>
      <div className="m17-result-header"><h2 className="m17-focus-title" ref={title} tabIndex={-1}>Tu estimación está lista</h2><button type="button" className="m17-button m17-secondary" onClick={() => { setResult(null); setInput(null); move(0) }}>Editar respuestas</button></div>
      <SavingsResult result={result} /><Assumptions items={result.assumptions} title="Cómo calculamos" sources={CALIBRATION_SOURCES} collapsed><SavingsCalculationDetails result={result} /></Assumptions><Recommendations steps={result.steps} /><PdfButton result={result} />
      <ReviewOffer /><OptionalReview kind="ahorro" answers={input} startedAt={startedAt.current} /><IoStory />
    </> : <section className="m17-card">
      <StepProgress current={step} labels={LABELS} /><h2 className="m17-focus-title" ref={title} tabIndex={-1}>{LABELS[step]}</h2>
      <form className="m17-form" onSubmit={submit}>
        {step === 0 ? <OriginalSavingsQuestions value={draft} onChange={change} /> : step === 1 ? <ProcessQuestions value={draft} onChange={change} /> : <ProgramsAndAdvanced value={draft} onChange={change} />}
        {error && <p role="alert" className="m17-error">{error}</p>}
        <div className="m17-nav">{step > 0 ? <button className="m17-button m17-secondary" type="button" onClick={() => move(step - 1)}>Anterior</button> : <p className="m17-help">Sin registro ni datos de contacto</p>}<button className="m17-button" type="submit">{step < 2 ? 'Siguiente' : 'Ver mi estimación gratis'}</button></div>
      </form>
    </section>}
  </div>
}
