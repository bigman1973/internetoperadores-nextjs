/** ISP manda: planificación pura. Sin BD, proveedores, escrituras ni datos sintéticos persistidos. */
import { createHash } from 'node:crypto'
import type {
  IspMandaAccion, IspMandaCliente, IspMandaDecision, IspMandaDestino,
  IspMandaExclusion, IspMandaPlan, IspMandaPropuesta, IspMandaRelacion, IspMandaSnapshot,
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
/** Lista cerrada: no substrings, alias comerciales ni normalizador fiscal que quite SL/SA. */
const POLITICA_EXCLUSIONES = {
  codigoExacto: '000000', nombreComodinExacto: 'CLIENTE GENERAL',
  nombresDemoPruebaExactos: [
    'DEMO DEMO', 'PRUEBA PRUEBA', 'TEST TEST',
    'CLIENTE DEMO', 'CLIENTE PRUEBA', 'CLIENTE DE PRUEBA', 'CLIENTE TEST',
    'CUENTA DEMO', 'CUENTA PRUEBA', 'CUENTA DE PRUEBA', 'CUENTA TEST',
  ],
  comparacionNombre: 'TEXTO_COMPLETO_TRIM_MAYUSCULAS_ESPACIOS',
  alcance: 'CUENTAS_CON_PROPUESTAS_PENDIENTES',
  acciones: 'SOLO_CONSERVAR_FK_PREVIAS_SIN_NUEVAS_RELACIONES',
  propuestas: 'DESCARTAR_TODAS_PENDIENTES_SIN_TOCAR_RESUELTAS',
  bajas: 'COPIA_HISTORICA_SIN_ENLACES_NUEVOS_NO_EXCLUSION_POR_ESTADO',
} as const
/** Toda elegibilidad de relaciones forma parte de la huella, aunque no haya candidatas. */
const POLITICA_RELACIONES = {
  alcance: 'COHORTE_PENDIENTE_NO_EXCLUIDA',
  extremos: 'MISMA_SOURCE_EMPRESA_CREAR_O_ENLAZAR_Y_DESTINO_CREAR_O_ENLAZAR',
  conservar: 'SIN_ESCRITURAS_NI_RELACIONES_DERIVADAS_DE_FK_CONSERVADAS',
  empresaTipo: 'CLASIFICADOR_FISCAL_NATIVO_CIF_PREVALECE_SOBRE_FLAG_ISP_CON_FALLBACK_PREVIO',
  titular: 'SOLO_AUTONOMO_EMPRESA_PERSONA_FISICA_DNI_NIE_VALIDO_SIN_INDICIOS_JURIDICOS_CONTACTO_CREAR_EXPLICITO',
  titularFiscal: {
    documentos: 'CIF_NIF_NORMALIZADO_UNICO_SIN_CONFLICTO_DNI_NIE_CON_LETRA_CONTROL',
    rellenos: 'RECHAZAR_DIGITOS_TODOS_IGUALES',
    prefijosJuridicos: 'ABCDEFGHJNPQRSUVW',
    comparacionNombre: 'SUFIJO_FISCAL_FINAL_ORIGINAL_SIN_PUNTOS_CON_INICIALES_SEPARADAS',
    sufijosJuridicos: ['SL', 'SLU', 'SA', 'SAU', 'SCP', 'SCCL', 'SC', 'CB', 'COOP', 'SCOOP', 'SLL', 'SLP'],
    entidades: 'PREFIJO_ENTIDAD_ORGANISMOS_INSTITUCIONES_ASOCIACIONES_FEDERACIONES_PARTIDOS_FUNDACIONES_COOPERATIVAS_NO_APELLIDOS_INTERMEDIOS',
    duda: 'NO_CREAR_TITULAR_NO_AMPLIAR_CANDIDATOS_NI_REINTERPRETAR_FK_PREVIAS',
  },
  titularPayload: { principal: true, papel: 'TITULAR', origen: 'ISP' },
  bajasTitular: 'COPIA_HISTORICA_SI_AMBOS_EXTREMOS_CREAR',
  empresaWeb: 'WEB_ENLAZAR_SIN_NINGUN_OWNER_PREVIO',
  empresaWebPayload: { origen: 'ISP_CONFIRMADO' },
  existentes: 'PAR_EXISTENTE_NO_PLANIFICAR_NI_MODIFICAR_PAYLOAD',
  referencias: 'ACTION_KEY_MISMA_SOURCE_Y_CATEGORIA_INCLUYE_IDS_FUTUROS_CREAR',
} as const
function motivoExclusion(c: IspMandaCliente): IspMandaExclusion['motivo'] | null {
  if (c.codigo === POLITICA_EXCLUSIONES.codigoExacto) return 'CODIGO_ISP_COMODIN_000000'
  const nombre = c.nombre.trim().toUpperCase().replace(/\s+/g, ' ')
  if (nombre === POLITICA_EXCLUSIONES.nombreComodinExacto) return 'NOMBRE_FISCAL_COMODIN_CLIENTE_GENERAL'
  if (POLITICA_EXCLUSIONES.nombresDemoPruebaExactos.some(n => n === nombre)) return 'NOMBRE_FISCAL_DEMO_PRUEBA_EXACTO'
  return null
}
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

/** Víctor 01/12: el indicador ISP no acredita persona física. Se restringen los
 * candidatos anteriores; nunca se amplían ni se reinterpreta un contacto histórico.
 * Se usa el nombre fiscal ORIGINAL: normalizarNombre elimina SL/SA y ocultaría el veto.
 */
export function titularAutonomoElegible(c: IspMandaCliente): boolean {
  if (c.segmentoCrm !== 'EMPRESA' || c.personaFisica !== true) return false
  const doc = docCliente(c)
  if (doc.conflicto || !doc.valor || /^[ABCDEFGHJNPQRSUVW]/.test(doc.valor)) return false
  if (!/^(?:[0-9]{8}|[XYZ][0-9]{7})[A-Z]$/.test(doc.valor)) return false
  if (/^([0-9])\1{6,7}$/.test(doc.valor.slice(0, -1).replace(/^[XYZ]/, ''))) return false
  const numero = doc.valor.slice(0, -1).replace(/^[XYZ]/, letra => String('XYZ'.indexOf(letra)))
  if ('TRWAGMYFPDXBNJZSQVHLCKE'[Number(numero) % 23] !== doc.valor.at(-1)) return false
  const nombre = c.nombre.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toUpperCase()
    .replace(/\./g, '').replace(/[^A-Z0-9]+/g, ' ').trim()
  if (!nombre || c.nombre.includes('@')) return false
  // Sufijos al final, no apellidos intermedios como Sá ni palabras parecidas a una sigla.
  const ultimo = nombre.split(' ').at(-1)!
  if ((POLITICA_RELACIONES.titularFiscal.sufijosJuridicos as readonly string[]).includes(ultimo)) return false
  if (/\b(?:S L(?: U| L| P)?|S A(?: U)?|S C(?: P| C L)?|C B|S COOP)$/.test(nombre)) return false
  if (/^(?:(?:EL|LA|LOS|LAS|ELS|LES|L|THE) )?(?:ORGANISM[OA]S?|ORGANISME[S]?|ASOCIACION(?:ES)?|ASSOCIACIO(?:NS)?|ASOC|PARTIDO[S]?|PARTIT[S]?|FUNDACION(?:ES)?|FUNDACIO(?:NS)?|FEDERACION(?:ES)?|FEDERACIO(?:NS)?|COOPERATIVA[S]?|COOPERATIVES|COLEGIO[S]?|COL LEGI[S]?|AJUNTAMENT[S]?|AYUNTAMIENTO[S]?|DIPUTACION(?:ES)?|DIPUTACIO(?:NS)?|GENERALITAT|GOBIERNO|GOVERN|MINISTERIO[S]?|MINISTERI[S]?|CONSELL[S]?|CONSEJO[S]?|CONSORCI[O]?S?|UNIVERSIDAD(?:ES)?|UNIVERSITAT[S]?|INSTITUCION(?:ES)?|INSTITUCIO(?:NS)?|INSTITUT[O]?S?|ESCUELA[S]?|ESCOLA|ESCOLES|EOI|FUND|FUNDAC)\b/.test(nombre)) return false
  return true
}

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
  if (!snapshot || !['clientes', 'empresas', 'contactos', 'web', 'propuestas', 'empresaWeb', 'empresaContacto'].every(k => Array.isArray(snapshot[k as keyof IspMandaSnapshot]))) {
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
    if (!link || typeof link.empresaId !== 'string' || !link.empresaId.trim() || link.empresaId !== link.empresaId.trim() || !Number.isSafeInteger(link.clienteId) || link.clienteId < 1) {
      throw new ErrorIspManda('ID_INVALIDO', 'Relación empresa/WEB inválida.')
    }
    const par = JSON.stringify([link.empresaId, link.clienteId])
    if (pares.has(par)) throw new ErrorIspManda('ID_DUPLICADO', 'Relación empresa/WEB duplicada.')
    pares.add(par)
  }
  const paresContacto = new Set<string>()
  for (const link of snapshot.empresaContacto) {
    if (!link || [link.empresaId, link.contactoId].some(id => typeof id !== 'string' || !id.trim() || id !== id.trim())) {
      throw new ErrorIspManda('ID_INVALIDO', 'Relación empresa/contacto inválida.')
    }
    if (typeof link.principal !== 'boolean' || typeof link.activo !== 'boolean' || typeof link.origen !== 'string'
      || (link.papel !== null && typeof link.papel !== 'string') || link.etiquetas === undefined
      || typeof link.createdAt !== 'string' || !Number.isFinite(Date.parse(link.createdAt))
      || typeof link.updatedAt !== 'string' || !Number.isFinite(Date.parse(link.updatedAt))) {
      throw new ErrorIspManda('SNAPSHOT_INVALIDO', 'Payload de relación empresa/contacto incompleto o inválido.')
    }
    const par = JSON.stringify([link.empresaId, link.contactoId])
    if (paresContacto.has(par)) throw new ErrorIspManda('ID_DUPLICADO', 'Relación empresa/contacto duplicada.')
    paresContacto.add(par)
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
    empresaContacto: [...snapshot.empresaContacto].sort((a, b) => comparar(a.empresaId, b.empresaId) || comparar(a.contactoId, b.contactoId)),
  }
}

