'use client'
import { useCallback, useEffect, useState } from 'react'

type Propuesta = {
  id: string; motivo: string; confianza: string; estado: string; destino: string
  destinoNif: string | null
  cliente: { codigo: string; nombre: string; docNormalizado: string | null }
}
type Lista = { total: number; pagina: number; porPagina: number; vinculos: Propuesta[]; aviso?: string }
const motivoTexto: Record<string, string> = {
  NIF: 'Mismo NIF', EMAIL: 'Mismo correo', NOMBRE: 'Nombre parecido', CODIGO: 'Misma cuenta de ISP',
  ID_ISP_CODIGO_DISTINTO: 'Cuenta de ISP con otro código', EMAIL_EN_OTRO_CLIENTE: 'Correo compartido', SIN_CANDIDATO: 'Sin coincidencia',
}
const confianzaTexto: Record<string, string> = { ALTA: 'Alta', MEDIA: 'Media', BAJA: 'Por revisar' }
export default function CrmIspRevisionVinculos() {
  const [lista, setLista] = useState<Lista | null>(null)
  const [estado, setEstado] = useState('PENDIENTE')
  const [confianza, setConfianza] = useState('')
  const [motivo, setMotivo] = useState('')
  const [pagina, setPagina] = useState(1)
  const [error, setError] = useState<string | null>(null)
  const [cargando, setCargando] = useState(false)
  const [recarga, setRecarga] = useState(0)
  const cargar = useCallback(async (signal: AbortSignal) => {
    setCargando(true); setError(null)
    try {
      const q = new URLSearchParams({ tipo: 'CRM_EMPRESA', estado, pagina: String(pagina) })
      if (confianza) q.set('confianza', confianza)
      if (motivo) q.set('motivo', motivo)
      const r = await fetch(`/api/admin/crm/isp/vinculos?${q}`, { cache: 'no-store', signal })
      const data = await r.json()
      if (!r.ok || data.aviso || !Array.isArray(data.vinculos)) throw new Error('No se pueden leer las propuestas ahora.')
      if (signal.aborted) return
      setLista(data)
    } catch { if (!signal.aborted) { setLista(null); setError('No se pueden leer las propuestas ahora.') } }
    finally { if (!signal.aborted) setCargando(false) }
  }, [estado, confianza, motivo, pagina])
  useEffect(() => { const c = new AbortController(); void cargar(c.signal); return () => c.abort() }, [cargar, recarga])
  const filtrar = (setter: (v: string) => void, value: string) => { setter(value); setPagina(1); setLista(null) }
  return <section className="panel" aria-labelledby="revision-empresas">
    <div className="row" style={{ justifyContent: 'space-between', marginBottom: 12 }}>
      <div><h2 id="revision-empresas">Empresas por revisar</h2><p className="small muted" style={{ margin: 0 }}>Compara cada cliente con la empresa propuesta. Sólo Víctor confirma los vínculos.</p></div>
      <button type="button" className="btn small" onClick={() => setRecarga(n => n + 1)} disabled={cargando}>Actualizar</button>
    </div>
    <div className="row" style={{ gap: 12, marginBottom: 12 }}>
      <label className="small">Estado <select className="f" value={estado} onChange={e => filtrar(setEstado, e.target.value)}><option value="PENDIENTE">Por revisar</option><option value="CONFIRMADO">Confirmadas</option><option value="DESCARTADO">Descartadas</option></select></label>
      <label className="small">Coincidencia <select className="f" value={confianza} onChange={e => filtrar(setConfianza, e.target.value)}><option value="">Todas</option><option value="ALTA">Alta</option><option value="MEDIA">Media</option><option value="BAJA">Por revisar</option></select></label>
      <label className="small">Motivo <select className="f" value={motivo} onChange={e => filtrar(setMotivo, e.target.value)}><option value="">Todos</option><option value="NIF">Mismo NIF</option><option value="NOMBRE">Nombre parecido</option><option value="EMAIL">Mismo correo</option><option value="CODIGO">Misma cuenta de ISP</option></select></label>
    </div>
    {error ? <div className="alert"><span role="status">{error}</span><button type="button" className="btn small" onClick={() => setRecarga(n => n + 1)}>Reintentar</button></div>
      : lista ? <>
        <p className="small muted" role="status">{lista.total.toLocaleString('es-ES')} propuestas{estado === 'PENDIENTE' ? ' por revisar' : ''}.</p>
        <div className="tablewrap"><table><thead><tr><th>Cliente de ISP</th><th>Empresa propuesta</th><th>Coincidencia</th><th>Detalle</th></tr></thead>
          <tbody>{lista.vinculos.length ? lista.vinculos.map(p => <tr key={p.id}>
            <td><b>{p.cliente.nombre}</b><div className="small muted">Cuenta {p.cliente.codigo}</div></td>
            <td>{p.destino}</td>
            <td><span className={`st ${p.estado === 'CONFIRMADO' ? '' : 'w'}`}>{p.estado === 'CONFIRMADO' ? 'Confirmada' : confianzaTexto[p.confianza] || 'Por revisar'}</span><div className="small muted">{motivoTexto[p.motivo] || 'Revisión manual'}</div></td>
            <td><details><summary>Comparar NIF</summary><p className="small">Cliente de ISP: {p.cliente.docNormalizado || 'Sin NIF'}.</p><p className="small">Empresa propuesta: {p.destinoNif || 'Sin NIF'}.</p><p className="small muted">{p.estado === 'CONFIRMADO' ? 'El vínculo ya está confirmado.' : 'Comprueba ambos NIF y el nombre. Si hay diferencias, comunícalas a Víctor.'}</p></details></td>
          </tr>) : <tr><td colSpan={4}>No hay propuestas con este filtro.</td></tr>}</tbody>
        </table></div>
        <div className="row" style={{ justifyContent: 'space-between', marginTop: 12 }}><button type="button" className="btn small" disabled={pagina <= 1 || cargando} onClick={() => setPagina(n => n - 1)}>Anterior</button><span className="small">Página {pagina}</span><button type="button" className="btn small" disabled={pagina * lista.porPagina >= lista.total || cargando} onClick={() => setPagina(n => n + 1)}>Siguiente</button></div>
      </> : <p className="small muted" role="status">Leyendo propuestas…</p>}
  </section>
}
