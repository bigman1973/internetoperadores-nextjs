/** ISP manda: planificación pura. Sin BD, proveedores, escrituras ni datos sintéticos persistidos. */
import { createHash } from 'node:crypto'
import type {
  IspMandaAccion, IspMandaCliente, IspMandaDecision, IspMandaDestino,
  IspMandaPlan, IspMandaPropuesta, IspMandaSnapshot,
} from './area1-isp-manda-types'

export class ErrorIspManda extends Error {
  readonly codigo: string
  constructor(readonly code: string, mensaje: string) {
    super(mensaje)
    this.name = 'ErrorIspManda'
    this.codigo = code
  }
}

/** Misma regla fiscal que crm-isp-import-core; no importa XLSX ni nombres comerciales. */
export function normalizarNombre(v: unknown): string | null {
  const s = String(v ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toUpperCase()
    .replace(/\b(S\.?L\.?U?|S\.?A\.?U?|S\.?C\.?P|S\.?COOP|SLL|SLP)\b\.?/g, ' ')
    .replace(/[^A-Z0-9]+/g, ' ').trim()
  return s || null
}
export function normalizarDocumento(v: unknown): string | null {
  let s = String(v ?? '').toUpperCase().replace(/[^0-9A-Z]/g, '')
  if (s.startsWith('ES') && s.length === 11) s = s.slice(2)
  return s || null
}

const VERSION = 'isp-manda-v1' as const
type Categoria = IspMandaAccion['categoria']
type Documento = { valor: string | null; conflicto: boolean; todos: string[] }
const comparar = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0
const ordenIds = <T extends { id: string }>(rows: T[]): T[] => [...rows].sort((a, b) => comparar(a.id, b.id))
const tipos: Record<string, Categoria> = {
  CRM_EMPRESA: 'EMPRESA', CREAR_EMPRESA: 'EMPRESA',
  CRM_CONTACTO: 'CONTACTO', CREAR_CONTACTO: 'CONTACTO', CLIENTE_WEB: 'WEB',
}
const tipoEnlace: Record<Categoria, string> = { EMPRESA: 'CRM_EMPRESA', CONTACTO: 'CRM_CONTACTO', WEB: 'CLIENTE_WEB' }
const tipoCrear: Record<'EMPRESA' | 'CONTACTO', string> = { EMPRESA: 'CREAR_EMPRESA', CONTACTO: 'CREAR_CONTACTO' }

function documento(values: Array<string | null | undefined>): Documento {
  const todos = [...new Set(values.map(normalizarDocumento).filter((v): v is string => v !== null))].sort(comparar)
  return { valor: todos.length === 1 ? todos[0] : null, conflicto: todos.length > 1, todos }
}
const docCliente = (c: IspMandaCliente) => documento([c.cif, c.nif, c.docNormalizado])
const docDestino = (d: IspMandaDestino, personal = false) => documento([d.nif, d.docNormalizado, ...(personal ? [d.documentoPersonal] : [])])
const nombreFiscal = (v: string | null) => v && !v.includes('@') ? normalizarNombre(v) : null

/** Incluye también documentos contradictorios: nunca desaparecen del índice de ambigüedad. */
function contarDocumentos<T>(rows: T[], obtener: (row: T) => Documento): Map<string, number> {
  const out = new Map<string, number>()
  for (const row of rows) for (const doc of obtener(row).todos) out.set(doc, (out.get(doc) || 0) + 1)
  return out
}
function contarValores<T>(rows: T[], obtener: (row: T) => string | null | undefined): Map<string, number> {
  const out = new Map<string, number>()
  for (const row of rows) {
    const v = obtener(row)
    if (v) out.set(v, (out.get(v) || 0) + 1)
  }
  return out
}
function validarIds<T>(rows: T[], obtener: (row: T) => unknown): void {
  const ids = new Set<string>()
  for (const row of rows) {
    const id = obtener(row)
    if (typeof id !== 'string' || !id.trim() || id !== id.trim()) throw new ErrorIspManda('ID_INVALIDO', 'El snapshot contiene una clave inválida.')
    if (ids.has(id)) throw new ErrorIspManda('ID_DUPLICADO', 'El snapshot contiene claves duplicadas.')
    ids.add(id)
  }
}
function validar(snapshot: IspMandaSnapshot): void {
  if (!snapshot || !['clientes', 'empresas', 'contactos', 'web', 'propuestas', 'empresaWeb'].every(k => Array.isArray(snapshot[k as keyof IspMandaSnapshot]))) {
    throw new ErrorIspManda('SNAPSHOT_INVALIDO', 'Snapshot incompleto.')
  }
  if (!snapshot.fechaReferencia || !Number.isFinite(Date.parse(snapshot.fechaReferencia))) {
    throw new ErrorIspManda('FECHA_REFERENCIA_INVALIDA', 'Fecha de referencia inválida.')
  }
  for (const rows of [snapshot.clientes, snapshot.empresas, snapshot.contactos, snapshot.web, snapshot.propuestas]) validarIds<{ id: string }>(rows, r => r?.id)
  validarIds(snapshot.clientes, c => c.ispClienteId)
  const sources = new Set(snapshot.clientes.map(c => c.id))
  for (const c of snapshot.clientes) {
    if (c.segmentoCrm !== 'EMPRESA' && c.segmentoCrm !== 'PARTICULAR') throw new ErrorIspManda('SEGMENTO_DESCONOCIDO', 'Segmento ISP no soportado por esta regla.')
    if (c.fechaFin && !Number.isFinite(Date.parse(c.fechaFin))) throw new ErrorIspManda('FECHA_FIN_INVALIDA', 'Fecha de baja ISP inválida.')
    if (c.clienteWebId !== null && (!Number.isSafeInteger(c.clienteWebId) || c.clienteWebId < 1)) throw new ErrorIspManda('ID_INVALIDO', 'Enlace WEB previo inválido.')
  }
  for (const p of snapshot.propuestas) {
    if (!sources.has(p.ispClienteRowId)) throw new ErrorIspManda('SOURCE_FALTA', 'Una propuesta referencia una cuenta ISP ausente del snapshot.')
    if (!Object.hasOwn(tipos, p.tipo)) throw new ErrorIspManda('TIPO_PROPUESTA_DESCONOCIDO', 'Tipo de propuesta no soportado.')
  }
  for (const d of snapshot.web) if (!/^[1-9]\d*$/.test(d.id) || !Number.isSafeInteger(Number(d.id))) throw new ErrorIspManda('ID_INVALIDO', 'Destino WEB inválido.')
  const pares = new Set<string>()
  for (const link of snapshot.empresaWeb) {
    if (!link || typeof link.empresaId !== 'string' || !link.empresaId.trim() || !Number.isSafeInteger(link.clienteId) || link.clienteId < 1) {
      throw new ErrorIspManda('ID_INVALIDO', 'Relación empresa/WEB inválida.')
    }
    const par = JSON.stringify([link.empresaId, link.clienteId])
    if (pares.has(par)) throw new ErrorIspManda('ID_DUPLICADO', 'Relación empresa/WEB duplicada.')
    pares.add(par)
  }
}

/** Claves de objetos ordenadas; las tablas se ordenan por ID, sin alterar el snapshot recibido. */
function canonico(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'null'
  if (Array.isArray(v)) return `[${v.map(canonico).join(',')}]`
  const obj = v as Record<string, unknown>
  return `{${Object.keys(obj).sort(comparar).filter(k => obj[k] !== undefined).map(k => `${JSON.stringify(k)}:${canonico(obj[k])}`).join(',')}}`
}
function snapshotCanonico(snapshot: IspMandaSnapshot): IspMandaSnapshot {
  return {
    ...snapshot,
    clientes: ordenIds(snapshot.clientes), empresas: ordenIds(snapshot.empresas), contactos: ordenIds(snapshot.contactos),
    web: ordenIds(snapshot.web), propuestas: ordenIds(snapshot.propuestas),
    empresaWeb: [...snapshot.empresaWeb].sort((a, b) => comparar(a.empresaId, b.empresaId) || a.clienteId - b.clienteId),
  }
}

/**
 * Una acción por cuenta/categoría, y una decisión por cada propuesta PENDIENTE.
 * Toda creación es explícita, incluso titulares autónomos y cuentas con sólo propuestas WEB.
 * Sólo se enlazan destinos propuestos; los demás destinos sirven para probar unicidad/ocupación.
 * Los enlaces previos se conservan sin reinterpretarlos. No se toca ninguna propuesta ya resuelta.
 */
export function planificarReglaIspManda(snapshot: IspMandaSnapshot): IspMandaPlan {
  validar(snapshot)
  const pendientes = ordenIds(snapshot.propuestas.filter(p => p.estado === 'PENDIENTE'))
  const porCuenta = new Map<string, IspMandaPropuesta[]>()
  const decisiones = new Map<string, IspMandaDecision>()
  for (const p of pendientes) {
    porCuenta.set(p.ispClienteRowId, [...(porCuenta.get(p.ispClienteRowId) || []), p])
    decisiones.set(p.id, { id: p.id, accion: 'DESCARTAR', motivo: 'ALTERNATIVA_NO_ELEGIDA' })
  }
  const acciones: IspMandaAccion[] = []
  const avisos = new Set<string>()
  const sourceDocs = contarDocumentos(snapshot.clientes, docCliente)
  const sourceNames = contarValores(snapshot.clientes, c => nombreFiscal(c.nombre))
  const destDocs: Record<Categoria, Map<string, number>> = {
    EMPRESA: contarDocumentos(snapshot.empresas, d => docDestino(d)),
    CONTACTO: contarDocumentos(snapshot.contactos, d => docDestino(d, true)),
    WEB: contarDocumentos(snapshot.web, d => docDestino(d)),
  }
  const contactNames = contarValores(snapshot.contactos, d => nombreFiscal(d.nombre))
  const webIspIds = contarValores(snapshot.web, d => d.ispClienteId)
  const maps: Record<Categoria, Map<string, IspMandaDestino>> = {
    EMPRESA: new Map(snapshot.empresas.map(d => [d.id, d])),
    CONTACTO: new Map(snapshot.contactos.map(d => [d.id, d])),
    WEB: new Map(snapshot.web.map(d => [d.id, d])),
  }
  const referencia = Date.parse(snapshot.fechaReferencia)
  let titularesAutonomosCrear = 0

  const descartar = (p: IspMandaPropuesta, motivo: string) => decisiones.set(p.id, { id: p.id, accion: 'DESCARTAR', motivo })
  const confirmar = (p: IspMandaPropuesta, motivo: string) => decisiones.set(p.id, { id: p.id, accion: 'CONFIRMAR', motivo })

  for (const c of ordenIds(snapshot.clientes).filter(c => porCuenta.has(c.id))) {
    const propuestas = porCuenta.get(c.id)!
    const doc = docCliente(c), nombre = nombreFiscal(c.nombre)
    const baja = Boolean(c.fechaFin && Date.parse(c.fechaFin) <= referencia)
    const fueraServicio = baja || c.baneado || !c.presenteEnUltimoFichero
    if (baja) avisos.add(`BAJA_ISP: cuenta ${c.id}; se conserva/copia su ficha histórica, sin enlace nuevo.`)
    if (c.baneado) avisos.add(`BANEADO_ISP: cuenta ${c.id}; se conserva/copia su ficha histórica, sin enlace nuevo.`)
    if (!c.presenteEnUltimoFichero) avisos.add(`AUSENTE_ISP: cuenta ${c.id}; se conserva/copia su ficha histórica, sin enlace nuevo.`)
    if (doc.conflicto) avisos.add(`DOCUMENTOS_CONTRADICTORIOS: cuenta ${c.id}; no se enlaza por identidad.`)
    const autonomo = c.segmentoCrm === 'EMPRESA' && c.personaFisica
    const previos: Record<Categoria, string | null> = {
      EMPRESA: c.crmEmpresaId, CONTACTO: c.crmContactoId, WEB: c.clienteWebId === null ? null : String(c.clienteWebId),
    }
    const accionesCuenta = new Map<Categoria, IspMandaAccion>()
    const add = (categoria: Categoria, accion: IspMandaAccion['accion'], destinoId: string | null, p: IspMandaPropuesta | null, motivos: string[]) => {
      if (accionesCuenta.has(categoria)) throw new ErrorIspManda('ACCION_DUPLICADA', 'Plan inconsistente: categoría duplicada.')
      const a: IspMandaAccion = {
        key: `${c.id}:${categoria}`, ispClienteRowId: c.id, codigoIsp: c.codigo, nombreIsp: c.nombre,
        categoria, accion, destinoId, propuestaId: p?.id ?? null, motivos,
      }
      accionesCuenta.set(categoria, a)
      acciones.push(a)
    }
    const ocupado = (categoria: Categoria, d: IspMandaDestino): boolean => {
      if (d.ispClienteId && d.ispClienteId !== c.ispClienteId) return true
      return snapshot.clientes.some(otro => {
        if (otro.id === c.id) return false
        if (categoria === 'EMPRESA' && otro.crmEmpresaId === d.id) return true
        if (categoria === 'CONTACTO' && otro.crmContactoId === d.id) return true
        const web = categoria === 'WEB' ? Number(d.id) : d.clienteWebId
        if (web != null && otro.clienteWebId === web) return true
        return categoria === 'EMPRESA' && snapshot.empresaWeb.some(l => l.empresaId === d.id && otro.clienteWebId === l.clienteId)
      })
    }
    const evaluar = (categoria: Categoria, d: IspMandaDestino): string => {
      const dd = docDestino(d, categoria === 'CONTACTO')
      if (doc.conflicto || dd.conflicto) return 'DOCUMENTOS_CONTRADICTORIOS'
      if (fueraServicio) return 'SOURCE_NO_ACTIVO'
      if (!d.activo) return 'DESTINO_INACTIVO'
      if (d.segmentoCrm !== c.segmentoCrm) return 'SEGMENTO_INCOMPATIBLE'
      if (!nombre || nombre !== nombreFiscal(d.nombre)) return 'NOMBRE_FISCAL_DISTINTO_O_INVALIDO'
      if (ocupado(categoria, d)) return 'DESTINO_OCUPADO_OTRA_SOURCE'
      // ID ISP prevalece sobre código, incluso con candidatos de código incompatibles presentes.
      if (categoria === 'WEB' && d.ispClienteId === c.ispClienteId) {
        return webIspIds.get(c.ispClienteId) === 1 ? 'EXACTO_ID_ISP_NOMBRE' : 'ID_ISP_DESTINO_NO_UNICO'
      }
      if (categoria === 'CONTACTO') {
        const personal = normalizarDocumento(d.documentoPersonal)
        if (!personal || /^[ABCDEFGHJNPQRSUVW]\d{7}[0-9A-J]$/.test(personal)) return 'SIN_DOCUMENTO_PERSONAL_LOCAL'
        if (personal !== doc.valor) return 'DOCUMENTO_PERSONAL_DISTINTO'
        if (sourceNames.get(nombre) !== 1 || contactNames.get(nombre) !== 1) return 'NOMBRE_PERSONAL_NO_UNICO'
      }
      if (!doc.valor || doc.valor !== dd.valor) return 'NIF_DISTINTO_O_AUSENTE'
      if (sourceDocs.get(doc.valor) !== 1 || destDocs[categoria].get(doc.valor) !== 1) return 'DOCUMENTO_NO_UNICO'
      return categoria === 'CONTACTO' ? 'EXACTO_DOCUMENTO_PERSONAL_NOMBRE' : 'EXACTO_NIF_NOMBRE'
    }

    for (const categoria of ['EMPRESA', 'CONTACTO', 'WEB'] as const) {
      const ps = propuestas.filter(p => tipos[p.tipo] === categoria)
      if (previos[categoria] !== null) {
        add(categoria, 'CONSERVAR', previos[categoria], null, ['ENLACE_PREVIO_INALTERADO'])
        for (const p of ps) descartar(p, 'ENLACE_PREVIO_CONSERVADO_PROPUESTA_REDUNDANTE')
        continue
      }
      const necesaria = categoria === 'WEB' || (categoria === 'EMPRESA' ? c.segmentoCrm === 'EMPRESA' : c.segmentoCrm === 'PARTICULAR' || autonomo)
      if (!necesaria) {
        for (const p of ps) descartar(p, categoria === 'CONTACTO' ? 'EMPRESA_NO_REQUIERE_CONTACTO_GENERICO' : 'SEGMENTO_NO_REQUIERE_EMPRESA')
        continue
      }
      const candidatos = new Map<string, { destino: IspMandaDestino; p: IspMandaPropuesta; motivo: string }>()
      for (const p of ps.filter(p => p.tipo === tipoEnlace[categoria])) {
        const d = maps[categoria].get(p.destinoId)
        const motivo = !d ? 'DESTINO_NO_EXISTE' : categoria === 'CONTACTO' && autonomo ? 'AUTONOMO_REQUIERE_TITULAR_PROPIO' : evaluar(categoria, d)
        descartar(p, motivo.startsWith('EXACTO_') ? 'ALTERNATIVA_EXACTA_NO_ELEGIDA' : motivo)
        if (d && motivo.startsWith('EXACTO_') && !candidatos.has(d.id)) candidatos.set(d.id, { destino: d, p, motivo })
      }
      if (candidatos.size === 1) {
        const elegido = [...candidatos.values()][0]
        add(categoria, 'ENLAZAR', elegido.destino.id, elegido.p, [elegido.motivo, 'UNICIDAD_BILATERAL'])
        confirmar(elegido.p, elegido.motivo)
        for (const p of ps.filter(p => p.tipo.startsWith('CREAR_'))) descartar(p, 'CREAR_REDUNDANTE_DESTINO_EXACTO_UNICO')
      } else {
        if (candidatos.size > 1) {
          avisos.add(`VARIOS_DESTINOS_EXACTOS: cuenta ${c.id}, categoría ${categoria}; no se elige uno.`)
          for (const candidato of candidatos.values()) descartar(candidato.p, 'VARIOS_DESTINOS_EXACTOS')
        }
        if (categoria !== 'WEB') {
          const crear = ps.find(p => p.tipo === tipoCrear[categoria]) ?? null
          const motivos = ['FICHA_PROPIA_POR_ID_ISP', 'SIN_DESTINO_PROPUESTO_EXACTO_UNICO']
          if (fueraServicio) motivos.push('COPIA_HISTORICA_ISP')
          if (autonomo && categoria === 'CONTACTO') { motivos.push('TITULAR_AUTONOMO_EXPLICITO'); titularesAutonomosCrear++ }
          add(categoria, 'CREAR', null, crear, motivos)
          if (crear) confirmar(crear, autonomo && categoria === 'CONTACTO' ? 'CREAR_TITULAR_AUTONOMO' : 'CREAR_FICHA_PROPIA_ISP')
          for (const p of ps.filter(p => p.tipo === tipoCrear[categoria] && p.id !== crear?.id)) descartar(p, 'CREAR_REDUNDANTE_MISMA_CUENTA_CATEGORIA')
        }
      }
    }
    const web = accionesCuenta.get('WEB')?.destinoId
    const empresa = accionesCuenta.get('EMPRESA')
    if (web && snapshot.empresaWeb.some(l => String(l.clienteId) === web && (!empresa?.destinoId || l.empresaId !== empresa.destinoId))) {
      avisos.add('EMPRESA_WEB_YA_EN_OTRA_EMPRESA: se conserva la relación histórica; no se impide crear la ficha ISP ni se desmontan enlaces.')
    }
  }

  acciones.sort((a, b) => comparar(a.key, b.key))
  const listaDecisiones = [...decisiones.values()].sort((a, b) => comparar(a.id, b.id))
  const contar = (categoria: Categoria, accion: IspMandaAccion['accion']) => acciones.filter(a => a.categoria === categoria && a.accion === accion).length
  const crearEmpresas = contar('EMPRESA', 'CREAR'), crearContactos = contar('CONTACTO', 'CREAR')
  const enlazarEmpresas = contar('EMPRESA', 'ENLAZAR'), enlazarContactos = contar('CONTACTO', 'ENLAZAR'), enlazarWeb = contar('WEB', 'ENLAZAR')
  const propuestasConfirmar = listaDecisiones.filter(d => d.accion === 'CONFIRMAR').length
  const resumen: IspMandaPlan['resumen'] = {
    propuestasPendientes: pendientes.length, cuentasIsp: porCuenta.size,
    crearEmpresas, crearContactos, fichasCrear: crearEmpresas + crearContactos,
    enlazarEmpresas, enlazarContactos, enlazarWeb, enlaces: enlazarEmpresas + enlazarContactos + enlazarWeb,
    conservarEnlaces: acciones.filter(a => a.accion === 'CONSERVAR').length,
    propuestasConfirmar, propuestasDescartar: listaDecisiones.length - propuestasConfirmar, titularesAutonomosCrear,
  }
  const listaAvisos = [...avisos].sort(comparar)
  const hash = createHash('sha256').update(canonico({
    version: VERSION, snapshot: snapshotCanonico(snapshot), acciones, decisiones: listaDecisiones, resumen, avisos: listaAvisos,
  })).digest('hex')
  return { version: VERSION, hash, acciones, decisiones: listaDecisiones, resumen, avisos: listaAvisos }
}
