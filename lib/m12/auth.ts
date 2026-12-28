import { getServerSession } from 'next-auth'
import type { Prisma } from '@prisma/client'
import { authOptions } from '@/lib/auth'
import prisma from '@/lib/prisma'
import { verificarPermisoServer } from '@/lib/permisos'
import { getOutlookConnectionStatus } from '@/lib/outlook-user-connection'
import { normalizarCodigoFicha } from '@/lib/area1-ficha-rentabilidad'
import type { M12Block, M12Header, M12Permissions } from './types'
import { M12_LINK_LIMIT, m12BlockAllowed, m12Iso, m12DeploymentEnabled, parseM12Id } from './policy'

export const M12_SOURCE_SELECT = {
  id: true, ispClienteId: true, clienteWebId: true, crmEmpresaId: true,
  codigo: true, nombre: true, nombreComercial: true, cif: true, nif: true,
  fechaInicio: true, fechaFin: true, presenteEnUltimoFichero: true, updatedAt: true,
} satisfies Prisma.IspClienteArea1Select
export type M12Source = Prisma.IspClienteArea1GetPayload<{ select: typeof M12_SOURCE_SELECT }>
const WEB_SELECT = { id: true, nombre: true, codigo: true, nif: true, cif: true, activo: true, ispGestionId: true, clienteIdIsp: true, updatedAt: true } satisfies Prisma.ClienteWebSelect
export type M12Web = Prisma.ClienteWebGetPayload<{ select: typeof WEB_SELECT }>

/** Sólo generado dentro de authorizeM12; nunca serializar este contexto en el API. */
export type M12Context = {
  header: M12Header
  userId: number
  impersonating: boolean
  empresaId: string | null
  clienteIds: number[]
  clients: M12Web[]
  sources: M12Source[]
  sourcesComplete: boolean
  permissions: M12Permissions
}
export type M12Authorization = { status: number; header?: M12Header; context?: M12Context }

