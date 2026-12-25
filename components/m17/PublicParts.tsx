import Link from 'next/link'
import type { ReactNode } from 'react'

export const PRIVACY_PATH = '/politica-privacidad'
// Ruta comprobada en app/cero-riesgos/page.js. /informe-cero-riesgos no existe.
export const ZERO_RISK_PATH = '/cero-riesgos'
export const euro = (value: number) => new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0, useGrouping: true }).format(value)
export const decimal = (value: number, digits = 1) => new Intl.NumberFormat('es-ES', { maximumFractionDigits: digits }).format(value)

export function PageIntro({ title, description, current, eyebrow = 'Herramientas gratuitas para empresas' }: { title: string; description: string; current?: string; eyebrow?: string }) {
  return <>
    <nav className="m17-breadcrumb" aria-label="Ruta de navegación"><ol>
      <li><Link href="/">Inicio</Link></li>
      {current ? <><li><Link href="/herramientas-gratis">Herramientas gratuitas</Link></li><li aria-current="page">{current}</li></> : <li aria-current="page">Herramientas gratuitas</li>}
    </ol></nav>
    <header className="m17-hero">
      <p className="m17-eyebrow">{eyebrow}</p>
      <h1>{title}</h1><p className="m17-lead">{description}</p>
      <ul className="m17-tags" aria-label="Condiciones de la herramienta"><li>Resultado sin registro</li><li>PDF sin correo</li><li>Sin compromiso de contratar</li></ul>
    </header>
  </>
}

export function MethodNotice() {
  return <aside className="m17-note" aria-label="Cómo funciona y límites">
    <p><strong>Estimación, no garantía.</strong></p>
    <p>No metas datos personales ni contraseñas.</p>
  </aside>
}

export function StepProgress({ current, labels }: { current: number; labels: string[] }) {
  return <nav aria-label="Progreso del cuestionario"><ol className="m17-steps">
    {labels.map((label, index) => <li key={label} aria-current={index === current ? 'step' : undefined} className={index < current ? 'm17-step-done' : undefined}>
      <span className="m17-step-number">Paso {index + 1} de {labels.length}</span>{label}
    </li>)}
  </ol></nav>
}

export function ReviewOffer() {
  return <section className="m17-card m17-dark" aria-labelledby="m17-offer-title">
    <p className="m17-eyebrow">Solo si quieres dar el siguiente paso</p>
    <h2 id="m17-offer-title">Tus datos, un plan y una conversación con David</h2>
    <p className="m17-price">{euro(100)} <small>+ IVA</small></p>
    <p className="m17-muted">Diagnóstico con cuestionario detallado, borrador de informe y sesión de 30 minutos con David. Un consultor de Internet Operadores revisa tu caso antes de la sesión. Los 100 € se descuentan de la implantación si contratas en los 60 días siguientes a la entrega del informe.</p>
    <p className="m17-small">El test y el PDF son gratuitos. Solicitar información no contrata el diagnóstico: aquí no se cobra ni se envían correos automáticos.</p>
    <Link href="/herramientas-gratis/diagnostico" className="m17-button m17-secondary">Ver el diagnóstico detallado</Link>
  </section>
}

export function IoStory() {
  return <section className="m17-card" aria-labelledby="m17-story-title">
    <p className="m17-eyebrow">El caso de IO · sin promesas extrapoladas</p>
    <h2 id="m17-story-title">Empezar por ordenar el trabajo, no por comprar otra herramienta</h2>
    <p className="m17-muted">En Internet Operadores, el punto de partida es conectar la información dispersa y revisar los procesos repetitivos. La automatización y la IA son herramientas al servicio de ese trabajo, con supervisión humana. Este relato no atribuye cifras de ahorro a IO ni predice los resultados de tu empresa.</p>
  </section>
}

export function Assumptions({ items, title = 'Supuestos y límites del cálculo', sources = [], collapsed = false, children }: { items: string[]; title?: string; sources?: readonly { title: string; asOf: string; source: string | URL; note: string }[]; collapsed?: boolean; children?: ReactNode }) {
  const content = <>
    {children}
    <p className="m17-muted m17-small">{collapsed ? 'Supuestos y referencias del cálculo.' : 'Siempre visibles: no son resultados medidos en tu empresa.'}</p>
    <ul className="m17-list">{items.map((item, index) => <li key={index}>{item}</li>)}</ul>
    {sources.length > 0 && <>
      <p className="m17-help">La referencia del 20 % de trabajo repetitivo no es una media española validada. Tus horas medidas sustituyen los datos típicos. Las fuentes aportan contexto, no coeficientes de ahorro por sector; la automatización sin IA queda pendiente de medir.</p>
      <h3>Fuentes y alcance</h3>
      <ul className="m17-list m17-sources">{sources.map(item => <li key={String(item.source)}><a className="m17-link" href={String(item.source)} target="_blank" rel="noopener noreferrer">{item.title}</a><p className="m17-help">Referencia: {item.asOf}. {item.note}</p></li>)}</ul>
    </>}
  </>
  return collapsed
    ? <details id="m17-calculation-details" className="m17-card m17-method-details"><summary className="m17-link"><h2 id="m17-assumptions-title">{title}</h2></summary><div className="m17-stack">{content}</div></details>
    : <section className="m17-card" aria-labelledby="m17-assumptions-title"><h2 id="m17-assumptions-title">{title}</h2>{content}</section>
}

export function Recommendations({ steps }: { steps: string[] }) {
  return <section className="m17-card" aria-labelledby="m17-recommendations-title">
    <h2 id="m17-recommendations-title">Tus 3 próximos pasos</h2>
    <ol className="m17-recommendations">{steps.slice(0, 3).map((step, index) => <li key={index}><span>{step}</span></li>)}</ol>
  </section>
}
