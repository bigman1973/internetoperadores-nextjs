import { MATURITY_DIMENSIONS } from '@/lib/m17/model'

// El modelo conserva los textos de questions.dims del prototipo original.
export const MATURITY_UI = MATURITY_DIMENSIONS.map(dimension => ({ name: dimension.name, questions: dimension.questions.map(question => question.text) }))

export function MaturityQuestions({ value, onChange }: { value: (number | null)[]; onChange: (value: (number | null)[]) => void }) {
  return <div className="m17-stack">
    <p className="m17-note">Responde con evidencia, no con lo que te gustaría tener. Si no sabes algo, déjalo sin evaluar. Una evaluación incompleta usa una referencia neutral explícita: no equivale a una certificación.</p>
    {MATURITY_UI.map((dimension, dimensionIndex) => <fieldset className="m17-row-card" key={dimension.name}>
      <legend>{dimensionIndex + 1}. {dimension.name}</legend>
      {dimension.questions.map((question, questionIndex) => {
        const index = dimensionIndex * 3 + questionIndex
        return <div className="m17-field" key={question}><label htmlFor={`m17-maturity-${index}`}>{index + 1}. {question}</label><select className="m17-input" id={`m17-maturity-${index}`} value={value[index] ?? ''} onChange={event => onChange(value.map((item, i) => i === index ? event.target.value === '' ? null : Number(event.target.value) : item))}>
          <option value="">Sin evaluar / no lo sé</option><option value={0}>0 · No existe</option><option value={1}>1 · Improvisado / depende de una persona</option><option value={2}>2 · Parcial o informal</option><option value={3}>3 · Establecido, repetible y con responsable</option><option value={4}>4 · Verificado y revisado con evidencia</option>
        </select></div>
      })}
    </fieldset>)}
  </div>
}
