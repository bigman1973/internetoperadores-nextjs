import { notFound, redirect } from 'next/navigation'
import prisma from '@/lib/prisma'
import { registrarArea } from '@/lib/permisos'
import { requireAdminAreaRead } from '@/lib/admin-area-auth'
import CrmCompanyWorkspace from '@/components/admin/CrmCompanyWorkspace'
import CrmCompanyContactsMore from '@/components/admin/CrmCompanyContactsMore'
import type { CompanyFormFields } from '@/components/admin/CrmCompanyForm'
import type { CompanyEditorData } from '@/components/admin/CrmCompanyEditModal'
import { canAccessCrmRelated } from '@/lib/crm-empresas-auth'
import CrmIspFichaResumen from '@/components/admin/CrmIspFichaResumen'
import FichaCliente from '@/components/admin/FichaCliente'
import { cargarFichaCliente } from '@/lib/area1-ficha-cliente'
import { nivelDe } from '@/lib/area1-crm-resumen-vista'
import { avisoAislamiento } from '@/lib/area1-m365'
import { fichaNuevaHabilitada, fichaNuevaDisponibleParaRol } from '@/lib/area1-puertas-produccion'
import { getDefaultEmailSender } from '@/lib/email'
import { getOutlookConnectionStatus } from '@/lib/outlook-user-connection'
import { verificarPermisoServer } from '@/lib/permisos'
import { leerIdentidadIspEmpresa, identidadIspNoVerificable } from '@/lib/area1-isp-identidad'
import { m12DeploymentEnabled } from '@/lib/m12/policy'
import '@/components/io-ui/io-ui.css'
import { ioFontClasses } from '@/components/io-ui/fonts'
import './area1-ficha.css'

export const dynamic = 'force-dynamic'

