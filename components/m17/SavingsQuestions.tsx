'use client'

import { SECTORS, typicalTaskHours, type SavingsInput } from '@/lib/m17/model'
import { decimal } from './PublicParts'

type Props = { value: SavingsInput; onChange: (value: SavingsInput) => void }
const INFORMATION: SavingsInput['processes'][number]['information'] = ['Excel', 'Correo', 'Papel', 'Varios programas', 'Programas conectados']
const DESTINATIONS: { id: SavingsInput['timeDestinations'][number]; name: string }[] = [
  { id: 'capacity', name: 'Atender más clientes sin contratar' }, { id: 'overtime', name: 'Reducir horas extra o subcontratación' },
  { id: 'hiring', name: 'Evitar una contratación prevista' }, { id: 'service', name: 'Mejorar el servicio y la calidad' }, { id: 'unknown', name: 'No lo sé' },
]
const CATEGORIES = ['CRM', 'ERP', 'Facturación', 'Contabilidad', 'RR. HH.', 'Soporte', 'Otros'] as const

export function OriginalSavingsQuestions({ value, onChange }: Props) {
  const patch = (part: Partial<SavingsInput>) => onChange({ ...value, ...part })
  return <div className="m17-stack">
    <p className="m17-note">Valores iniciales de referencia del prototipo, no datos conocidos de tu empresa. Personalízalos. Solo España, importes en euros. Las cifras financieras son una simulación histórica, no un presupuesto actual.</p>
    <div className="m17-grid">
      <div className="m17-field"><label htmlFor="m17-country">1. ¿Dónde está tu empresa?</label><select className="m17-input" id="m17-country" value="ES" disabled><option value="ES">España</option></select><p className="m17-help">Esta versión solo calcula para España.</p></div>
      <div className="m17-field"><label htmlFor="m17-sector">2. ¿A qué se dedica principalmente?</label><select className="m17-input" id="m17-sector" value={value.sector} onChange={event => patch({ sector: event.target.value as SavingsInput['sector'], processes: [] })}>{SECTORS.map(sector => <option key={sector.id} value={sector.id}>{sector.name}</option>)}</select><p className="m17-help">10 sectores y sus tareas y referencias originales. Cambiar de sector reinicia los procesos declarados.</p></div>
      <div className="m17-field"><label htmlFor="m17-employees">3. Personas en la empresa (incluyéndote)</label><input className="m17-input" id="m17-employees" type="number" min={1} max={250} step={1} required value={value.employees || ''} onChange={event => patch({ employees: event.target.value === '' ? 0 : Number(event.target.value) })} /></div>
      <div className="m17-field"><label htmlFor="m17-intensity">4. Trabajo repetitivo frente a una empresa típica: <output htmlFor="m17-intensity">{decimal(value.intensity)}×</output></label><input className="m17-input" id="m17-intensity" type="range" min="0.5" max="1.5" step="0.1" value={value.intensity} onChange={event => patch({ intensity: Number(event.target.value) })} /><p className="m17-help">0,5: menos · 1: parecido · 1,5: más. Papeles, correos, consultas e informes. Solo ajusta las tareas típicas, no las horas que declares.</p></div>
      <div className="m17-field"><label htmlFor="m17-suite">5. ¿Qué paquete ofimático usas?</label><select className="m17-input" id="m17-suite" value={value.suite} onChange={event => patch({ suite: event.target.value as SavingsInput['suite'] })}><option value="M365">Microsoft 365</option><option value="GWS">Google Workspace</option><option value="none">Ninguno, otro o no lo sé</option></select><p className="m17-help">Primero se aprovecha lo ya contratado: Copilot Chat o Gemini según elegibilidad y licencia. No confundir Copilot Chat incluido con una licencia adicional de Microsoft 365 Copilot. Revisa condiciones actuales.</p><label className="m17-consent"><input type="checkbox" checked={value.copilotPaid} onChange={event => patch({ copilotPaid: event.target.checked })} /><span>Ya pagamos una licencia adicional de Copilot / asistente equivalente; no volver a presupuestarla.</span></label></div>
      <div className="m17-field"><label htmlFor="m17-budget">6. Presupuesto del primer año, todo incluido (€)</label><input className="m17-input" id="m17-budget" type="number" min={0} max={1000000} step="0.01" placeholder="Sin presupuesto definido" value={value.budgetYear1 ?? ''} onChange={event => patch({ budgetYear1: event.target.value === '' ? null : Number(event.target.value) })} /><p className="m17-help">Vacío = no definido. 0 = ver lo recomendado, como en el original. Con un importe positivo, se prioriza lo que cabe en él; los costes siguen siendo referencias históricas.</p></div>
    </div>
    <fieldset className="m17-fieldset"><legend>7. Si recuperaras horas del equipo, ¿qué harías con ellas?</legend><div className="m17-choices">{DESTINATIONS.map(destination => <label className="m17-choice" key={destination.id}><input type="checkbox" name="timeDestinations" value={destination.id} checked={value.timeDestinations.includes(destination.id)} onChange={event => patch({ timeDestinations: event.target.checked ? destination.id === 'unknown' ? ['unknown'] : [...value.timeDestinations.filter(item => item !== 'unknown'), destination.id] : value.timeDestinations.filter(item => item !== destination.id) })} />{destination.name}</label>)}</div><p className="m17-help">Solo las horas extra o una contratación evitada pueden generar ahorro en caja, limitado al gasto que declares en los ajustes. Capacidad y calidad no son dinero en el banco.</p></fieldset>
    <div className="m17-field"><label htmlFor="m17-start">8. ¿Cuándo te gustaría empezar?</label><select className="m17-input" id="m17-start" value={value.start} onChange={event => patch({ start: event.target.value as SavingsInput['start'] })}><option value="quarter">Este trimestre</option><option value="3-6m">En 3–6 meses</option><option value="6-12m">En 6–12 meses</option><option value="exploring">Solo explorando</option></select></div>
  </div>
}

