/** ISP manda: sólo copia local aislada. Sin singleton, proveedores ni refrescos ISP. */
import { createHash } from 'node:crypto'
import type { Prisma, PrismaClient } from '@prisma/client'
import { normalizarDocumento, planificarReglaIspManda } from './area1-isp-manda-core'
import type { IspMandaAccion, IspMandaCliente, IspMandaPlan, IspMandaSnapshot } from './area1-isp-manda-types'
import { area4CrmStagingImportEnabled } from './area4/crm-staging-import'
import { isArea4Owner } from './area4/policy'
import type { Area4Authorization } from './area4/live-admin'
import { appendArea4Audit } from './area4/audit'
import { acquireIspOrigenFenceTx } from './isp-origen-server'

type Db = PrismaClient | Prisma.TransactionClient
/** Se debe usar el singleton protegido (lib/prisma), que establece el scope del fence. */
export const ORIGEN_REGLA_ISP_MANDA = 'crm.isp.regla-isp-manda'
export const ISP_MANDA_TAKE = 500
/** Límite explícito por tabla; nunca se acepta una cohorte truncada. */
export const ISP_MANDA_MAX_FILAS = 100_000
export class ErrorReglaIspManda extends Error {
  constructor(public codigo: string, public status = 409) { super(codigo); this.name = 'ErrorReglaIspManda' }
}
/** Inyección de sesión sólo para pruebas; no inyecta entorno, principal vivo, plan ni escrituras. */
export type IspMandaAuthorization = (db: Db) => Promise<Area4Authorization>
type Source = IspMandaCliente & { bajaMarketingAt?: string | null }
const iso = (value: Date | null): string | null => value === null ? null : value.toISOString()

async function paginar<T>(leer: (skip: number) => Promise<T[]>): Promise<T[]> {
  const rows: T[] = []
  for (let skip = 0; ; skip += ISP_MANDA_TAKE) {
    const page = await leer(skip)
    if (!Array.isArray(page) || page.length > ISP_MANDA_TAKE) throw new ErrorReglaIspManda('SNAPSHOT_INVALIDO')
    if (rows.length + page.length > ISP_MANDA_MAX_FILAS) throw new ErrorReglaIspManda('SNAPSHOT_LIMITE_EXCEDIDO')
    rows.push(...page)
    if (page.length < ISP_MANDA_TAKE) return rows
  }
}
const sourceSelect = {
  id: true, ispClienteId: true, codigo: true, nombre: true, nombreComercial: true,
  cif: true, nif: true, docNormalizado: true, segmentoCrm: true, personaFisica: true,
  clienteWebId: true, crmEmpresaId: true, crmContactoId: true, presenteEnUltimoFichero: true,
  fechaFin: true, baneado: true, huella: true, updatedAt: true,
  email: true, emails: true, telefono: true, movil: true, domicilio: true, numero: true,
  piso: true, puerta: true, codigoPostal: true, municipio: true, provincia: true, pais: true,
  estadoMarketing: true, bajaMarketingMotivo: true, bajaMarketingAt: true,
} satisfies Prisma.IspClienteArea1Select

/** Todas las fuentes, propuestas y destinos, incluidos históricos e inactivos, para unicidad global.
 * No incluye credenciales, contratos, facturas, propiedades HubSpot ni consentimientos inferidos.
 * El día UTC se congela al inicio y forma parte del snapshot/hash para caducar la simulación.
 */
