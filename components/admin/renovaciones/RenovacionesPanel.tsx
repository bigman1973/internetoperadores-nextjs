'use client'
import { useEffect, useMemo, useState } from 'react'
import type { AvisoRenovacion, RenovacionesDTO, ServicioRenovacion } from '@/lib/renovaciones/core'
import { normalizar } from '@/lib/renovaciones/core'
import { parseRenovaciones } from '@/lib/renovaciones/response'
import './renovaciones.css'
const dinero = (c: number | null) => c === null ? 'sin dato' : new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' }).format(c / 100)
const fecha = (s: string | null) => s ? `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}` : 'sin dato'
const per = (s: string) => ({ MENSUAL: 'Mensual', TRIMESTRAL: 'Trimestral', SEMESTRAL: 'Semestral', ANUAL: 'Anual', OTRA: 'Por confirmar', SIN_DATO: 'sin dato' })[s] ?? 'sin dato'
const estados = { SIN_FACTURAR: 'Periodo sin facturar', REVISAR: 'Revisar facturación', PENDIENTE: 'Pendiente', FACTURADO: 'Facturado' }
type Vista = 'proximos' | 'inventario' | 'sin-facturar'
function Aviso({ a }: { a: AvisoRenovacion }) {
  const plazo = a.dias < 0 ? `Hace ${Math.abs(a.dias)} días` : a.dias === 0 ? 'Hoy' : `En ${a.dias} días`
  return <article className={`m5-card m5-${a.estado.toLowerCase()}`}>
    <div className="m5-card-top"><span className="m5-kind">{a.tipo === 'RENOVACION' ? 'Renovación del proveedor' : 'Factura a emitir'}</span><span className="m5-badge">{estados[a.estado]}</span></div>
    <h3>{a.cliente}</h3><p className="m5-product">{a.producto}{a.contrato ? ` · Contrato ${a.contrato}` : ''}</p>
    <div className="m5-card-main"><div><strong>{fecha(a.fecha)}</strong><span>{plazo} · {a.dias <= 30 ? 'Aviso de 30 días' : a.dias <= 60 ? 'Aviso de 60 días' : 'Más adelante'}</span></div><div><strong>{a.tipo === 'FACTURA' ? dinero(a.importeCentimos) : 'Por confirmar'}</strong><span>{a.tipo === 'FACTURA' ? 'Importe previsto sin IVA' : 'Coste de renovación'}</span></div></div>
    {a.periodoInicio && <p className="m5-period">Periodo previsto: {fecha(a.periodoInicio)} — {fecha(a.periodoFin)}</p>}
    <p>{a.mensaje}</p>
    {a.facturas.length > 0 && <p className="m5-muted">Encontrado: {a.facturas.map(f => f.numero).filter((n, i, list) => list.indexOf(n) === i).join(', ')}</p>}
    <a className="m5-link" href="/admin/facturacion#facturas">{a.estado === 'FACTURADO' ? 'Ver factura en Facturación' : 'Comprobar en Facturación'} <span aria-hidden="true">→</span></a>
  </article>
}
function Servicio({ s }: { s: ServicioRenovacion }) {
  return <article className="m5-card">
    <div className="m5-card-top"><span className="m5-kind">{s.producto}</span><span className="m5-badge m5-neutral">{per(s.periodicidad)}</span></div>
    <h3>{s.cliente}</h3><p className="m5-product">{s.contrato ? `Contrato ${s.contrato}` : 'Sin contrato identificado'} · {s.proveedor || 'Proveedor sin dato'}</p>
    <dl className="m5-data"><div><dt>Cantidad</dt><dd>{s.cantidad === null ? 'sin dato' : s.cantidad}{s.componentes?.length ? ' Google' : ''}</dd></div><div><dt>Inicio</dt><dd>{fecha(s.inicio)}</dd></div><div><dt>Fin de contrato</dt><dd>{fecha(s.fin)}</dd></div><div><dt>Renovación proveedor</dt><dd>{fecha(s.renovacionProveedor)}</dd></div><div><dt>Venta registrada</dt><dd>{dinero(s.ventaCentimos)}</dd></div><div><dt>Coste de referencia</dt><dd>{dinero(s.costeCentimos)}</dd></div></dl>
    {s.componentes && <div className="m5-components">{s.componentes.map(c => <p key={c.nombre}><strong>{c.nombre}: {c.cantidad} usuarios</strong><span>{dinero(c.precioMensualCentimos)} / usuario / mes · {dinero(c.importeCentimos)} previstos por trimestre</span></p>)}</div>}
    {s.cambioDesde && <p className="m5-change">Mensual desde {fecha(s.cambioDesde)}. En origen: {per(s.periodicidadOrigen)}.</p>}
    <details><summary>Ver origen y qué falta comprobar</summary><p className="m5-muted">{s.fuente}</p>{s.notas.map((n, i) => <p key={i}>{n}</p>)}</details>
  </article>
}
export function RenovacionesView({ dto, recargar, cargando = false }: { dto: RenovacionesDTO; recargar?: () => void; cargando?: boolean }) {
  const [vista, setVista] = useState<Vista>('proximos'), [busqueda, setBusqueda] = useState(''), [proveedor, setProveedor] = useState(''), [ventana, setVentana] = useState('60')
  const pendientes = dto.avisos.filter(a => a.estado !== 'FACTURADO')
  const en30 = pendientes.filter(a => a.dias >= 0 && a.dias <= 30).length, en60 = pendientes.filter(a => a.dias > 30 && a.dias <= 60).length
  const sinFacturar = pendientes.filter(a => a.estado === 'SIN_FACTURAR'), revisar = pendientes.filter(a => a.estado === 'REVISAR')
  const borges = dto.servicios.find(s => s.contrato === '2553' && s.componentes?.length === 2 && normalizar(s.nif) === 'P2507000D')
  const urgente = dto.avisos.find(a => a.servicioId === borges?.id && a.tipo === 'FACTURA' && a.fecha === '2027-01-01')
  const servicios = useMemo(() => new Map(dto.servicios.map(s => [s.id, s])), [dto])
  const matches = (s: ServicioRenovacion) => (!busqueda || normalizar(`${s.cliente} ${s.contrato ?? ''} ${s.producto}`).includes(normalizar(busqueda))) && (!proveedor || s.proveedor === proveedor)
  const items = dto.servicios.filter(matches)
  const avisos = dto.avisos.filter(a => { const s = servicios.get(a.servicioId); return s && matches(s) && (vista === 'sin-facturar' ? ['SIN_FACTURAR', 'REVISAR'].includes(a.estado) && a.dias <= 0 : a.dias >= 0 && (ventana === 'todos' || a.dias <= Number(ventana))) })
  const vendors = [...new Set(dto.servicios.map(s => s.proveedor).filter(Boolean))].sort()
  return <main className="m5-panel">
    <header className="m5-header"><div><p className="m5-eyebrow">FACTURACIÓN · SOLO LECTURA</p><h1>Renovaciones y próximas facturas</h1><p>Qué vence, qué hay que facturar y qué falta comprobar.</p></div>{recargar && <button className="m5-button" onClick={recargar} disabled={cargando}>{cargando ? 'Actualizando…' : 'Actualizar datos'}</button>}</header>
    <p className="m5-readonly">ISP manda. Esta pantalla consulta los datos guardados; no cambia contratos, no renueva servicios y no emite facturas.</p>
    {urgente && <section className="m5-urgent" aria-labelledby="m5-urgent-title"><div><span className="m5-badge">{urgente.estado === 'FACTURADO' ? 'Ya aparece en Facturación' : 'Atención · 1 de enero'}</span><h2 id="m5-urgent-title">Google de Borges Blanques</h2><p>Próxima factura: <strong>01/01/2027</strong> · Contrato <strong>2553</strong></p><p>56 usuarios de Google + 6 de Fira de l’Oli a 8,10 € por usuario y mes.</p><p className="m5-urgent-money"><strong>{dinero(urgente.importeCentimos)}</strong> previstos por trimestre, sin IVA</p><p>Previsión enero–marzo según el encargo de Víctor. Comprueba las cantidades, la cuota y ambas líneas antes de facturar; el precio registrado en ISP se conserva.</p><a className="m5-link" href="/admin/facturacion#facturas">Comprobar en Facturación <span aria-hidden="true">→</span></a></div><div className="m5-urgent-date"><strong>01</strong><span>ENE 2027</span><span>{urgente.dias >= 0 ? `En ${urgente.dias} días` : 'Revisar este periodo'}</span></div></section>}
    <section className="m5-kpis" aria-label="Resumen de avisos"><div><span>En los próximos 30 días</span><strong>{en30}</strong></div><div><span>Entre 31 y 60 días</span><strong>{en60}</strong></div><div><span>Periodos sin facturar</span><strong>{dto.cobertura.completa ? sinFacturar.length : 'sin dato'}</strong></div><div><span>Por revisar</span><strong>{revisar.length}</strong></div></section>
    {!dto.cobertura.completa && <p className="m5-warning" role="status">No se ha podido comprobar toda Facturación. Los periodos se dejan en revisión; no se muestran ceros seguros.</p>}
    <nav className="m5-tabs" aria-label="Vista de renovaciones">{([['proximos', 'Próximos vencimientos y facturas'], ['inventario', 'Inventario'], ['sin-facturar', 'Periodos sin facturar']] as const).map(([v, label]) => <button key={v} onClick={() => setVista(v)} aria-pressed={vista === v}>{label}</button>)}</nav>
    <div className="m5-filters"><label>Buscar cliente o contrato<input type="search" aria-label="Buscar cliente o contrato" placeholder="Nombre, contrato o producto" value={busqueda} onChange={e => setBusqueda(e.target.value)} /></label><label>Proveedor<select aria-label="Proveedor" value={proveedor} onChange={e => setProveedor(e.target.value)}><option value="">Todos los proveedores</option>{vendors.map(v => <option key={v} value={v}>{v}</option>)}</select></label>{vista === 'proximos' && <label>Cuándo<select aria-label="Cuándo" value={ventana} onChange={e => setVentana(e.target.value)}><option value="30">Próximos 30 días</option><option value="60">Próximos 60 días</option><option value="todos">También más adelante</option></select></label>}</div>
    <section aria-label={vista === 'inventario' ? 'Servicios del inventario' : 'Listado de avisos'}>
      <div className="m5-list-title"><h2>{vista === 'inventario' ? 'Licencias y servicios no mensuales' : vista === 'sin-facturar' ? 'Comprueba estos periodos' : 'Próximos vencimientos y facturas a emitir'}</h2><span>{vista === 'inventario' ? items.length : avisos.length} {vista === 'inventario' ? 'servicios' : 'avisos'}</span></div>
      {vista === 'sin-facturar' && <p className="m5-muted">Últimos 12 meses. Un periodo sin línea identificada se avisa para revisión; no se crea una factura automáticamente.</p>}
      <div className="m5-grid">{vista === 'inventario' ? items.map(s => <Servicio key={s.id} s={s} />) : avisos.map(a => <Aviso key={a.id} a={a} />)}</div>
      {(vista === 'inventario' ? items.length === 0 : avisos.length === 0) && <div className="m5-empty"><h3>{busqueda || proveedor ? 'No hay resultados con estos filtros' : 'No hay avisos en esta vista'}</h3><p>{busqueda || proveedor ? 'Prueba con otro cliente o quita los filtros.' : 'Puedes consultar el inventario o ampliar el plazo.'}</p></div>}
    </section>
    <footer className="m5-footer"><p>Comprobado el {fecha(dto.fecha)}. Avisos visibles a 60 y 30 días; sin envío de correos.</p><details><summary>Qué datos se han consultado</summary><ul>{dto.cobertura.fuentes.map(f => <li key={f}>{f}</li>)}</ul>{dto.cobertura.notas.map(n => <p key={n}>{n}</p>)}</details><p><a className="m5-link" href="/admin/facturacion">Volver a Facturación <span aria-hidden="true">→</span></a></p></footer>
  </main>
}
export default function RenovacionesPanel() {
  const [dto, setDto] = useState<RenovacionesDTO | null>(null), [error, setError] = useState(''), [cargando, setCargando] = useState(true), [revision, setRevision] = useState(0)
  useEffect(() => {
    let alive = true
    const controller = new AbortController(); setCargando(true); setError(''); setDto(null)
    const timeout = setTimeout(() => controller.abort(), 25000)
    void (async () => {
      try {
        const res = await fetch('/api/admin/renovaciones', { cache: 'no-store', credentials: 'same-origin', signal: controller.signal })
        const raw = await res.json(), parsed = parseRenovaciones(raw)
        if (!alive || controller.signal.aborted) return
        if (!res.ok || !parsed) { setError(typeof raw?.error === 'string' ? raw.error : 'La respuesta no es válida. No se muestra ninguna cifra parcial.'); return }
        setDto(parsed)
      } catch { if (alive) setError(controller.signal.aborted ? 'La consulta ha tardado demasiado. Inténtalo de nuevo.' : 'No se ha podido contactar con el servidor. Inténtalo de nuevo.') }
      finally { clearTimeout(timeout); if (alive) setCargando(false) }
    })()
    return () => { alive = false; clearTimeout(timeout); controller.abort() }
  }, [revision])
  if (dto) return <RenovacionesView dto={dto} recargar={() => setRevision(n => n + 1)} cargando={cargando} />
  return <main className="m5-panel"><h1>Renovaciones y próximas facturas</h1>{error ? <div className="m5-warning" role="alert"><p>{error}</p><button className="m5-button" onClick={() => setRevision(n => n + 1)}>Volver a intentar</button></div> : <p role="status">Comprobando contratos y facturas…</p>}</main>
}