export default async function CrmCompanyDetailPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams?: Promise<{ editar?: string }> }) {
  const session = await requireAdminAreaRead('admin.crm.empresas', ['MARKETING', 'VENTAS'])
  const resolvedId = (await params).id
  const editRequested = (await searchParams)?.editar === '1'
  if (!editRequested && m12DeploymentEnabled() && (await verificarPermisoServer(Number(session.user.id), 'admin.clientes.ficha')).lectura) {
    // La misma cuenta enlazada llega a la misma URL; varias cuentas conservan el ámbito de empresa.
    const linked = await prisma.crmEmpresa.findFirst({ where: { id: resolvedId, activo: true }, select: { id: true } })
    if (!linked) notFound()
    const canReadClient = (await verificarPermisoServer(Number(session.user.id), 'admin.clientes')).lectura
    const clients = canReadClient ? await prisma.crmEmpresaCliente.findMany({ where: { empresaId: linked.id }, take: 2, select: { clienteId: true } }) : []
    const key = clients.length === 1 ? String(clients[0].clienteId) : `crm-${linked.id}`
    redirect(`/admin/clientes/${encodeURIComponent(key)}/ficha`)
  }
  const relatedUser = { id: Number(session.user.id), name: session.user.name || '', role: session.user.role }
  const [canReadContacts, canReadClients] = await Promise.all([
    canAccessCrmRelated(relatedUser, 'admin.crm.contactos'), canAccessCrmRelated(relatedUser, 'admin.clientes'),
  ])
  const { id } = await params
  const editar = (await searchParams)?.editar === '1' || !fichaNuevaHabilitada()
  const userId = Number(session.user.id)
  const yo = editar ? null : await prisma.usuarioAdmin.findUnique({ where: { id: userId }, select: { activo: true, rol: true, roles: true } })
  const nuevaDisponible = !editar && yo?.activo === true && fichaNuevaDisponibleParaRol(yo.rol, yo.roles)
  if (nuevaDisponible) {
    const nivel = nivelDe(yo?.rol || relatedUser.role || null, yo?.roles)
    const [ficha, conexion, permisoEmpresa, permisoContacto] = await Promise.all([
      cargarFichaCliente(id, nivel),
      session.impersonation ? Promise.resolve({ enabled: false, connected: false, email: null, mail: false, m365: false, envios: false, lectura: false, mailRead: false, calendarRead: false }) : getOutlookConnectionStatus(userId),
      verificarPermisoServer(userId, 'admin.crm.empresas', yo?.rol || relatedUser.role),
      verificarPermisoServer(userId, 'admin.crm.contactos', yo?.rol || relatedUser.role),
    ])
    if (!ficha) notFound()
    const puedeEscribir = Boolean(permisoEmpresa.escritura) && !session.impersonation
    // La ficha resumida no contiene todos los campos locales ni la versión del editor.
    // Sólo se proyectan para escritores; no se vuelve a leer ISP ni se carga el workspace.
    let companyEditor: CompanyEditorData | null = null
    if (puedeEscribir) {
      const company = await prisma.crmEmpresa.findFirst({ where: { id, activo: true }, select: {
        id: true, version: true, nombre: true, nif: true, nombreComercial: true, tipo: true, segmentoCrm: true,
        dominio: true, web: true, telefono: true, email: true, sector: true, direccion: true,
        codigoPostal: true, localidad: true, provincia: true, pais: true, descripcion: true,
      } })
      if (!company) notFound()
      const identidadIsp = ficha.identidadIsp || identidadIspNoVerificable({ nombre: company.nombre, nif: company.nif })
      companyEditor = {
        id: company.id, version: company.version, identidadIsp, nombre: identidadIsp.nombre, nif: identidadIsp.nif || '',
        nombreComercial: company.nombreComercial || '', tipo: company.tipo, segmentoCrm: company.segmentoCrm,
        dominio: company.dominio || '', web: company.web || '', telefono: company.telefono || '', email: company.email || '',
        sector: company.sector || '', direccion: company.direccion || '', codigoPostal: company.codigoPostal || '',
        localidad: company.localidad || '', provincia: company.provincia || '', pais: company.pais || '', descripcion: company.descripcion || '',
      }
    }
    return <div className={`io-ui area1-ficha ${ioFontClasses}`}>
      <FichaCliente ficha={ficha} companyEditor={companyEditor} puedeEscribir={puedeEscribir} puedeEscribirContactos={Boolean(permisoContacto.escritura) && !session.impersonation} m365={{ aviso: avisoAislamiento(), conexion, corporativo: getDefaultEmailSender(), connectUrl: `/api/admin/integraciones/outlook/connect?returnTo=${encodeURIComponent(`/admin/crm/empresas/${id}`)}` }} />
    </div>
  }
  const [, company] = await Promise.all([
    registrarArea('admin.crm.empresas', 'CRM > Empresas', 'admin.crm'),
    prisma.crmEmpresa.findFirst({ where: { id, activo: true }, relationLoadStrategy: 'join', include: {
      contactos: { where: { activo: true }, take: canReadContacts ? 150 : 0, include: { contacto: { select: { id: true, nombre: true, email: true, telefono: true, empresa: true, clienteWebId: true } } }, orderBy: [{ principal: 'desc' }, { createdAt: 'asc' }] },
      clientes: { take: canReadClients ? 60 : 0, include: { cliente: { select: { id: true, nombre: true, codigo: true, activo: true, segmentoCrm: true, personaFisica: true, cif: true, nif: true } } }, orderBy: { clienteId: 'asc' } },
      _count: { select: { contactos: { where: { activo: true } }, clientes: true } },
    } }),
  ])
  if (!company) notFound()
  const identidadCrm = { nombre: company.nombre, nif: company.nif }
  const identidadIsp = await leerIdentidadIspEmpresa(prisma, company.id, identidadCrm).then(l => l.identidad).catch(() => identidadIspNoVerificable(identidadCrm))
  const fields: CompanyFormFields = {
    nombre: identidadIsp.nombre, nombreComercial: company.nombreComercial || '', nif: identidadIsp.nif || '', tipo: company.tipo, identidadIsp,
    segmentoCrm: company.segmentoCrm, dominio: company.dominio || '', web: company.web || '', telefono: company.telefono || '',
    email: company.email || '', sector: company.sector || '', direccion: company.direccion || '', codigoPostal: company.codigoPostal || '',
    localidad: company.localidad || '', provincia: company.provincia || '', pais: company.pais || '', descripcion: company.descripcion || '',
  }
  return <><CrmCompanyWorkspace canReadContacts={canReadContacts} canReadClients={canReadClients} company={{
    id: company.id, ...fields, version: company.version, origen: company.origen,
    updatedAt: company.updatedAt.toLocaleDateString('es-ES'), updatedBy: company.actualizadoPor,
    importedAt: company.sincronizadoAt?.toLocaleDateString('es-ES') || null,
    contactCount: company._count.contactos, customerCount: company._count.clientes,
  }} contacts={canReadContacts ? company.contactos.map((association) => ({
    id: association.contactoId, name: association.contacto.nombre || association.contacto.email || 'Contacto sin nombre',
    email: association.contacto.email, phone: association.contacto.telefono, role: association.papel,
    isPrimary: association.principal, isCustomer: Boolean(association.contacto.clienteWebId), origin: association.origen,
  })) : []} customers={canReadClients ? company.clientes.map(({ cliente }) => ({ id: cliente.id, name: cliente.nombre, code: cliente.codigo,
    active: Boolean(cliente.activo), segment: cliente.segmentoCrm, personaFisica: Boolean(cliente.personaFisica), nif: cliente.cif || cliente.nif,
  })) : []} /><CrmCompanyContactsMore companyId={company.id} total={canReadContacts ? company._count.contactos : 0} />{canReadClients && <CrmIspFichaResumen crmEmpresaId={company.id} clienteWebIds={company.clientes.map((link) => link.clienteId)} />}</>
}