export async function cargarSnapshotIspManda(db: Db): Promise<IspMandaSnapshot> {
  const fechaReferencia = new Date().toISOString().slice(0, 10)
  const clientes = await paginar(skip => db.ispClienteArea1.findMany({ select: sourceSelect, take: ISP_MANDA_TAKE, skip, orderBy: { id: 'asc' } }))
  const empresas = await paginar(skip => db.crmEmpresa.findMany({ select: {
    id: true, nombre: true, nombreComercial: true, nif: true, nifNormalizado: true,
    segmentoCrm: true, activo: true, updatedAt: true,
  }, take: ISP_MANDA_TAKE, skip, orderBy: { id: 'asc' } }))
  const contactos = await paginar(skip => db.crmRegistroHubspot.findMany({ where: { objectTypeId: '0-1' }, select: {
    id: true, nombre: true, segmentoCrm: true, clienteWebId: true, updatedAt: true,
  }, take: ISP_MANDA_TAKE, skip, orderBy: { id: 'asc' } }))
  const web = await paginar(skip => db.clienteWeb.findMany({ select: {
    id: true, ispGestionId: true, codigo: true, nombre: true, nombreComercial: true,
    nif: true, cif: true, segmentoCrm: true, activo: true, updatedAt: true,
  }, take: ISP_MANDA_TAKE, skip, orderBy: { id: 'asc' } }))
  const propuestas = await paginar(skip => db.ispVinculoArea1.findMany({ select: {
    id: true, ispClienteRowId: true, tipo: true, destinoId: true, motivo: true, confianza: true, estado: true, updatedAt: true,
  }, take: ISP_MANDA_TAKE, skip, orderBy: { id: 'asc' } }))
  // Este modelo no tiene id: su clave primaria compuesta es el orden estable equivalente.
  const empresaWeb = await paginar(skip => db.crmEmpresaCliente.findMany({ select: { empresaId: true, clienteId: true },
    take: ISP_MANDA_TAKE, skip, orderBy: [{ empresaId: 'asc' }, { clienteId: 'asc' }] }))
  return {
    fechaReferencia,
    clientes: clientes.map(c => ({ ...c, fechaFin: iso(c.fechaFin), updatedAt: c.updatedAt.toISOString(), bajaMarketingAt: iso(c.bajaMarketingAt) })),
    empresas: empresas.map(e => ({ id: e.id, nombre: e.nombre, nombreComercial: e.nombreComercial, nif: e.nif,
      docNormalizado: e.nifNormalizado, segmentoCrm: e.segmentoCrm, activo: e.activo, updatedAt: e.updatedAt.toISOString() })),
    contactos: contactos.map(c => ({ id: c.id, nombre: c.nombre, nombreComercial: null, nif: null, docNormalizado: null,
      documentoPersonal: null, segmentoCrm: c.segmentoCrm, activo: true, clienteWebId: c.clienteWebId, updatedAt: c.updatedAt.toISOString() })),
    web: web.map(w => ({ id: String(w.id), nombre: w.nombre, nombreComercial: w.nombreComercial,
      nif: w.nif || w.cif, docNormalizado: normalizarDocumento(w.cif),
      // clienteIdIsp es client.clienteid, NO client.id/ID CLIENTES: no se mezcla el espacio de claves.
      segmentoCrm: w.segmentoCrm, activo: w.activo === true, ispClienteId: w.ispGestionId,
      codigo: w.codigo, updatedAt: w.updatedAt.toISOString() })),
    propuestas: propuestas.map(p => ({ ...p, updatedAt: p.updatedAt.toISOString() })), empresaWeb,
  }
}

function exigirStaging() {
  if (typeof window !== 'undefined' || !area4CrmStagingImportEnabled()) throw new ErrorReglaIspManda('STAGING_AISLADO_REQUERIDO', 403)
}
async function autorizar(db: Db, injection?: IspMandaAuthorization, input?: { actorId: number; actor: string }) {
  exigirStaging()
  if (injection && process.env.NODE_ENV !== 'test') throw new ErrorReglaIspManda('INYECCION_NO_PERMITIDA', 403)
  const authorization = injection ?? (await import('./area4/live-admin')).requireArea4Owner
  const resolved = await authorization(db as PrismaClient)
  if (resolved.ok === false) throw new ErrorReglaIspManda('OWNER_REQUERIDO', resolved.response.status === 401 ? 401 : 403)
  const { session, principal } = resolved
  // No truthiness: incluso false, 0 o una cadena vacía son claims de actuación presentes.
  if (!session?.user || session.impersonation != null || session.user.userType !== 'admin'
    || !isArea4Owner(principal) || Number(session.user.id) !== principal.id) throw new ErrorReglaIspManda('OWNER_REQUERIDO', 403)
  const live = await db.usuarioAdmin.findUnique({ where: { id: principal.id }, select: { id: true, activo: true, rol: true, roles: true } })
  if (!live || !isArea4Owner(live) || live.id !== principal.id) throw new ErrorReglaIspManda('OWNER_REQUERIDO', 403)
  if (input && (!Number.isSafeInteger(input.actorId) || input.actorId !== live.id
    || typeof session.user.email !== 'string' || !session.user.email || input.actor !== session.user.email)) {
    throw new ErrorReglaIspManda('ACTOR_DISTINTO', 403)
  }
  exigirStaging()
  return resolved
}

