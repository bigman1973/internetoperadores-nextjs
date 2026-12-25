import { savingsQuickSummary, type SavingsResult as SavingsModelResult, type SavingsScenario } from '@/lib/m17/model'
import { decimal, euro } from './PublicParts'

const SCENARIOS = ['pru', 'pro', 'opt'] as const
const TYPICAL_PROCESSES_NOTICE = 'Ejemplo con datos típicos de tu sector; añade tus procesos para afinar'
const percent = (value: number) => new Intl.NumberFormat('es-ES', { style: 'percent', maximumFractionDigits: 0 }).format(value)
const payback = (value: number | null) => value == null ? 'No recuperada en 36 meses' : `${decimal(value, 0)} meses`

export function QuickSummary({ result }: { result: SavingsModelResult }) {
  const summary = savingsQuickSummary(result)
  const count = summary.startingProcesses.length
  return <section className="m17-card m17-highlight" aria-labelledby="m17-quick-summary-title">
    <p className="m17-eyebrow">Tu estimación de ahorro de tiempo</p>
    <h2 id="m17-quick-summary-title">Cuánto tiempo podríais ahorrar y por dónde empezar</h2>
    {summary.usesTypicalProcesses && <p className="m17-note">{TYPICAL_PROCESSES_NOTICE}</p>}
    <p className="m17-muted m17-small">Rango del escenario prudente al probable, no una garantía.</p>
    <div className="m17-grid">
      <div className="m17-stat-block"><h3 className="m17-stat-label">Horas que podríais ahorrar</h3><p className="m17-stat m17-summary-range"><span>{decimal(summary.hoursMonthly.conservative)}</span><span>–</span><span>{decimal(summary.hoursMonthly.likely)} h/mes</span></p></div>
      <div className="m17-stat-block"><h3 className="m17-stat-label">Valor del tiempo · primer año</h3><p className="m17-stat m17-summary-range"><span>{euro(summary.annualTimeValue.conservative)}</span><span>–</span><span>{euro(summary.annualTimeValue.likely)}</span></p><p className="m17-stat-note">Euros al año, con el arranque gradual del primer año.</p></div>
    </div>
    <p className="m17-help">Las horas descuentan la adopción y cuánto tiempo se puede aprovechar. Su valor no es dinero en el banco ni implica reducir la plantilla.</p>
    <div className="m17-grid">
      <div className="m17-summary-step"><h3>{count === 0 ? 'Elegid un proceso para empezar' : count === 1 ? 'Un proceso por donde empezar' : `${count} procesos por donde empezar`}</h3>{count > 0 && <ol className="m17-list">{summary.startingProcesses.map(process => <li key={process.id}>{process.name}</li>)}</ol>}</div>
      <div className="m17-summary-step"><h3>Primer paso</h3><p>{summary.firstStep}</p></div>
    </div>
  </section>
}

