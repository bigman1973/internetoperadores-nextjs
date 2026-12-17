import Link from 'next/link'
import { requireAuth } from '../../../lib/middleware/auth'
import { registrarArea, verificarPermisoServer } from '../../../lib/permisos'
import { cargarAgendaOutlook, type AgendaOutlook, type ReunionAgenda } from '../../../lib/area1-crm-agenda'
import { bloqueoActuacion, m365Habilitado } from '../../../lib/area1-m365'
import { importacionesCrmCerradas } from '../../../lib/area1-puertas-produccion'
import prisma from '../../../lib/prisma'
import { cargarResumenCrm, fmtEur } from '../../../lib/area1-crm-resumen'
import { nivelDe, resolverVista, type NivelResumen } from '../../../lib/area1-crm-resumen-vista'
import { AlcanceSeg, TareaHecho, VerComo } from './ResumenControles'
import '@/components/io-ui/io-ui.css'
import { ioFontClasses } from '@/components/io-ui/fonts'
import './area1-resumen.css'

export const dynamic = 'force-dynamic'

/*
 * Área 1 · Resumen del CRM (/admin/crm). Base de la maqueta, simplificada según Víctor (17/12).
 * Los datos son los reales del panel y se filtran en servidor según el rol (lib/area1-crm-resumen-vista.ts).
 * Donde aún no hay dato se muestra un estado vacío con el motivo; nunca cifras de ejemplo.
 */

const NIVEL_TXT: Record<NivelResumen, string> = { SUPERADMIN: 'superadmin', GERENTE: 'gerente', COMERCIAL: 'comercial' }
const n0 = (v: number) => v.toLocaleString('es-ES')
const CONECTAR_OUTLOOK = '/api/admin/integraciones/outlook/connect?returnTo=/admin/crm'
const GRUPOS_TAREA: Array<['VENCIDA' | 'HOY' | 'SEMANA', string]> = [['VENCIDA', 'Vencidas'], ['HOY', 'Hoy'], ['SEMANA', 'Esta semana']]
const COLORES_ETAPA = ['var(--before)', '#F3A37A', 'var(--accent)', '#C23F00', '#8F2E00', '#6B2200', '#4A1800']

type Busqueda = { alcance?: string; verComo?: string }