/**
 * Una acción por cuenta/categoría, y una decisión por cada propuesta PENDIENTE.
 * Toda creación es explícita, incluso titulares autónomos y cuentas con sólo propuestas WEB.
 * Sólo se enlazan destinos propuestos; los demás destinos sirven para probar unicidad/ocupación.
 * Los enlaces previos se conservan sin reinterpretarlos. No se toca ninguna propuesta ya resuelta.
 * Comodines/demo inequívocos sólo conservan FK previas; siguen contando para unicidad/ocupación.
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
  const relaciones: IspMandaRelacion[] = []
  const excluidas: IspMandaExclusion[] = []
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
    const autonomo = titularAutonomoElegible(c)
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
    const exclusion = motivoExclusion(c)
    if (exclusion) {
      excluidas.push({ ispClienteRowId: c.id, codigoIsp: c.codigo, nombreIsp: c.nombre, motivo: exclusion })
      for (const p of propuestas) descartar(p, exclusion)
      for (const categoria of ['EMPRESA', 'CONTACTO', 'WEB'] as const) {
        if (previos[categoria] !== null) add(categoria, 'CONSERVAR', previos[categoria], null, ['ENLACE_PREVIO_INALTERADO'])
      }
      continue
    }
    if (baja) avisos.add(`BAJA_ISP: cuenta ${c.id}; se conserva/copia su ficha histórica, sin enlace nuevo.`)
    if (c.baneado) avisos.add(`BANEADO_ISP: cuenta ${c.id}; se conserva/copia su ficha histórica, sin enlace nuevo.`)
    if (!c.presenteEnUltimoFichero) avisos.add(`AUSENTE_ISP: cuenta ${c.id}; se conserva/copia su ficha histórica, sin enlace nuevo.`)
    if (doc.conflicto) avisos.add(`DOCUMENTOS_CONTRADICTORIOS: cuenta ${c.id}; no se enlaza por identidad.`)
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
    // CONSERVAR nunca acredita identidad para crear una relación, ni siquiera en una baja.
    if (empresa && empresa.accion !== 'CONSERVAR') {
      const addRelacion = (tipo: IspMandaRelacion['tipo'], destino: IspMandaAccion, motivos: string[]) => relaciones.push({
        key: `${c.id}:RELACION:${tipo}`, ispClienteRowId: c.id, codigoIsp: c.codigo, nombreIsp: c.nombre,
        tipo, accion: 'CREAR', empresaAccionKey: empresa.key, destinoAccionKey: destino.key, motivos,
      })
      const contacto = accionesCuenta.get('CONTACTO')
      if (autonomo && contacto?.accion === 'CREAR'
        && (!fueraServicio || empresa.accion === 'CREAR')
        && !snapshot.empresaContacto.some(l => l.empresaId === empresa.destinoId && l.contactoId === contacto.destinoId)) {
        addRelacion('TITULAR', contacto, ['TITULAR_AUTONOMO_EXPLICITO', 'AMBOS_EXTREMOS_NO_CONSERVAR',
          ...(fueraServicio ? ['COPIA_HISTORICA_ISP_AMBOS_EXTREMOS_CREAR'] : [])])
      }
      const accionWeb = accionesCuenta.get('WEB')
      if (accionWeb?.accion === 'ENLAZAR' && accionWeb.destinoId
        && !snapshot.empresaWeb.some(l => l.clienteId === Number(accionWeb.destinoId))) {
        addRelacion('EMPRESA_WEB', accionWeb, ['AMBOS_EXTREMOS_NO_CONSERVAR', 'WEB_SIN_OWNER_PREVIO'])
      }
    }
  }

  acciones.sort((a, b) => comparar(a.key, b.key))
  relaciones.sort((a, b) => comparar(a.key, b.key))
  const listaDecisiones = [...decisiones.values()].sort((a, b) => comparar(a.id, b.id))
  const contar = (categoria: Categoria, accion: IspMandaAccion['accion']) => acciones.filter(a => a.categoria === categoria && a.accion === accion).length
  const crearEmpresas = contar('EMPRESA', 'CREAR'), crearContactos = contar('CONTACTO', 'CREAR')
  const enlazarEmpresas = contar('EMPRESA', 'ENLAZAR'), enlazarContactos = contar('CONTACTO', 'ENLAZAR'), enlazarWeb = contar('WEB', 'ENLAZAR')
  const propuestasConfirmar = listaDecisiones.filter(d => d.accion === 'CONFIRMAR').length
  const resumen: IspMandaPlan['resumen'] = {
    propuestasPendientes: pendientes.length, cuentasIsp: porCuenta.size, cuentasExcluidas: excluidas.length,
    crearEmpresas, crearContactos, fichasCrear: crearEmpresas + crearContactos,
    enlazarEmpresas, enlazarContactos, enlazarWeb, enlaces: enlazarEmpresas + enlazarContactos + enlazarWeb,
    conservarEnlaces: acciones.filter(a => a.accion === 'CONSERVAR').length,
    propuestasConfirmar, propuestasDescartar: listaDecisiones.length - propuestasConfirmar, titularesAutonomosCrear,
    relacionesTitularCrear: relaciones.filter(r => r.tipo === 'TITULAR').length,
    relacionesEmpresaWebCrear: relaciones.filter(r => r.tipo === 'EMPRESA_WEB').length,
  }
  const listaAvisos = [...avisos].sort(comparar)
  const hash = createHash('sha256').update(canonico({
    version: VERSION, politicaExclusiones: POLITICA_EXCLUSIONES, excluidas,
    politicaRelaciones: POLITICA_RELACIONES, relaciones,
    snapshot: snapshotCanonico(snapshot), acciones, decisiones: listaDecisiones, resumen, avisos: listaAvisos,
  })).digest('hex')
  return { version: VERSION, hash, acciones, relaciones, decisiones: listaDecisiones, excluidas, resumen, avisos: listaAvisos }
}
