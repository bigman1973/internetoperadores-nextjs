'use client'

import { useEffect, useRef, useState, type FormEvent } from 'react'
import Link from 'next/link'
import { CYBER_QUESTIONS, calculateCyber, cyberSchema, type CyberInput, type CyberResult } from '@/lib/m17/model'
import { Assumptions, MethodNotice, Recommendations, StepProgress, ZERO_RISK_PATH, decimal } from './PublicParts'
import OptionalReview from './OptionalReview'
import PdfButton from './PdfButton'

type Answer = CyberInput['answers'][number]
const OPTIONS: { value: Answer; label: string }[] = [{ value: 'si', label: 'Sí' }, { value: 'parcial', label: 'Parcialmente' }, { value: 'no', label: 'No' }, { value: 'no-se', label: 'No lo sé' }]
const LABELS = ['Copias y acceso', 'Equipos y trabajo', 'Gestión y continuidad']
const RISK: Record<string, string> = { bajo: 'Bajo', medio: 'Medio', alto: 'Alto', critico: 'Crítico' }

export function CyberQuestions({ answers, onChange, start = 0, end = 15 }: { answers: (Answer | '')[]; onChange: (index: number, value: Answer) => void; start?: number; end?: number }) {
  return <>{CYBER_QUESTIONS.slice(start, end).map((question, offset) => {
    const index = start + offset
    return <fieldset key={question.id} className="m17-fieldset m17-question" aria-describedby={`m17-cyber-help-${index}`}>
      <legend><span className="m17-question-category">{question.category}</span>{index + 1}. {question.text}</legend>
      <div className="m17-choices">{OPTIONS.map(option => <label className="m17-choice" key={option.value}>
        <input type="radio" name={`cyber-${question.id}`} value={option.value} checked={answers[index] === option.value} required onChange={() => onChange(index, option.value)} />{option.label}
      </label>)}</div>
      <p className="m17-help" id={`m17-cyber-help-${index}`}>Elige una respuesta. Si no puedes confirmarlo, marca «No lo sé».</p>
    </fieldset>
  })}</>
}

export function CyberResultSummary({ result }: { result: CyberResult }) {
  return <section className="m17-card" aria-labelledby="m17-cyber-result-title">
    <p className="m17-eyebrow">Orientación por reglas · no es una auditoría</p>
    <h2 id="m17-cyber-result-title">Tu punto de partida en ciberseguridad</h2>
    <p className="m17-stat">Riesgo {RISK[result.risk] ?? result.risk}</p>
    <p><strong>{decimal(result.score, 0)} / 100</strong> de riesgo orientativo: una puntuación mayor indica mayor riesgo.</p>
    <p>{result.summary}</p>
    <p className="m17-note">Un riesgo bajo no asegura que tu empresa esté protegida. Este test no inspecciona tus sistemas ni certifica cumplimiento legal.</p>
    <Link href={ZERO_RISK_PATH} className="m17-link">Conocer el Informe Cero Riesgos</Link>
  </section>
}

export default function CyberWizard() {
  const [answers, setAnswers] = useState<(Answer | '')[]>(() => Array(15).fill(''))
  const [step, setStep] = useState(0)
  const [result, setResult] = useState<CyberResult | null>(null)
  const [input, setInput] = useState<CyberInput | null>(null)
  const [error, setError] = useState('')
  const startedAt = useRef(0)
  const title = useRef<HTMLHeadingElement>(null)
  const shouldFocus = useRef(false)
  useEffect(() => { startedAt.current = Date.now() }, [])
  useEffect(() => { if (shouldFocus.current) title.current?.focus(); shouldFocus.current = false }, [step, result])
  const answered = answers.filter(Boolean).length
  function move(next: number) { setError(''); shouldFocus.current = true; setStep(next) }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (answers.slice(step * 5, step * 5 + 5).some(answer => !answer)) { setError('Responde las cinco preguntas de este paso. «No lo sé» es una respuesta válida.'); return }
    if (step < 2) { move(step + 1); return }
    const parsed = cyberSchema.safeParse({ answers })
    if (!parsed.success) { setError('Debes responder explícitamente las 15 preguntas. Revisa los pasos anteriores.'); return }
    try { setInput(parsed.data); setResult(calculateCyber(parsed.data)); shouldFocus.current = true; setError('') }
    catch { setError('No se ha podido calcular el resultado. Revisa las 15 respuestas e inténtalo de nuevo.') }
  }
  return <div className="m17-stack">
    <MethodNotice />
    {result && input ? <div className="m17-stack">
      <div className="m17-result-header"><h2 ref={title} tabIndex={-1} className="m17-focus-title">Tu resultado está listo</h2><button type="button" className="m17-button m17-secondary" onClick={() => { setResult(null); setInput(null); move(0) }}>Editar respuestas</button></div>
      <CyberResultSummary result={result} />
      <Assumptions items={result.assumptions} /><Recommendations steps={result.steps} /><PdfButton result={result} />
      <OptionalReview kind="ciberseguridad" answers={input} startedAt={startedAt.current} />
    </div> : <section className="m17-card">
      <StepProgress current={step} labels={LABELS} />
      <h2 ref={title} tabIndex={-1} className="m17-focus-title">{LABELS[step]}</h2>
      <div className="m17-progress"><label htmlFor="m17-cyber-progress">{answered} de 15 preguntas respondidas</label><progress id="m17-cyber-progress" value={answered} max={15} /></div>
      <form className="m17-form" onSubmit={submit}>
        <CyberQuestions answers={answers} start={step * 5} end={step * 5 + 5} onChange={(index, value) => { setAnswers(previous => previous.map((answer, i) => i === index ? value : answer)); setError('') }} />
        {error && <p className="m17-error" role="alert">{error}</p>}
        <div className="m17-nav">{step > 0 ? <button className="m17-button m17-secondary" type="button" onClick={() => move(step - 1)}>Anterior</button> : <span className="m17-help">Sin respuestas premarcadas</span>}<button type="submit" className="m17-button">{step < 2 ? 'Siguiente' : 'Ver mis 3 recomendaciones'}</button></div>
      </form>
    </section>}
  </div>
}