export function ProcessResults({ result }: { result: SavingsModelResult }) {
  const hasConventional = result.tasks.some(task => task.automation === 'sin-ia')
  return <section className="m17-card" aria-labelledby="m17-process-results-title">
    <p className="m17-eyebrow">Primero los procesos, después las herramientas</p>
    <h2 id="m17-process-results-title">Dónde está el trabajo manual y qué puedes automatizar</h2>
    <p className="m17-muted">Horas de un mes medio, con adopción y aprovechamiento descontados. Compara una solución sin IA con la alternativa con IA y revisión humana.</p>
    <table className="m17-responsive-table m17-process-table">
      <caption className="m17-help">Procesos · escenario probable · {result.sector.name}</caption>
      <thead><tr><th scope="col">Proceso e información</th><th scope="col">Horas que dedicáis</th><th scope="col">Horas que podríais ahorrar</th><th scope="col">Alternativas</th><th scope="col">Prioridad</th></tr></thead>
      <tbody>{result.tasks.map(task => <tr key={task.id}>
        <th scope="row"><strong>{task.name}</strong>{task.information.length > 0 && <p className="m17-small m17-muted">{task.information.join(' · ')}</p>}{task.automation !== 'sin-ia' && <p className="m17-help">{task.selected ? 'Incluido en el resumen' : 'Fuera del plan; no se suma al resumen'}</p>}</th>
        <td data-label="Horas que dedicáis"><strong>{decimal(task.hoursMonthly)} h/mes</strong></td>
        <td data-label="Horas que podríais ahorrar" aria-describedby={task.automation === 'sin-ia' ? 'm17-conventional-note' : undefined}>{task.automation === 'sin-ia' ? 'Pendiente de medir' : `${decimal(task.hoursUsefulMonthly)} h/mes`}</td>
        <td data-label="Alternativas"><p><strong>Sin IA:</strong> {task.withoutAI}</p><p><strong>Con IA:</strong> {task.withAI}</p></td>
        <td data-label="Prioridad"><span className="m17-badge">{task.priority}</span></td>
      </tr>)}</tbody>
    </table>
    {hasConventional && <p id="m17-conventional-note" className="m17-help">El ahorro sin IA está pendiente de medir; no significa que sea cero.</p>}
  </section>
}

export function ScenarioCard({ scenario, budgetKnown }: { scenario: SavingsScenario; budgetKnown: boolean }) {
  return <article className={`m17-card ${scenario.id === 'pro' ? 'm17-highlight' : ''}`} aria-label={`Escenario ${scenario.name}`}>
    <h3>{scenario.name}</h3><p className="m17-help">Simulación histórica, no oferta actual</p>
    <dl className="m17-kv">
      <dt>Inversión año 1</dt><dd>{euro(scenario.investmentYear1)}</dd>
      <dt>Horas que podríais ahorrar</dt><dd>{decimal(scenario.hoursMonthly)} h/mes</dd>
      <dt>Valor del tiempo año 1</dt><dd>{euro(scenario.timeValueYear1)}</dd>
      <dt>Ahorro de caja año 1</dt><dd>{euro(scenario.cashYear1)}</dd>
      <dt>Valor del tiempo menos costes · año 1</dt><dd>{euro(scenario.netYear1)}</dd>
      <dt>Valor del tiempo menos costes · 36 meses</dt><dd>{euro(scenario.net36)}</dd>
      <dt>Recuperación por valor del tiempo</dt><dd>{budgetKnown ? payback(scenario.payback) : 'Pendiente de presupuesto validado'}</dd>
      <dt>Recuperación en caja</dt><dd>{budgetKnown ? payback(scenario.paybackCash) : 'Pendiente de presupuesto y gasto evitado'}</dd>
      <dt>Retorno sobre la inversión · 12 meses</dt><dd>{!budgetKnown ? 'Pendiente de presupuesto validado' : scenario.roi12 == null ? 'No calculable' : percent(scenario.roi12)}</dd>
      <dt>Retorno sobre la inversión · 36 meses</dt><dd>{!budgetKnown ? 'Pendiente de presupuesto validado' : scenario.roi36 == null ? 'No calculable' : percent(scenario.roi36)}</dd>
    </dl>
  </article>
}