export function ProcessQuestions({ value, onChange }: Props) {
  const sector = SECTORS.find(item => item.id === value.sector)!
  const update = (index: number, part: Partial<SavingsInput['processes'][number]>) => onChange({ ...value, processes: value.processes.map((process, i) => i === index ? { ...process, ...part } : process) })
  return <div className="m17-stack">
    <p className="m17-lead">Antes de comprar IA, localiza el trabajo manual y la información dispersa.</p>
    <p className="m17-note">Si no añades procesos, usamos las 8 tareas típicas del sector y lo indicamos como referencia. Si añades al menos uno, solo cuentan tus horas declaradas; las tareas no añadidas quedan a cero. No dupliques horas entre procesos.</p>
    {value.processes.length === 0 && <p className="m17-muted">Aún no has declarado procesos propios. Puedes añadirlos o continuar con los ejemplos estimados del sector.</p>}
    {value.processes.map((process, index) => <fieldset className="m17-row-card" key={index}>
      <legend>Proceso {index + 1}</legend>
      <div className="m17-field"><label htmlFor={`m17-process-${index}`}>Trabajo que se repite</label><select className="m17-input" id={`m17-process-${index}`} value={process.taskId} onChange={event => update(index, { taskId: Number(event.target.value) })}>{sector.tasks.map((task, taskId) => <option key={taskId} value={taskId} disabled={value.processes.some((item, i) => i !== index && item.taskId === taskId)}>{task.name}</option>)}</select></div>
      <div className="m17-row-grid">
        <div className="m17-field"><label htmlFor={`m17-hours-${index}`}>Horas totales del equipo al mes</label><input className="m17-input" id={`m17-hours-${index}`} type="number" min={0} max={10000} step="0.1" required value={process.hoursPerMonth} onChange={event => update(index, { hoursPerMonth: Number(event.target.value) })} /><p className="m17-help">Un mes medio, no una semana pico. Suma de todas las personas; 0 si no hay dedicación.</p></div>
        <div className="m17-field"><label htmlFor={`m17-automation-${index}`}>¿Qué tipo de ayuda crees que necesita?</label><select className="m17-input" id={`m17-automation-${index}`} value={process.automation} onChange={event => update(index, { automation: event.target.value as SavingsInput['processes'][number]['automation'] })}><option value="no-se">No lo sé: comparar alternativas</option><option value="sin-ia">Automatización sin IA</option><option value="con-ia">Ayuda de IA con revisión</option><option value="mixta">Ambas</option></select></div>
      </div>
      <fieldset className="m17-fieldset"><legend>¿Dónde está la información de este proceso?</legend><div className="m17-choices">{INFORMATION.map(info => <label key={info} className="m17-choice"><input type="checkbox" checked={process.information.includes(info)} onChange={event => update(index, { information: event.target.checked ? [...process.information, info] : process.information.filter(item => item !== info) })} />{info}</label>)}</div><p className="m17-help">Puedes marcar varios. Si no lo sabes, déjalo sin marcar: quedará pendiente de verificar.</p></fieldset>
      <button type="button" className="m17-remove" onClick={() => onChange({ ...value, processes: value.processes.filter((_, i) => i !== index) })}>Quitar proceso {index + 1}</button>
    </fieldset>)}
    <div className="m17-actions"><button className="m17-button m17-secondary" type="button" disabled={value.processes.length >= 8} onClick={() => {
      const taskId = sector.tasks.findIndex((_, index) => !value.processes.some(process => process.taskId === index))
      if (taskId >= 0) onChange({ ...value, processes: [...value.processes, { taskId, hoursPerMonth: 0, information: [], automation: 'no-se' }] })
    }}>Añadir proceso manual</button><span className="m17-help">{value.processes.length} de 8 procesos</span></div>
    <div className="m17-card"><h3>Tareas del sector que se pueden revisar</h3><p className="m17-help"><strong>ESTIMADO:</strong> ejemplo orientativo para un equipo de {value.employees} personas, no horas medidas en tu empresa. Para ajustar una tarea, pulsa «Añadir proceso manual» e introduce tus horas mensuales. Las horas que aportes sustituyen este ejemplo; no las multiplicamos por personas.</p><ul className="m17-list m17-small">{sector.tasks.map((task, index) => <li key={index}>{task.name} · {decimal(typicalTaskHours(value, index))} h/mes estimadas</li>)}</ul></div>
  </div>
}