/** Sólo lectura y sin recibo. El guard también está en el servicio, no sólo en el handler. */
export async function simularReglaIspManda(db: PrismaClient): Promise<IspMandaPlan> {
  await autorizar(db)
  return db.$transaction(async tx => {
    await autorizar(tx)
    return planificarReglaIspManda(await cargarSnapshotIspManda(tx))
  }, { isolationLevel: 'RepeatableRead', timeout: 60_000, maxWait: 10_000 })
}
export type IspMandaConteos = {
  empresasCreadas: number; contactosCreados: number; fichasCreadas: number;
  enlacesEmpresa: number; enlacesContacto: number; enlacesWeb: number;
  enlacesEmpresaWeb: number; titularesAutonomosCreados: number;
  propuestasConfirmadas: number; propuestasDescartadas: number;
}
export type ResultadoReglaIspManda = { ok: true; duplicado: boolean; hash: string; version: 'isp-manda-v1'; conteos: IspMandaConteos; duracionMs: number; avisos: string[] }
const ceros = (): IspMandaConteos => ({ empresasCreadas: 0, contactosCreados: 0, fichasCreadas: 0,
  enlacesEmpresa: 0, enlacesContacto: 0, enlacesWeb: 0, enlacesEmpresaWeb: 0, titularesAutonomosCreados: 0,
  propuestasConfirmadas: 0, propuestasDescartadas: 0 })
const fieldByCategory = { EMPRESA: 'crmEmpresaId', CONTACTO: 'crmContactoId', WEB: 'clienteWebId' } as const

/** Una sola SERIALIZABLE: fence → owner vivo → EXITO previo → snapshot/huella → negocio → recibo.
 * La sesión no procede del input y el principal se relee dentro de la TX. No hay reintento automático.
 * Un conflicto/rollback no genera recibo de resultado; un fallo del recibo también revierte negocio.
 */