export default async function CrmPage({ searchParams }: { searchParams: Promise<Busqueda> }) {
  const session = await requireAuth('admin')
  await Promise.all([
    registrarArea('admin.crm', 'CRM', 'admin'),
    registrarArea('admin.crm.particulares', 'CRM > Particulares', 'admin.crm'),
    registrarArea('admin.crm.empresas', 'CRM > Empresas', 'admin.crm'),
    registrarArea('admin.crm.partners', 'CRM > Partners', 'admin.crm'),
    registrarArea('admin.crm.contactos', 'CRM > Contactos', 'admin.crm'),
    registrarArea('admin.crm.listas', 'CRM > Listas y segmentos', 'admin.crm'),
  ])
  const params = await searchParams
  const userId = Number(session.user.id)
  const yo = await prisma.usuarioAdmin.findUnique({ where: { id: userId }, select: { id: true, nombre: true, rol: true, roles: true } })
  const real = yo || { id: userId, nombre: session.user.name || 'Usuario', rol: (session.user as { role?: string }).role || null, roles: [] as string[] }
  const esSuper = nivelDe(real.rol, real.roles) === 'SUPERADMIN'
  // «Ver como» solo existe para el superadmin real: para el resto ni se consultan los usuarios.
  const usuarios = esSuper
    ? await prisma.usuarioAdmin.findMany({ where: { activo: true, id: { not: real.id } }, orderBy: { nombre: 'asc' }, select: { id: true, nombre: true, rol: true, roles: true } })
    : []
  const candidato = esSuper && params.verComo ? usuarios.find((u) => String(u.id) === String(params.verComo)) || null : null
  const vista = resolverVista(real, { alcance: params.alcance, verComo: params.verComo }, candidato)
  // Mi día: agenda de Outlook de quien está conectado (solo lectura, conexión delegada de la ficha).
  // Nunca en «Ver como» (el calendario es personal) ni durante «Actuar como».
  const [d, agenda, permisoCrm] = await Promise.all([
    cargarResumenCrm(vista),
    cargarAgendaOutlook({
      userId: real.id,
      email: session.user.email || '',
      bloqueada: vista.verComoActivo ? 'Tu calendario de Outlook solo lo ves tú: en «Ver como» se muestran las reuniones del CRM.' : bloqueoActuacion(session),
    }).catch((): AgendaOutlook => ({ estado: 'error', motivo: 'No se ha podido leer tu calendario de Outlook ahora.' })),
    verificarPermisoServer(real.id, 'admin.crm.contactos', session.user.role).catch(() => ({ escritura: false })),
  ])
  const puedeConectar = m365Habilitado() && !!permisoCrm?.escritura && !vista.verComoActivo && !bloqueoActuacion(session)
  // Puerta de producción: con las importaciones cerradas no se ofrece ningún acceso a ISP ni al historial de HubSpot.
  const importacionesAbiertas = !importacionesCrmCerradas()
  const hoyTxt = d.fecha.toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Europe/Madrid' })
  const mesTxt = d.fecha.toLocaleDateString('es-ES', { month: 'long', timeZone: 'Europe/Madrid' })
  const enVerComo = vista.verComoActivo

  const kpis: Array<[string, string, string]> = [
    vista.nivel === 'COMERCIAL'
      ? ['Clientes activos', '—', 'pendiente de asociar tus clientes a tu usuario']
      : ['Clientes activos', d.kpis.clientesActivos == null ? '—' : n0(d.kpis.clientesActivos), d.kpis.clientesActivos == null ? 'pendiente de importar de ISP Gestión' : `de ISP Gestión, ${n0(d.kpis.clientesConFicha)} con ficha`],
    ['Leads abiertos', n0(d.kpis.leadsAbiertos), d.kpis.leadsAbiertos ? `${n0(d.kpis.leadsSinContactar)} sin contactar en 7 días` : (vista.alcance === 'MIO' ? 'ninguno asignado a ti' : 'ninguno abierto')],
    ['Ventas previstas', fmtEur(d.kpis.ponderado), 'Estimación según el importe y la probabilidad de cerrar cada venta.'],
    ['Reuniones esta semana', n0(d.kpis.reunionesSemana), 'registradas en el CRM'],
    [`Ganado en ${mesTxt}`, n0(d.kpis.ganadosMes), d.kpis.ganadosMes ? `${fmtEur(d.kpis.ganadosImporte)} de importe` : 'ningún negocio ganado este mes'],
    d.kpis.vinculosPendientes !== undefined
      ? ['Vínculos ISP por confirmar', d.kpis.vinculosPendientes == null ? '—' : n0(d.kpis.vinculosPendientes), d.kpis.vinculosPendientes == null ? 'aún no se ha importado ISP' : 'fichas propuestas al importar']
      : ['Tareas vencidas', n0(d.kpis.tareasVencidas), vista.alcance === 'MIO' ? 'tuyas, sin completar' : 'del equipo, sin completar'],
  ]

  const maxOrigen = Math.max(1, ...d.origenes.map((s) => s.n))
  const W = 380, rh = 26, pl = 170
  const maxEtapas = Math.max(0, ...d.pipelines.map((p) => p.etapas.length))
  const verComoOpciones = [
    { id: null, etiqueta: `Ver como: ${real.nombre} (${NIVEL_TXT[vista.real.nivel]})` },
    ...usuarios.map((u) => ({ id: u.id, etiqueta: `Ver como: ${u.nombre} (${NIVEL_TXT[nivelDe(u.rol, u.roles)]})` })),
  ]

  // Misma raíz que <IoShell> (io-ui + fuentes de next/font) con la clase propia del Resumen
  return (
    <div className={`io-ui area1-resumen ${ioFontClasses}`}>
      <header className="top">
        <div className="wrap">
          <p className="intro">Consulta tus clientes, ventas y tareas; abre una ficha para continuar.</p>
          <div className="bar">
            <div className="brand"><b>internet<i>operadores</i></b><span className="eyebrow">CRM · <span>{hoyTxt}</span></span></div>
            <div className="scn">
              <AlcanceSeg alcance={vista.alcance} habilitado={vista.puede.alternarAlcance} />
              {vista.puede.verComo && <VerComo opciones={verComoOpciones} actual={enVerComo ? vista.usuarioId : null} />}
              <button className="btn primary" type="button" disabled title="Hoy los leads entran por los formularios de la web; el alta manual desde aquí llega en la próxima tanda">+ Nuevo lead</button>
              <Link className="btn" href="/admin/crm/contactos" title="Abre la ficha y registra la reunión desde su actividad">Nueva reunión</Link>
              <button className="btn" type="button" disabled title="Llega con la integración de Microsoft 365 (borrador con IA, nunca envío automático)">Escribir correo con IA</button>
            </div>
          </div>
          <form className="row" style={{ paddingBottom: 10 }} action="/admin/crm/contactos" method="get" role="search">
            <input className="searchbig" type="search" name="search" placeholder="Buscar contacto, empresa, NIF, teléfono o contrato" aria-label="Buscar en el CRM" />
          </form>
          <nav className="subnav" aria-label="Secciones del CRM">
            <Link href="/admin/crm/contactos">Contactos <b>{n0(d.subnav.contactos)}</b></Link>
            <Link href="/admin/crm/empresas">Empresas y autónomos <b>{n0(d.subnav.empresas)}</b></Link>
            <Link href="/admin/clientes">Clientes <b>{d.subnav.clientes == null ? '—' : n0(d.subnav.clientes)}</b></Link>
            <Link href="/admin/leads">Leads <b>{n0(d.subnav.leads)}</b></Link>
            <Link href="/admin/crm/pipelines">Ventas en curso <b>{n0(d.subnav.pipelines)}</b></Link>
            <Link href="/admin/crm/listas">Listas <b>{n0(d.subnav.listas)} activas</b></Link>
            <Link href="/admin/crm/partners">Partners <b>{n0(d.subnav.partners)}</b></Link>
            {vista.puede.importarIsp && importacionesAbiertas && <Link href="/admin/crm/isp">Importar de ISP</Link>}
          </nav>
        </div>
        <div className="kpis">
          {kpis.slice(0, 4).map(([l, v, s]) => <div className="kpi" key={l}><div className="eyebrow">{l}</div><div className="v">{v}</div><div className="s">{s}</div></div>)}
        </div>
      </header>

      <main className="wrap">
        {enVerComo
          ? <p className="small muted vista-aviso">Viendo como <b>{vista.usuarioNombre}</b>. Sin cambios de datos en este modo.</p>
          : <p className="small muted vista-aviso">{vista.alcance === 'MIO' ? 'Tus clientes, ventas y tareas.' : 'Clientes, ventas y tareas de todo el equipo.'}</p>}
        <details className="fold kpis-detalle">
          <summary>Más indicadores</summary>
          <div className="foldbody kpis secundarios">
            {kpis.slice(4).map(([l, v, s]) => <div className="kpi" key={l}><div className="eyebrow">{l}</div><div className="v">{v}</div><div className="s">{s}</div></div>)}
          </div>
        </details>

        <div className="g2">
          <div className="panel">
            <h2>Mi día</h2>
            <p className="help">{agenda.estado === 'ok' ? `Reuniones de tu Outlook (${agenda.correo}), solo lectura,` : 'Reuniones registradas en el CRM'} y tareas del CRM. Pulsa una para abrir la ficha.</p>
            {agenda.estado === 'ok' ? (
              <>
                {(['HOY', 'MANANA'] as const).map((dia) => {
                  const lista = agenda.reuniones.filter((m) => m.dia === dia)
                  return (
                    <div key={dia}>
                      <h3>{dia === 'HOY' ? 'Reuniones de hoy' : 'Reuniones de mañana'}</h3>
                      {lista.length === 0
                        ? <div className="empty">{dia === 'HOY' ? 'Sin reuniones en tu Outlook para hoy.' : 'Sin reuniones en tu Outlook para mañana.'}</div>
                        : lista.map((m) => <ReunionOutlook key={m.id} m={m} />)}
                    </div>
                  )
                })}
              </>
            ) : (
              <>
                <div className="empty">
                  {agenda.motivo}
                  {(agenda.estado === 'sin_conexion' || agenda.estado === 'sin_permiso') && puedeConectar
                    ? <> <a className="btn small primary" href={CONECTAR_OUTLOOK}>Conectar mi Outlook</a></>
                    : null}
                </div>
                <h3>Reuniones de hoy (CRM)</h3>
                {d.reunionesHoy.length === 0
                  ? <div className="empty">Sin reuniones registradas en el CRM para hoy.</div>
                  : d.reunionesHoy.map((m) => (
                    <div className="item" key={m.id}><span className="time">{m.hora}</span><div><div className="t">{m.quien}</div><div className="w">{m.que}</div></div><Link className="btn small" href={m.href}>Abrir</Link></div>
                  ))}
              </>
            )}
            <h3>Tareas y seguimientos</h3>
            {d.tareas.length === 0
              ? <div className="empty">{vista.alcance === 'MIO' ? 'No tienes tareas vencidas ni para esta semana.' : 'El equipo no tiene tareas vencidas ni para esta semana.'}</div>
              : GRUPOS_TAREA.map(([g, titulo]) => {
                const lista = d.tareas.filter((t) => t.grupo === g)
                if (!lista.length) return null
                return (
                  <div key={g}>
                    <div className="eyebrow" style={{ margin: '10px 0 4px' }}>{titulo} · {lista.length}</div>
                    {lista.map((t) => (
                      <div className="item" key={t.id}><span className={`due ${t.clase}`.trim()}>{t.texto}</span><div><Link href={t.href} style={{ color: 'inherit', textDecoration: 'none' }}><div className="t">{t.titulo}</div><div className="w">{t.detalle}</div></Link></div><TareaHecho id={t.id} deshabilitado={enVerComo} /></div>
                    ))}
                  </div>
                )
              })}
          </div>
          <div style={{ display: 'grid', gap: 18, minWidth: 0 }}>
            <div className="panel">
              <h2>Clientes a cuidar</h2>
              <p className="help">Revisa los avisos pendientes de tus clientes.</p>
              {d.cuidar == null ? (
                <>
                  <div className="empty">{vista.puede.avisosMargen
                    ? 'Aún no hay avisos disponibles.'
                    : 'Aún no hay clientes asignados a tu usuario.'}</div>
                  <details className="fold">
                    <summary>Detalle de los avisos</summary>
                    <div className="foldbody muted">{vista.puede.avisosMargen
                      ? 'Rentabilidad aún no tiene un cálculo guardado.'
                      : 'Falta enlazar el comercial de ISP Gestión con los usuarios del panel.'}</div>
                  </details>
                </>
              ) : (
                <>
                  {d.cuidar.items.length === 0
                    ? <div className="empty">No hay avisos pendientes en la información disponible.</div>
                    : d.cuidar.items.map((r, i) => (
                      <div className="item" key={i}><span className={`m ${r.nivel === 'bad' ? 'bad' : 'low'}`}>{r.nivel === 'bad' ? 'riesgo' : 'atención'}</span><div><div className="t">{r.nombre}</div><div className="w">{r.texto}</div></div>
                        {vista.puede.importesMargen ? <Link className="btn small" href="/admin/rentabilidad">Ver rentabilidad</Link> : <Link className="btn small" href={`/admin/crm/contactos?search=${encodeURIComponent(r.nombre)}`}>Ver ficha</Link>}
                      </div>
                    ))}
                  <details className="fold">
                    <summary>Detalle de los avisos</summary>
                    <div className="foldbody muted">Información de Rentabilidad de {d.cuidar.mes}.{vista.puede.importesMargen ? '' : ' Sin importes: los márgenes los ve el superadmin.'}</div>
                  </details>
                </>
              )}
            </div>
            <details className="fold">
              <summary>Leads nuevos por origen</summary>
              <div className="foldbody">
              <p className="help">Últimos 30 días.{vista.alcance === 'MIO' ? ' Los asignados a ti.' : ' Todo lo que entra por la web y el asistente.'}</p>
              {d.origenes.length === 0
                ? <div className="empty">Sin leads nuevos en los últimos 30 días.</div>
                : (
                  <div className="chart">
                    <svg viewBox={`0 0 ${W} ${d.origenes.length * rh + 8}`} role="img" aria-label="Leads por origen">
                      {d.origenes.map((s, k) => {
                        const y = k * rh + 4, w = (W - pl - 40) * s.n / maxOrigen
                        return (<g key={s.etiqueta}><text x={pl - 8} y={y + 14} textAnchor="end" className="lbl">{s.etiqueta}</text><rect x={pl} y={y + 3} width={w} height={14} rx={3} fill="var(--accent)" /><text x={pl + w + 6} y={y + 14}>{s.n}</text></g>)
                      })}
                    </svg>
                  </div>
                )}
              </div>
            </details>
          </div>
        </div>

        <div className="panel">
          <h2>Ventas en curso</h2>
          <p className="help">Consulta el importe y el avance{vista.alcance === 'MIO' ? ' de tus ventas' : ' de las ventas'}. Pulsa un nombre para continuar.</p>
          {d.pipelines.length === 0
            ? <div className="empty">Aún no hay ventas en curso en el panel.</div>
            : <div className="tablewrap" role="region" aria-label="Ventas en curso" tabIndex={0}>
              <table className="ventas-table">
                <caption className="sr-only">Ventas en curso por producto, con su avance e importe en negociación</caption>
                <thead><tr><th scope="col">Venta</th><th scope="col" className="n">Abiertas</th><th scope="col">Avance</th><th scope="col" className="n">En negociación</th></tr></thead>
                <tbody>{d.pipelines.map((p) => {
                  const tot = p.total + p.ganados
                  return (
                    <tr key={p.id}>
                      <th scope="row"><Link href={`/admin/crm/pipelines?pipeline=${encodeURIComponent(p.id)}`} title="Abrir ventas en curso">{p.nombre}</Link></th>
                      <td className="n">{n0(p.total)}</td>
                      <td><div className="pbar" role="img" aria-label={`${p.etapas.map((e) => `${e.nombre}: ${e.n}`).join('; ')}; ganadas este mes: ${p.ganados}`}>
                        {tot > 0 && p.etapas.map((e, i) => e.n > 0 && <span key={i} style={{ width: `${100 * e.n / tot}%`, background: COLORES_ETAPA[Math.min(i, COLORES_ETAPA.length - 1)] }} title={`${e.nombre}: ${e.n}`} />)}
                        {p.ganados > 0 && <span style={{ width: `${100 * p.ganados / tot}%`, background: 'var(--good)' }} title={`Ganado este mes: ${p.ganados}`} />}
                      </div></td>
                      <td className="n">{fmtEur(p.valor)}</td>
                    </tr>
                  )
                })}</tbody>
              </table>
            </div>}
          <details className="fold ventas-detalle">
            <summary>Cómo leer el avance</summary>
            <div className="foldbody stages">
              {COLORES_ETAPA.slice(0, Math.max(1, Math.min(maxEtapas, 4))).map((c, i, a) => <span key={i}><i style={{ background: c }} />{i === 0 ? 'Primera etapa' : i === a.length - 1 ? 'Etapas finales' : `Etapa ${i + 1}`}</span>)}
              <span><i style={{ background: 'var(--good)' }} />Ganado este mes</span>
              <span>Importe: valor de las ventas en negociación.</span>
            </div>
          </details>
          {d.porComercial && (
            <details className="fold ventas-detalle">
              <summary>Por comercial</summary>
              <div className="foldbody">
              {d.porComercial.length === 0
                ? <div className="empty">Sin negocios abiertos en el equipo.</div>
                : (
                  <div className="tablewrap"><table><caption className="sr-only">Ventas del equipo por comercial</caption><thead><tr><th scope="col">Comercial</th><th scope="col" className="n">Abiertos</th><th scope="col" className="n">En negociación</th><th scope="col" className="n">Ventas previstas</th></tr></thead>
                    <tbody>{d.porComercial.map((c) => <tr key={c.nombre}><td>{c.nombre}</td><td className="n">{c.n}</td><td className="n">{fmtEur(c.valor)}</td><td className="n">{fmtEur(c.ponderado)}</td></tr>)}</tbody></table></div>
                )}
              </div>
            </details>
          )}
        </div>

        <details className="fold">
          <summary>Más información</summary>
          <div className="foldbody g3">
          <div className="panel">
            <h2>Base de contactos</h2>
            <div className="seg3"><div><span className="small muted">Particulares</span><b>{n0(d.base.particulares)}</b></div><div><span className="small muted">Empresas</span><b>{n0(d.base.empresas)}</b></div><div><span className="small muted">Partners</span><b>{n0(d.base.partners)}</b></div></div>
            <p className="small muted" style={{ margin: '10px 0 0' }}>Clientes con ficha tipificada. Los {n0(d.subnav.contactos)} contactos incluyen leads y antiguos de HubSpot.</p>
          </div>
          {vista.puede.consentimiento && (
            <div className="panel">
              <h2>Newsletter y consentimiento</h2>
              {!d.consentimiento || d.consentimiento.total === 0
                ? <div className="empty">El consentimiento de HubSpot aún no está importado (se importa en producción con el OK de Víctor).</div>
                : (
                  <>
                    {([
                      [n0(d.consentimiento.consentimiento), 'Con consentimiento registrado', 'Se les puede enviar newsletter'],
                      [d.clientesActuales == null ? '—' : n0(d.clientesActuales), 'Clientes actuales', d.clientesActuales == null ? 'Pendiente de importar de ISP Gestión' : 'Se les puede enviar sobre servicios parecidos, con baja en cada envío'],
                      [n0(d.consentimiento.sinBase), 'Sin base legal registrada', 'No se les puede escribir; el permiso se recoge en formularios y llamadas'],
                      [n0(d.consentimiento.rebote), 'Correos que rebotan', 'Fuera de todos los envíos'],
                    ] as const).map(([v, t, s]) => (
                      <div className="q" key={t}><span className="big">{v}</span><div><div className="t" style={{ fontWeight: 500 }}>{t}</div><div className="small muted">{s}</div></div><span /></div>
                    ))}
                    <p className="small muted" style={{ margin: '8px 0 0' }}>Pendiente de validar con el asesor de protección de datos.</p>
                  </>
                )}
            </div>
          )}
          {vista.puede.limpieza && d.limpieza && (
            <div className="panel">
              <h2>Limpieza de datos pendiente</h2>
              <div className="q"><span className="big">{d.limpieza.vinculos == null ? '—' : n0(d.limpieza.vinculos)}</span><div className="small">{d.limpieza.vinculos == null ? 'Coincidencias entre ISP y fichas: aún no se ha importado ISP' : 'Coincidencias entre ISP y fichas por confirmar'}</div>{vista.puede.vinculosIsp && importacionesAbiertas ? <Link className="btn small" href="/admin/crm/isp/vinculos-bloque">Revisar coincidencias</Link> : <span />}</div>
              <div className="q"><span className="big">{d.limpieza.sinEmail == null ? '—' : n0(d.limpieza.sinEmail)}</span><div className="small">{d.limpieza.sinEmail == null ? 'Clientes sin correo: se calcula al importar ISP' : 'Clientes sin correo electrónico'}</div>{d.limpieza.sinEmail ? <Link className="btn small" href="/admin/clientes">Completar</Link> : <span />}</div>
              <div className="q"><span className="big">—</span><div className="small">Notas, reuniones y tareas de HubSpot sin ficha: se cuentan al simular el historial</div>{vista.puede.importarIsp && importacionesAbiertas ? <Link className="btn small" href="/admin/crm/hubspot-historial">Simular</Link> : <span />}</div>
              <div className="q"><span className="big">{d.brevoListasIO}</span><div className="small">Listas de Brevo marcadas como de IO; el resto de la cuenta del grupo queda bloqueado hasta clasificarlo</div><span /></div>
            </div>
          )}
          </div>
        </details>
      </main>
    </div>
  )
}

/** Una reunión de Outlook en «Mi día»: hora, asunto, Teams, Outlook y fichas del CRM que coinciden. */
function ReunionOutlook({ m }: { m: ReunionAgenda }) {
  return (
    <div className="item">
      <span className="time">{m.hora}</span>
      <div>
        <div className="t">{m.asunto}</div>
        <div className="w">
          {m.fichas.length
            ? m.fichas.map((f, i) => <span key={f.href}>{i ? ' · ' : ''}<Link href={f.href}>{f.nombre}</Link>{f.tipo === 'empresa' ? ' (empresa)' : ''}</span>)
            : 'Ningún asistente coincide con una ficha del CRM'}
        </div>
      </div>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
        {m.teamsJoinUrl ? <a className="btn small primary" href={m.teamsJoinUrl} target="_blank" rel="noopener noreferrer">Teams</a> : null}
        {m.webLink ? <a className="btn small" href={m.webLink} target="_blank" rel="noopener noreferrer">Outlook</a> : null}
      </div>
    </div>
  )
}