export function CashFlowChart({ result }: { result: SavingsModelResult }) {
  const curves = SCENARIOS.map(id => result.scenarios[id])
  const values = curves.flatMap(scenario => scenario.curve.map(point => point.cumulative))
  const minimum = Math.min(0, ...values)
  const maximum = Math.max(0, ...values)
  const spread = Math.max(1, maximum - minimum)
  const x = (month: number) => 65 + (month - 1) / 35 * 595
  const y = (value: number) => 32 + (maximum - value) / spread * 225
  const colors = ['#625d56', '#c2410c', '#267344']
  return <section className="m17-card" aria-labelledby="m17-curve-title">
    <h2 id="m17-curve-title">Valor del tiempo menos costes a 36 meses</h2>
    <p className="m17-help">No representa saldo bancario. Precios históricos del {result.pricesAsOf}; pendiente de presupuesto actual.</p>
    <svg className="m17-chart" viewBox="0 0 700 300" role="img" aria-labelledby="m17-curve-svg-title m17-curve-svg-desc">
      <title id="m17-curve-svg-title">Comparación de tres escenarios de referencia a 36 meses</title>
      <desc id="m17-curve-svg-desc">Las curvas comparan el valor del tiempo menos costes, no caja. El detalle numérico está disponible a continuación.</desc>
      <line x1="65" x2="660" y1={y(0)} y2={y(0)} stroke="#a8a099" strokeDasharray="4 4" />
      <text x="5" y="26" fontSize="11" fill="#625d56">{euro(maximum)}</text><text x="5" y="270" fontSize="11" fill="#625d56">{euro(minimum)}</text>
      {curves.map((scenario, index) => <polyline key={scenario.id} points={scenario.curve.map(point => `${x(point.month)},${y(point.cumulative)}`).join(' ')} fill="none" stroke={colors[index]} strokeWidth={scenario.id === 'pro' ? 3 : 2} strokeDasharray={scenario.id === 'pro' ? undefined : '7 4'} />)}
      <text x="65" y="292" fontSize="12" fill="#625d56">Mes 1</text><text x="330" y="292" fontSize="12" fill="#625d56">Mes 18</text><text x="610" y="292" fontSize="12" fill="#625d56">Mes 36</text>
    </svg>
    <ul className="m17-chart-legend">{curves.map((scenario, index) => <li key={scenario.id}><span style={{ background: colors[index] }} />{scenario.name}: {euro(scenario.net36)}</li>)}</ul>
    <details><summary className="m17-link">Ver datos de las curvas, mes a mes</summary><table className="m17-responsive-table"><caption>Valor del tiempo menos costes del modelo histórico, no caja</caption><thead><tr><th scope="col">Mes</th>{curves.map(scenario => <th key={scenario.id} scope="col">{scenario.name}</th>)}</tr></thead><tbody>{result.scenarios.pro.curve.map((point, index) => <tr key={point.month}><th scope="row">Mes {point.month}</th>{curves.map(scenario => <td key={scenario.id} data-label={scenario.name}>{euro(scenario.curve[index]?.cumulative ?? 0)}</td>)}</tr>)}</tbody></table></details>
  </section>
}

export function Cascade({ scenario }: { scenario: SavingsScenario }) {
  const max = Math.max(1, ...scenario.cascade.map(item => Math.abs(item.value)))
  return <section className="m17-card" aria-labelledby="m17-cascade-title"><h2 id="m17-cascade-title">Del ahorro de tiempo al resultado del año 1</h2><p className="m17-help">Cascada del escenario probable: adopción, tiempo aprovechable, arranque y costes. Simulación histórica, no ahorro garantizado.</p><ol className="m17-cascade">{scenario.cascade.map((item, index) => <li key={index}><div className="m17-cascade-label"><span>{item.label}</span><strong>{euro(item.value)}</strong></div><div className="m17-cascade-track" aria-hidden="true"><span style={{ width: `${Math.abs(item.value) / max * 100}%`, background: item.value < 0 ? '#8c857e' : '#c2410c' }} /></div></li>)}</ol></section>
}