export async function confirmarReglaIspManda(db: PrismaClient, input: { actorId: number; actor: string; hashEsperado: string },
  authorization?: IspMandaAuthorization): Promise<ResultadoReglaIspManda> {
  await autorizar(db, authorization, input)
  if (!/^[a-f0-9]{64}$/.test(input.hashEsperado)) throw new ErrorReglaIspManda('HASH_INVALIDO', 400)
  const t0 = Date.now()
  try {
    return await db.$transaction(async tx => {
      await acquireIspOrigenFenceTx(tx)
      await autorizar(tx, authorization, input)
      const previous = await tx.auditoriaPermisosArea4.findFirst({ where: {
        actorId: input.actorId, operacion: 'CRM_IMPORTACION_ISP', areaCodigo: 'admin.crm', origen: ORIGEN_REGLA_ISP_MANDA,
        AND: [{ despues: { path: ['hash'], equals: input.hashEsperado } }, { despues: { path: ['resultado'], equals: 'EXITO' } }],
      }, select: { id: true }, orderBy: { id: 'asc' }, take: 1 })
      if (previous) return { ok: true, duplicado: true, hash: input.hashEsperado, version: 'isp-manda-v1', conteos: ceros(), duracionMs: Date.now() - t0, avisos: [] }
      const snapshot = await cargarSnapshotIspManda(tx)
      const plan = planificarReglaIspManda(snapshot)
      if (plan.hash !== input.hashEsperado) throw new ErrorReglaIspManda('HASH_DISTINTO')
      const counts = ceros(), ahora = new Date()
      const sources = new Map(snapshot.clientes.map(c => [c.id, { ...c } as Source]))
      const created = new Map<string, string>()
      const perSource = new Map<string, IspMandaAccion>()
      for (const a of plan.acciones) {
        const key = `${a.ispClienteRowId}:${a.categoria}`
        const prev = perSource.get(key)
        if (prev && (prev.key !== a.key || prev.accion !== a.accion || prev.destinoId !== a.destinoId)) throw new ErrorReglaIspManda('PLAN_CONFLICTIVO')
        if (!prev) perSource.set(key, a)
      }
      // WEB primero: un contacto nuevo puede contener la relación WEB desde su propia creación.
      const order = { WEB: 0, EMPRESA: 1, CONTACTO: 2 }
      const actions = [...perSource.values()].sort((a, b) => order[a.categoria] - order[b.categoria] || a.key.localeCompare(b.key) || a.ispClienteRowId.localeCompare(b.ispClienteRowId))
      for (const a of actions) {
        const c = sources.get(a.ispClienteRowId)
        if (!c) throw new ErrorReglaIspManda('FUENTE_NO_EXISTE')
        const field = fieldByCategory[a.categoria]
        if (a.accion === 'CONSERVAR') continue
        let destino = a.destinoId
        if (a.accion === 'CREAR') {
          if (a.categoria === 'WEB') throw new ErrorReglaIspManda('CREAR_WEB_NO_PERMITIDO')
          const createKey = `${a.categoria}:${a.key}`
          destino = created.get(createKey) ?? null
          if (!destino && a.categoria === 'EMPRESA') {
            const empresa = await tx.crmEmpresa.create({ data: {
              nombre: c.nombre, nombreComercial: c.nombreComercial, nif: c.cif || c.nif,
              nifNormalizado: normalizarDocumento(c.docNormalizado || c.cif || c.nif),
              tipo: c.personaFisica ? 'AUTONOMO' : 'SOCIEDAD', segmentoCrm: 'EMPRESA',
              telefono: c.telefono || c.movil || null, email: c.email || null,
              direccion: [c.domicilio, c.numero, c.piso, c.puerta].filter(Boolean).join(' ') || null,
              codigoPostal: c.codigoPostal || null, localidad: c.municipio || null, provincia: c.provincia || null,
              pais: c.pais || 'ES', origen: 'ISP', actualizadoPor: ORIGEN_REGLA_ISP_MANDA,
            }, select: { id: true } })
            destino = empresa.id; created.set(createKey, destino); counts.empresasCreadas++; counts.fichasCreadas++
          } else if (!destino) {
            const contact = await tx.crmRegistroHubspot.create({ data: {
              objectTypeId: '0-1', hubspotId: `local:isp-manda:${createHash('sha256').update(createKey).digest('hex')}`,
              nombre: c.nombre, email: c.email || null, telefono: c.movil || c.telefono || null,
              segmentoCrm: c.segmentoCrm as 'PARTICULAR' | 'EMPRESA' | 'PARTNER',
              segmentoCrmActualizadoAt: ahora, segmentoCrmActualizadoPor: ORIGEN_REGLA_ISP_MANDA,
              // Conservar una FK histórica no acredita identidad para copiarla a otra ficha.
              clienteWebId: perSource.get(`${c.id}:WEB`)?.accion === 'ENLAZAR' ? c.clienteWebId : null,
              vinculoClienteOrigen: perSource.get(`${c.id}:WEB`)?.accion === 'ENLAZAR' ? 'ISP_CONFIRMADO' : null,
              convertidoAt: perSource.get(`${c.id}:WEB`)?.accion === 'ENLAZAR' ? ahora : null,
              propiedadesLocales: { origen: 'ISP_GESTION', codigoIsp: c.codigo,
                estadoMarketing: c.estadoMarketing || 'SIN_CONSENTIMIENTO', bajaMarketingMotivo: c.bajaMarketingMotivo ?? null,
                bajaMarketingAt: c.bajaMarketingAt ?? null },
              datosActualizadoAt: ahora, datosActualizadoPor: ORIGEN_REGLA_ISP_MANDA,
            }, select: { id: true } })
            destino = contact.id; created.set(createKey, destino); counts.contactosCreados++; counts.fichasCreadas++
          }
        }
        if (!destino) throw new ErrorReglaIspManda('DESTINO_NO_EXISTE')
        const value = a.categoria === 'WEB' ? Number(destino) : destino
        if (a.categoria === 'WEB' && (!Number.isSafeInteger(value) || Number(value) <= 0)) throw new ErrorReglaIspManda('DESTINO_INVALIDO')
        if (c[field] != null) throw new ErrorReglaIspManda('ENLACE_YA_EXISTENTE')
        const changed = await tx.ispClienteArea1.updateMany({ where: { id: c.id, [field]: null }, data: { [field]: value } })
        if (changed.count !== 1) throw new ErrorReglaIspManda('ENLACE_CONFLICTIVO')
        if (a.categoria === 'WEB') { c.clienteWebId = Number(value); counts.enlacesWeb++ }
        else if (a.categoria === 'EMPRESA') { c.crmEmpresaId = String(value); counts.enlacesEmpresa++ }
        else { c.crmContactoId = String(value); counts.enlacesContacto++ }
      }
      const webOwners = new Map(snapshot.empresaWeb.map(e => [e.clienteId, e.empresaId]))
      for (const id of new Set(actions.map(a => a.ispClienteRowId))) {
        const c = sources.get(id)!
        if (perSource.get(`${id}:WEB`)?.accion === 'ENLAZAR' && c.crmEmpresaId && c.clienteWebId != null && !webOwners.has(c.clienteWebId)) {
          await tx.crmEmpresaCliente.create({ data: { empresaId: c.crmEmpresaId, clienteId: c.clienteWebId, origen: 'ISP_CONFIRMADO' } })
          webOwners.set(c.clienteWebId, c.crmEmpresaId); counts.enlacesEmpresaWeb++
        }
        // Nunca se cambia un dueño histórico WEB, ni el payload de una empresa/contacto previo.
        // El titular sólo existe si hay acción CONTACTO explícita; no se crea otro implícitamente.
        if (c.personaFisica && c.segmentoCrm === 'EMPRESA' && c.crmEmpresaId && c.crmContactoId && perSource.has(`${c.id}:CONTACTO`)) {
          const existing = await tx.crmEmpresaContacto.findUnique({ where: { empresaId_contactoId: { empresaId: c.crmEmpresaId, contactoId: c.crmContactoId } }, select: { empresaId: true } })
          if (!existing) {
            await tx.crmEmpresaContacto.create({ data: { empresaId: c.crmEmpresaId, contactoId: c.crmContactoId, principal: true, papel: 'TITULAR', origen: 'ISP' } })
            counts.titularesAutonomosCreados++
          }
        }
      }
      const decisions = new Map(plan.decisiones.map(d => [d.id, d]))
      if (decisions.size !== plan.decisiones.length) throw new ErrorReglaIspManda('PLAN_CONFLICTIVO')
      const proposals = new Map(snapshot.propuestas.map(p => [p.id, p]))
      for (const d of decisions.values()) {
        const proposal = proposals.get(d.id)
        if (!proposal) throw new ErrorReglaIspManda('PROPUESTA_CONFLICTIVA')
        const c = sources.get(proposal.ispClienteRowId)
        const createdDestination = d.accion === 'CONFIRMAR' && proposal.tipo === 'CREAR_EMPRESA' ? c?.crmEmpresaId
          : d.accion === 'CONFIRMAR' && proposal.tipo === 'CREAR_CONTACTO' ? c?.crmContactoId : null
        if (d.accion === 'CONFIRMAR' && proposal.tipo.startsWith('CREAR_') && !createdDestination) throw new ErrorReglaIspManda('DESTINO_NO_EXISTE')
        const changed = await tx.ispVinculoArea1.updateMany({ where: { id: d.id, estado: 'PENDIENTE' },
          // El recibo de una creación apunta a la ficha real, nunca al placeholder «nuevo».
          data: { estado: d.accion === 'CONFIRMAR' ? 'CONFIRMADO' : 'DESCARTADO', revisadoPor: input.actor, revisadoAt: ahora,
            ...(createdDestination ? { destinoId: createdDestination } : {}) } })
        if (changed.count !== 1) throw new ErrorReglaIspManda('PROPUESTA_CONFLICTIVA')
        if (d.accion === 'CONFIRMAR') counts.propuestasConfirmadas++; else counts.propuestasDescartadas++
      }
      exigirStaging()
      const duracionMs = Date.now() - t0
      await appendArea4Audit(tx, { actorId: input.actorId, operacion: 'CRM_IMPORTACION_ISP', areaCodigo: 'admin.crm', origen: ORIGEN_REGLA_ISP_MANDA,
        despues: { resultado: 'EXITO', hash: plan.hash, version: plan.version, conteos: counts, duracionMs } })
      return { ok: true, duplicado: false, hash: plan.hash, version: plan.version, conteos: counts, duracionMs, avisos: plan.avisos }
    // La cohorte completa incluye cientos de altas y decisiones, no sólo 48 enlaces.
    // Margen acotado dentro del presupuesto HTTP; cualquier timeout revierte todo.
    }, { isolationLevel: 'Serializable', timeout: 240_000, maxWait: 10_000 })
  } catch (error) {
    // Un único intento, cerrado: serialización/deadlock exige volver a simular explícitamente.
    if (error && typeof error === 'object' && 'code' in error && error.code === 'P2034') throw new ErrorReglaIspManda('CONFLICTO_SERIALIZACION')
    throw error
  }
}