export async function authorizeM12(id: string, requestedBlock?: M12Block): Promise<M12Authorization> {
  if (!m12DeploymentEnabled()) return { status: 404 }
  const identity = parseM12Id(id)
  if (!identity) return { status: 400 }
  // authOptions ya revalida el ledger y el objetivo vigente durante Actuar como.
  const session = await getServerSession(authOptions)
  if (!session?.user?.id || session.user.userType !== 'admin') return { status: 401 }
  const userId = Number(session.user.id)
  if (!Number.isSafeInteger(userId) || userId <= 0) return { status: 401 }
  const impersonating = Boolean(session.impersonation)
  if (session.impersonation && (Number(session.impersonation.targetId) !== userId ||
    !Number.isFinite(Date.parse(session.impersonation.expiresAt)) || Date.parse(session.impersonation.expiresAt) <= Date.now())) return { status: 403 }
  const actor = await prisma.usuarioAdmin.findUnique({ where: { id: userId }, select: { id: true, activo: true, email: true } })
  if (!actor?.activo) return { status: 401 }
  // Ninguna excepción local por rol, JWT, gerente histórico o ausencia de ACL.
  const rootCode = identity.kind === 'cliente' ? 'admin.clientes' : 'admin.crm.empresas'
  const root = await verificarPermisoServer(userId, rootCode)
  if (!root.lectura) return { status: 403 }
  // Superficie futura con adopción exacta. No se registra ni concede desde GET.
  const sectionPermission = await verificarPermisoServer(userId, 'admin.clientes.ficha')
  if (!sectionPermission.lectura) return { status: 403 }
  const [clientes, crm, contactos, finanzas, margen] = await Promise.all([
    rootCode === 'admin.clientes' ? root : verificarPermisoServer(userId, 'admin.clientes'),
    rootCode === 'admin.crm.empresas' ? root : verificarPermisoServer(userId, 'admin.crm.empresas'),
    verificarPermisoServer(userId, 'admin.crm.contactos'),
    verificarPermisoServer(userId, 'admin.finanzas.facturas_emitidas'),
    verificarPermisoServer(userId, 'admin.rentabilidad'),
  ])
  const permissions: M12Permissions = {
    clientes: clientes.lectura, contactos: contactos.lectura, crm: crm.lectura,
    finanzas: finanzas.lectura, margen: margen.lectura,
    // El flag representa exportación de la ficha visible completa, no escritura.
    exportar: root.exportar && sectionPermission.exportar && [clientes, crm, contactos, finanzas, margen].every(p => !p.lectura || p.exportar),
    notas: crm.lectura, correos: false,
  }
  // El API pasa su bloque para devolver 403 incluso antes de leer identidades.
  // La firma de un argumento sigue siendo el resolver de cabecera del server page.
  if (requestedBlock && requestedBlock !== 'correos' && !m12BlockAllowed(permissions, requestedBlock)) return { status: 403 }
  if (requestedBlock === 'correos' && (impersonating || !crm.lectura || !contactos.lectura)) return { status: 403 }
  if (!impersonating && crm.lectura && contactos.lectura) {
    const connection = await getOutlookConnectionStatus(userId)
    permissions.correos = Boolean(connection.enabled && connection.connected && connection.lectura && connection.mailRead &&
      connection.email?.trim().toLowerCase() === actor.email.trim().toLowerCase())
  }
  if (requestedBlock && !m12BlockAllowed(permissions, requestedBlock)) return { status: 403 }
  let empresaId: string | null = identity.kind === 'crm' ? identity.empresaId : null
  let empresa: { nombre: string; nif: string | null; activo: boolean; updatedAt: Date } | null = null
  let clients: M12Web[] = []
  let sources: M12Source[] = []
  let clienteIds: number[] = []
  let sourcesComplete = true
  let canonical = id
  if (identity.kind === 'cliente') {
    const client = await prisma.clienteWeb.findUnique({ where: { id: identity.clienteId }, select: WEB_SELECT })
    if (!client) return { status: 404 }
    clients = [client]
    clienteIds = [client.id]
    const [link, sourceRows] = await Promise.all([
      crm.lectura ? prisma.crmEmpresaCliente.findUnique({ where: { clienteId: client.id }, select: { empresaId: true } }) : Promise.resolve(null),
      prisma.ispClienteArea1.findMany({ where: { OR: [{ clienteWebId: client.id }, { ispClienteId: client.ispGestionId }] }, select: M12_SOURCE_SELECT, orderBy: { id: 'asc' }, take: M12_LINK_LIMIT + 1 }),
    ])
    sourcesComplete = sourceRows.length <= M12_LINK_LIMIT
    sources = sourceRows.slice(0, M12_LINK_LIMIT)
    // crmEmpresaId en la fila ISP es interno: sin CRM no se deriva ni proyecta.
    if (crm.lectura) {
      const companies = [...new Set([link?.empresaId, ...sources.map(s => s.crmEmpresaId)].filter((v): v is string => Boolean(v)))]
      empresaId = companies.length === 1 ? companies[0] : null
      if (empresaId) empresa = await prisma.crmEmpresa.findUnique({ where: { id: empresaId }, select: { nombre: true, nif: true, activo: true, updatedAt: true } })
    }
  } else {
    empresa = await prisma.crmEmpresa.findUnique({ where: { id: identity.empresaId }, select: { nombre: true, nif: true, activo: true, updatedAt: true } })
    if (!empresa) return { status: 404 }
    // CRM sin Clientes sólo lee su cabecera; ni enlaces, ni cuentas ISP/web.
    if (clientes.lectura) {
      const [links, directSources] = await Promise.all([
        prisma.crmEmpresaCliente.findMany({ where: { empresaId }, select: { clienteId: true }, orderBy: { clienteId: 'asc' }, take: M12_LINK_LIMIT + 1 }),
        prisma.ispClienteArea1.findMany({ where: { crmEmpresaId: empresaId }, select: M12_SOURCE_SELECT, orderBy: { id: 'asc' }, take: M12_LINK_LIMIT + 1 }),
      ])
      // No escoger arbitrariamente identidad cuando la lectura de enlaces está truncada.
      if (links.length > M12_LINK_LIMIT || directSources.length > M12_LINK_LIMIT) return { status: 503 }
      clienteIds = [...new Set([...links.map(l => l.clienteId), ...directSources.map(s => s.clienteWebId).filter((v): v is number => v !== null)])].sort((a, b) => a - b)
      if (clienteIds.length > M12_LINK_LIMIT) return { status: 503 }
      if (clienteIds.length) clients = await prisma.clienteWeb.findMany({ where: { id: { in: clienteIds } }, select: WEB_SELECT, take: M12_LINK_LIMIT, orderBy: { id: 'asc' } })
      const sourceRows = await prisma.ispClienteArea1.findMany({
        where: { OR: [{ crmEmpresaId: empresaId }, ...(clienteIds.length ? [{ clienteWebId: { in: clienteIds } }] : []), ...(clients.length ? [{ ispClienteId: { in: clients.map(c => c.ispGestionId) } }] : [])] },
        select: M12_SOURCE_SELECT, orderBy: { id: 'asc' }, take: M12_LINK_LIMIT + 1,
      })
      sourcesComplete = sourceRows.length <= M12_LINK_LIMIT
      sources = sourceRows.slice(0, M12_LINK_LIMIT)
    }
    // El API conserva el id solicitado; el enlace canonical numérico lo decide
    // la página a partir del único vínculo y su permiso Clientes, sin recursión.
    canonical = `crm-${identity.empresaId}`
  }
  const sourceNames = new Set(sources.map(s => s.nombre))
  const sourceDocs = new Set(sources.map(s => s.nif || s.cif || null))
  const sourceUnique = sourcesComplete && sources.length > 0 && sourceNames.size === 1 && sourceDocs.size === 1
  const fallback = clients.length === 1 ? clients[0] : empresa
  const codes = [...new Set(sources.map(s => s.codigo).filter(Boolean))]
  const fallbackCode = clients.length === 1 ? clients[0].codigo : null
  const dates = [...sources.map(s => s.updatedAt), ...clients.map(c => c.updatedAt), ...(empresa ? [empresa.updatedAt] : [])]
  const header: M12Header = {
    id: canonical, nombre: sourceUnique ? sources[0].nombre : fallback?.nombre || 'Cliente sin nombre',
    codigo: codes.length === 1 ? codes[0] : codes.length > 1 ? null : fallbackCode,
    nif: sourceUnique ? sources[0].nif || sources[0].cif : sources.length > 1 ? null : clients.length === 1 ? clients[0].nif || clients[0].cif : empresa?.nif || null,
    activo: sources.length ? sources.some(s => !s.fechaFin) : clients.length ? clients.some(c => c.activo === true) : empresa?.activo === true,
    empresaId, clienteIds, permissions, actualizado: m12Iso(dates.sort((a, b) => b.getTime() - a.getTime())[0]),
  }
  const context: M12Context = { header, userId, impersonating, empresaId, clienteIds, clients, sources, sourcesComplete, permissions }
  return { status: 200, header, context }
}

/** Códigos únicamente de cuentas ya ligadas; no lookup por nombre/email/NIF. */
export function m12ScopedCodes(context: M12Context): string[] {
  return [...new Set([...context.sources.map(s => s.codigo), ...context.clients.map(c => c.codigo)].filter((c): c is string => Boolean(c)).map(normalizarCodigoFicha).filter(Boolean))]
}