export function ProgramsAndAdvanced({ value, onChange }: Props) {
  const programs = value.programs ?? []
  const update = (index: number, part: Partial<NonNullable<SavingsInput['programs']>[number]>) => onChange({ ...value, programs: programs.map((program, i) => i === index ? { ...program, ...part } : program) })
  const advanced = (part: Partial<SavingsInput['advanced']>) => onChange({ ...value, advanced: { ...value.advanced, ...part } })
  return <div className="m17-stack">
    <h3>Inventario de programas (opcional)</h3><p className="m17-muted">Es un añadido al análisis de procesos, no su sustituto. La cuota es el TOTAL que pagas por el programa al mes; nunca la multiplicamos por usuarios.</p>
    {programs.map((program, index) => <fieldset className="m17-row-card" key={index}><legend>Programa {index + 1}</legend>
      <div className="m17-row-grid">
        <div className="m17-field"><label htmlFor={`m17-program-name-${index}`}>Nombre del programa</label><input className="m17-input" id={`m17-program-name-${index}`} required maxLength={120} value={program.name} onChange={event => update(index, { name: event.target.value })} /></div>
        <div className="m17-field"><label htmlFor={`m17-category-${index}`}>Categoría</label><select className="m17-input" id={`m17-category-${index}`} value={program.category} onChange={event => update(index, { category: event.target.value as typeof program.category })}>{CATEGORIES.map(category => <option key={category}>{category}</option>)}</select></div>
        <div className="m17-field"><label htmlFor={`m17-users-${index}`}>Usuarios del programa</label><input className="m17-input" id={`m17-users-${index}`} type="number" min={1} max={10000} step={1} required value={program.users || ''} onChange={event => update(index, { users: Number(event.target.value) })} /></div>
        <div className="m17-field"><label htmlFor={`m17-fee-${index}`}>Cuota TOTAL mensual (€)</label><input className="m17-input" id={`m17-fee-${index}`} type="number" min={0} max={100000} step="0.01" required value={program.monthlyFee} onChange={event => update(index, { monthlyFee: Number(event.target.value) })} /><p className="m17-help">Total del programa, no por usuario.</p></div>
        <div className="m17-field"><label htmlFor={`m17-usage-${index}`}>Uso real</label><select className="m17-input" id={`m17-usage-${index}`} value={program.usage} onChange={event => update(index, { usage: event.target.value as typeof program.usage })}><option value="alto">Alto: habitual</option><option value="medio">Medio: ocasional</option><option value="bajo">Bajo: apenas se utiliza</option></select></div>
      </div><button className="m17-remove" type="button" onClick={() => onChange({ ...value, programs: programs.filter((_, i) => i !== index) })}>Quitar programa {index + 1}</button>
    </fieldset>)}
    <div className="m17-actions"><button className="m17-button m17-secondary" type="button" disabled={programs.length >= 20} onClick={() => onChange({ ...value, programs: [...programs, { category: 'Otros', name: '', users: 1, monthlyFee: 0, usage: 'medio' }] })}>Añadir programa</button><span className="m17-help">{programs.length} de 20 · puedes continuar sin inventario</span></div>
    <section className="m17-card"><h3>Ajustes avanzados y cifras que conoces</h3><p className="m17-help">Opcionales. Vacío = no conocido. No solicitamos nóminas ni documentación financiera. El modelo identifica cuándo aplica una referencia histórica y cuándo falta un dato.</p>
      <div className="m17-field"><label htmlFor="m17-implementation">¿Quién lo implantaría?</label><select className="m17-input" id="m17-implementation" value={value.advanced.implementation} onChange={event => advanced({ implementation: event.target.value as SavingsInput['advanced']['implementation'] })}><option value="ext">Con apoyo externo</option><option value="mixto">Equipo interno y apoyo externo</option><option value="guiado">Autoimplantación guiada</option></select><p className="m17-help">La autoimplantación requiere tiempo de tu equipo; no es un coste cero.</p></div>
      <div className="m17-grid">{([
        { key: 'hourlyValue', label: 'Coste de una hora del equipo (€)', max: 150, min: 10 },
        { key: 'consultantRate', label: 'Tarifa de implantación conocida (€/h)', max: 300, min: 10 },
        { key: 'captureMax', label: 'Parte del tiempo realmente aprovechable (0–1)', max: 1, min: 0 },
        { key: 'paidOvertimeAnnual', label: 'Gasto anual en horas extra o subcontratación (€)', max: 1000000, min: 0 },
        { key: 'avoidedHireAnnual', label: 'Coste anual de contratación que se podría evitar (€)', max: 1000000, min: 0 },
      ] as const).map(field => <div className="m17-field" key={field.key}><label htmlFor={`m17-advanced-${field.key}`}>{field.label}</label><input className="m17-input" id={`m17-advanced-${field.key}`} type="number" min={field.min} max={field.max} step="0.01" placeholder="No conocido" value={value.advanced[field.key] ?? ''} onChange={event => advanced({ [field.key]: event.target.value === '' ? null : Number(event.target.value) })} /></div>)}</div>
    </section>
  </div>
}