export default function SavingsResult({ result }: { result: SavingsModelResult }) {
  const probable = result.scenarios.pro
  const quick = savingsQuickSummary(result)
  const missingData = result.missingData.filter(item => !quick.usesTypicalProcesses || (item !== TYPICAL_PROCESSES_NOTICE && !item.startsWith('Faltan horas medidas por proceso:')))
  return <div className="m17-stack m17-savings-result">
    <QuickSummary result={result} />
    <ProcessResults result={result} />
    <section className="m17-card"><p className="m17-eyebrow">Estimación, no garantía</p><h2>Tu resultado, sin mezclar capacidad con caja</h2><p>Ahorrar tiempo permite atender otras tareas; solo se convierte en ahorro de caja cuando evita un gasto real.</p>
      <div className="m17-stat-block"><p className="m17-stat-label">Caja · escenario probable · año 1</p><p className="m17-stat">{euro(probable.cashYear1)}</p><p className="m17-stat-note">Solo gasto en horas extra o contratación evitada que hayas declarado. Es parte del valor del tiempo, no se suma otra vez.</p></div>
      <p className="m17-help">Índice de oportunidad: {decimal(result.score, 0)} de 100. Expresa qué parte del tiempo de estos procesos podríais ahorrar; no es una probabilidad de éxito ni una garantía de rentabilidad.</p>
    </section>
    {result.softwareLikely > 0 && <section className="m17-card" aria-labelledby="m17-software-result-title"><p className="m17-eyebrow">Revisión opcional, aparte de los procesos</p><h2 id="m17-software-result-title">Cuotas de programas que conviene revisar</h2><p>Entre {euro(result.softwareConservative)} y {euro(result.softwareLikely)} al año, importes brutos antes de sustitución e implantación. No están incluidos en el ahorro de tiempo, las curvas ni el ahorro de caja confirmado.</p><p className="m17-help">Uso bajo no significa dar de baja: antes hay que comprobar dependencias, contratos y exportación de la información.</p></section>}
    <section className="m17-note" aria-labelledby="m17-reference-title"><h3 id="m17-reference-title">Precios y supuestos de referencia, no presupuesto vigente</h3><p>Base del prototipo: {result.pricesAsOf}. Las inversiones, resultados y curvas son una simulación con precios históricos. Antes de decidir hay que confirmar licencias, impuestos, dedicación interna y presupuesto actual. No se promete ningún retorno.</p>{!result.budgetKnown && <p><strong>Presupuesto sin definir:</strong> retorno y recuperación quedan pendientes de un presupuesto validado. Las demás cifras describen únicamente los escenarios históricos.</p>}</section>
    {missingData.length > 0 && <section className="m17-card"><h2>Datos pendientes antes de invertir</h2><ul className="m17-list">{missingData.map((item, index) => <li key={index}>{item}</li>)}</ul></section>}
    <section className="m17-stack" aria-labelledby="m17-scenarios-title"><h2 id="m17-scenarios-title">Tres escenarios con los mismos límites a la vista</h2><div className="m17-grid-three">{SCENARIOS.map(id => <ScenarioCard key={id} scenario={result.scenarios[id]} budgetKnown={result.budgetKnown} />)}</div></section>
    <Cascade scenario={probable} /><CashFlowChart result={result} />
    <section className="m17-card"><h2>Qué implantar primero, y qué dejar fuera</h2><p className="m17-muted">Primero medir, después comparar herramientas. Sus nombres y precios son referencias del prototipo, pendientes de validar hoy.</p><div className="m17-stack">{result.initiatives.map(initiative => <article key={initiative.id} className="m17-row-card"><h3>Fase {initiative.phase} · {initiative.name}</h3><p>{initiative.tool}</p><p className="m17-small">Inversión de referencia año 1: {euro(initiative.investmentYear1)} · {initiative.selected ? 'Incluida en el plan de referencia' : 'No incluida por ahora'}.</p></article>)}</div>{result.belowThreshold && <p className="m17-note">Con estas hipótesis no se alcanza el umbral de rentabilidad del modelo. No invertir también es una decisión válida; empieza por medir y por lo ya contratado.</p>}</section>
    <section className="m17-card"><h2>Referencias del sector: {result.sector.name}</h2><p className="m17-help">Casos recogidos en el prototipo original, no resultados de IO ni una previsión para tu empresa. Las cifras de proveedores no son una garantía independiente.</p><ul className="m17-list">{result.sector.cases.map((item, index) => <li key={index}>{item}</li>)}</ul><p className="m17-note">{result.sector.risk}</p></section>
  </div>
}
