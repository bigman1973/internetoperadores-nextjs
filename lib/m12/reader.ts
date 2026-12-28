import type { Prisma } from '@prisma/client'
import prisma from '@/lib/prisma'
import { getOutlookConnectionStatus, getOutlookUserAccessToken } from '@/lib/outlook-user-connection'
import { direccionesRecibidos, leerCorreosRecibidos } from '@/lib/area1-m365-graph'
import { leerRentabilidadFicha, mesesCompletosFicha, normalizarCodigoFicha } from '@/lib/area1-ficha-rentabilidad'
import { rowTotals } from '@/app/admin/rentabilidad/io-model'
import { noKnownCost } from '@/app/admin/rentabilidad/view-model'
import type { M12Context } from './auth'
import type { M12Block, M12BlockData, M12Contract, M12Event, M12Margin } from './types'
import { M12AccessError, M12_LIMIT, m12BlockAllowed, m12Iso, m12Number, m12DeploymentEnabled, m12Text, persistedIspNumericId } from './policy'
import { DEBT_CRITERION, debtDateBands, m12InvoiceGaps, unavailableM12Debt } from './finance'
import { readM12Mailbox } from './outlook'

const CAP = M12_LIMIT + 1
const incompleteSources = 'Vínculos o cuentas locales truncados; los datos y totales pueden ser parciales.'
const CONTRACT_SELECT = {
  id: true, codigoContratoIsp: true, tarifa: true, descripcion: true, estado: true, activo: true,
  importeSinIva: true, periodicidad: true, fechaAlta: true, fechaBaja: true, permanenciaHasta: true,
  presenteEnUltimoFichero: true, updatedAt: true,
} satisfies Prisma.IspContratoArea1Select

function invoiceWhere(context: M12Context, today: Date): Prisma.FacturaWhereInput | null {
  // Factura.idCliente es id_cliente ISP, NO ClienteWeb.id. Sin código/nombre/email como join alternativo.
  const ids = [...new Set([...context.sources.map(s => persistedIspNumericId(s.ispClienteId)), ...context.clients.map(c => persistedIspNumericId(c.ispGestionId))].filter((n): n is number => n !== null))]
  return ids.length ? { idCliente: { in: ids }, fecha: { lte: today } } : null
}

async function readDatos(context: M12Context): Promise<M12BlockData['datos']> {
  const campos: [string, string | null][] = [['Nombre', context.header.nombre], ['Código', context.header.codigo], ['NIF/CIF', context.header.nif]]
  const contactos: M12BlockData['datos']['contactos'] = []
  let warning: string | undefined
  let complete = context.sourcesComplete
  if (context.permissions.clientes && context.sources.length === 1) {
    const source = await prisma.ispClienteArea1.findUnique({ where: { id: context.sources[0].id }, select: {
      domicilio: true, codigoPostal: true, municipio: true, provincia: true, pais: true,
      ...(context.permissions.contactos ? { email: true, telefono: true, movil: true } : {}),
    } })
    if (source) {
      campos.push(['Dirección', [source.domicilio, source.codigoPostal, source.municipio, source.provincia, source.pais].filter(Boolean).join(', ') || null], ['Fuente', 'IspClienteArea1 · copia local vinculada'])
      if (context.permissions.contactos) campos.push(['Correo', m12Text(source.email)], ['Teléfono', m12Text(source.telefono || source.movil)])
    }
  } else if (context.permissions.clientes && context.clients.length === 1) {
    const web = await prisma.clienteWeb.findUnique({ where: { id: context.clients[0].id }, select: {
      domicilio: true, codigoPostal: true, municipio: true, localidad: true, provincia: true, pais: true, web: true,
      ...(context.permissions.contactos ? { email: true, telefono: true, movil: true } : {}),
    } })
    if (web) {
      campos.push(['Dirección', [web.domicilio, web.codigoPostal, web.municipio || web.localidad, web.provincia, web.pais].filter(Boolean).join(', ') || null], ['Web', m12Text(web.web)], ['Fuente', 'ClienteWeb · local'])
      if (context.permissions.contactos) campos.push(['Correo', m12Text(web.email)], ['Teléfono', m12Text(web.telefono || web.movil)])
    }
  } else if (context.empresaId && context.permissions.crm) {
    const company = await prisma.crmEmpresa.findUnique({ where: { id: context.empresaId }, select: {
      direccion: true, codigoPostal: true, localidad: true, provincia: true, pais: true, sector: true, web: true,
      ...(context.permissions.contactos ? { email: true, telefono: true } : {}),
    } })
    if (company) {
      campos.push(['Dirección CRM', [company.direccion, company.codigoPostal, company.localidad, company.provincia, company.pais].filter(Boolean).join(', ') || null], ['Sector', m12Text(company.sector)], ['Web', m12Text(company.web)])
      if (context.permissions.contactos) campos.push(['Correo CRM', m12Text(company.email)], ['Teléfono CRM', m12Text(company.telefono)])
    }
  }
  if (context.permissions.contactos) {
    if (context.permissions.crm && context.empresaId) {
      const rows = await prisma.crmEmpresaContacto.findMany({ where: { empresaId: context.empresaId, activo: true },
        orderBy: [{ principal: 'desc' }, { contactoId: 'asc' }], take: CAP,
        select: { papel: true, contacto: { select: { id: true, nombre: true, email: true, telefono: true } } } })
      contactos.push(...rows.slice(0, M12_LIMIT).map(r => ({ ...r.contacto, nombre: m12Text(r.contacto.nombre) || 'Contacto sin nombre', papel: m12Text(r.papel) })))
      if (rows.length > M12_LIMIT) { complete = false; warning = `Contactos truncados a ${M12_LIMIT}.` }
    } else if (context.permissions.clientes && context.clienteIds.length) {
      const rows = await prisma.crmRegistroHubspot.findMany({ where: { clienteWebId: { in: context.clienteIds } }, select: { id: true, nombre: true, email: true, telefono: true }, orderBy: { id: 'asc' }, take: CAP })
      contactos.push(...rows.slice(0, M12_LIMIT).map(r => ({ ...r, nombre: m12Text(r.nombre) || 'Contacto sin nombre', papel: null })))
      if (rows.length > M12_LIMIT) { complete = false; warning = `Contactos truncados a ${M12_LIMIT}.` }
    }
  }
  if (!context.sourcesComplete) warning = [warning, incompleteSources].filter(Boolean).join(' ')
  if (context.sources.length > 1) warning = [warning, 'Varias cuentas ISP: no se fusionan dirección ni identidad fiscal.'].filter(Boolean).join(' ')
  if (!context.permissions.contactos) warning = [warning, 'Contactos ocultos por su permiso independiente.'].filter(Boolean).join(' ')
  return { campos, contactos, completa: complete, ...(warning ? { aviso: warning } : {}) }
}

async function readContratos(context: M12Context): Promise<M12BlockData['contratos']> {
  if (context.sources.length) {
    const rows = await prisma.ispContratoArea1.findMany({ where: { ispClienteRowId: { in: context.sources.map(s => s.id) } }, select: CONTRACT_SELECT, orderBy: [{ activo: 'desc' }, { codigoContratoIsp: 'asc' }, { id: 'asc' }], take: CAP })
    const contratos: M12Contract[] = rows.slice(0, M12_LIMIT).map(r => ({
      id: `isp-${r.id}`, codigo: r.codigoContratoIsp, servicio: m12Text(r.tarifa || r.descripcion) || 'Servicio sin dato', estado: r.estado,
      cantidad: null, precioUnitario: null, venta: m12Number(r.importeSinIva), periodicidad: r.periodicidad,
      alta: m12Iso(r.fechaAlta), fin: m12Iso(r.fechaBaja), fuente: 'IspContratoArea1 · snapshot local', actualizado: m12Iso(r.updatedAt),
    }))
    const warning = [rows.length > M12_LIMIT ? `Contratos truncados a ${M12_LIMIT}; cualquier suma de la lista es parcial.` : '', !context.sourcesComplete ? incompleteSources : '',
      rows.some(r => !r.presenteEnUltimoFichero) || context.sources.some(s => !s.presenteEnUltimoFichero) ? 'Hay datos históricos ausentes del último fichero; su ausencia no acredita una baja.' : '',
      'Cantidad y precio unitario no están persistidos en esta fuente. Venta es importeSinIva, sin normalizar periodicidad.'].filter(Boolean).join(' ')
    return { contratos, completa: rows.length <= M12_LIMIT && context.sourcesComplete, aviso: warning }
  }
  // Fuente ISP existente, aunque sin contratos, manda. Fallback únicamente sin fuente local alguna.
  if (!context.sourcesComplete) return { contratos: [], completa: false, aviso: incompleteSources }
  const ids = [...new Set(context.clients.map(c => c.clienteIdIsp).filter((v): v is string => Boolean(v)))]
  if (!ids.length) return { contratos: [], completa: false, aviso: 'Sin cuenta ISP vinculada ni fallback verificable.' }
  const rows = await prisma.contratoServicio.findMany({ where: { clienteId: { in: ids } }, take: CAP,
    orderBy: [{ activo: 'desc' }, { id: 'asc' }], select: { id: true, ispGestionContratoId: true, tarifa: true, titulo: true, precio: true, activo: true, fechaInicio: true, fechaBaja: true, updatedAt: true } })
  return { contratos: rows.slice(0, M12_LIMIT).map(r => ({ id: `legacy-${r.id}`, codigo: String(r.ispGestionContratoId), servicio: m12Text(r.tarifa || r.titulo) || 'Servicio sin dato', estado: r.activo ? 'Activo' : 'Baja', cantidad: null, precioUnitario: null, venta: m12Number(r.precio), periodicidad: null, alta: m12Iso(r.fechaInicio), fin: m12Iso(r.fechaBaja), fuente: 'ContratoServicio · fallback local sin IspClienteArea1', actualizado: m12Iso(r.updatedAt) })),
    completa: rows.length <= M12_LIMIT, aviso: `Fallback explícito: no hay fuente IspClienteArea1 vinculada. Precio es el importe persistido, no unitario; cantidad/periodicidad sin dato.${rows.length > M12_LIMIT ? ` Lista truncada a ${M12_LIMIT}; totales parciales.` : ''}` }
}

async function readFacturas(context: M12Context, today: Date): Promise<M12BlockData['facturas']> {
  const where = invoiceWhere(context, today)
  if (!where) return { facturas: [], completa: false, deuda: unavailableM12Debt('Sin id_cliente ISP persistido verificable; no se cruza por nombre, email ni NIF.'), aviso: 'Facturas manuales o emitidas sin FK de fuente verificable no se atribuyen por nombre/CIF.' }
  const bands = debtDateBands(today)
  const positiveWhere: Prisma.FacturaWhereInput = { AND: [where, { totalPendiente: { gt: 0 } }] }
  const [rows, total, ...ageTotals] = await Promise.all([
    prisma.factura.findMany({ where, take: CAP, orderBy: [{ fecha: 'desc' }, { id: 'desc' }],
      select: { id: true, numeroDocumento: true, fecha: true, total: true, totalPendiente: true, situacion: true,
        facturaEmitidaB4: { select: { fechaVencimiento: true } } } }),
    prisma.factura.aggregate({ where: positiveWhere, _sum: { totalPendiente: true } }),
    ...bands.map(b => prisma.factura.aggregate({ where: { AND: [positiveWhere, { fecha: { ...(b.gte ? { gte: b.gte } : {}), ...(b.lt ? { lt: b.lt } : {}) } }] }, _sum: { totalPendiente: true } })),
  ])
  const warning = [rows.length > M12_LIMIT ? `Lista truncada a ${M12_LIMIT}; la deuda se agrega sobre todas las facturas locales vinculadas, no sobre la lista.` : '', !context.sourcesComplete ? incompleteSources : '',
    'Fuente Factura local de ISP. Vencimiento sólo de FacturaEmitida enlazada por FK; estado y saldo permanecen ISP local. Emisión no acredita cobro bancario. Antigüedad por fecha de factura, no por vencimiento. La cobertura de importación ISP no está certificada. No se atribuyen FacturaEmitida sin FK verificable.'].filter(Boolean).join(' ')
  return {
    facturas: rows.slice(0, M12_LIMIT).map(r => ({ id: `isp-factura-${r.id}`, numero: r.numeroDocumento, fecha: r.fecha.toISOString(), vencimiento: m12Iso(r.facturaEmitidaB4?.fechaVencimiento), total: m12Number(r.total)!, pendiente: m12Number(r.totalPendiente), estado: r.situacion, fuente: 'Factura · ISP local, id_cliente vinculado' })),
    completa: rows.length <= M12_LIMIT && context.sourcesComplete,
    deuda: { total: m12Number(total._sum.totalPendiente) ?? 0, completa: context.sourcesComplete, criterio: DEBT_CRITERION + (!context.sourcesComplete ? ` ${incompleteSources}` : ''), tramos: bands.map((b, i) => ({ etiqueta: b.etiqueta, importe: m12Number(ageTotals[i]._sum.totalPendiente) ?? 0 })) }, aviso: warning,
  }
}

async function readMargen(context: M12Context, today: Date): Promise<M12BlockData['margen']> {
  const codes = [...new Set([...context.sources.map(s => s.codigo), ...context.clients.map(c => c.codigo)].filter(Boolean).map(normalizarCodigoFicha))]
  const month = mesesCompletosFicha(today).at(-1)!
  if (!codes.length) return { mes: month, servicios: [], total: null, aviso: 'Sin código ISP persistido vinculado: no se lee ningún snapshot de otro cliente.' }
  if (!context.sourcesComplete) return { mes: month, servicios: [], total: null, aviso: incompleteSources + ' No se atribuye snapshot sin identidad completa.' }
  // Rechazar código compartido fuera del scope antes de leer fotos. No escoger por orden/nombre.
  const owners = await prisma.$queryRaw<Array<{ id: string; webId: number | null; empresaId: string | null }>>`
    SELECT id, cliente_web_id AS "webId", crm_empresa_id AS "empresaId" FROM area1_isp_clientes
    WHERE regexp_replace(regexp_replace(btrim(codigo), '^ISP(?=[0-9]+$)', '', 'i'), '^0+(?=[0-9])', '') = ANY(${codes}::text[])
    ORDER BY id LIMIT 501`
  if (owners.length > 500 || owners.some(o => !context.sources.some(s => s.id === o.id))) return { mes: month, servicios: [], total: null, aviso: 'Código ISP compartido o ambiguo fuera de los vínculos de la ficha: no se atribuye margen.' }
  const webOwners = await prisma.$queryRaw<Array<{ id: number }>>`
    SELECT id FROM clientes_web
    WHERE regexp_replace(regexp_replace(btrim(codigo), '^ISP(?=[0-9]+$)', '', 'i'), '^0+(?=[0-9])', '') = ANY(${codes}::text[])
    ORDER BY id LIMIT 501`
  if (webOwners.length > 500 || webOwners.some(o => !context.clienteIds.includes(o.id))) return { mes: month, servicios: [], total: null, aviso: 'Código compartido por otra cuenta ClienteWeb; snapshot no atribuible de forma unívoca.' }
  let reads = 0, truncated = false
  // El helper nativo pagina a 500. Acotar esta ficha a 12 lecturas (metadatos + 5.500 filas).
  const db = { $queryRaw: async <T>(strings: TemplateStringsArray, ...values: any[]): Promise<T> => {
    if (++reads > 12) { truncated = true; return [] as T }
    return prisma.$queryRaw<T>(strings, ...values)
  } }
  const projection = await leerRentabilidadFicha(db, codes, today)
  const snapshot = projection.rentabilidad.snapshot
  if (!snapshot) return { mes: month, servicios: [], total: null, aviso: 'No hay snapshot del último mes cerrado; no se reemplaza por un mes previo ni se recalcula ISP.' }
  type SnapshotContract = { client: string; code: string; name: string | null; data: Record<string, unknown> }
  const serviceRows = await prisma.$queryRaw<SnapshotContract[]>`
    WITH snapshot AS (SELECT payload FROM rentabilidad_snapshots WHERE id = ${snapshot.id} LIMIT 1),
    clients AS (
      SELECT c.row FROM snapshot s CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(s.payload->'clients') = 'array' THEN s.payload->'clients' ELSE '[]'::jsonb END) c(row)
      WHERE regexp_replace(regexp_replace(btrim(c.row->>'clientCode'), '^ISP(?=[0-9]+$)', '', 'i'), '^0+(?=[0-9])', '') = ANY(${codes}::text[])
    )
    SELECT c.row->>'clientCode' AS client, k.row->>'contractCode' AS code, COALESCE(k.row->>'product', k.row->>'service', k.row->>'label') AS name,
      jsonb_build_object('income', k.row->'income', 'rawIncome', k.row->'rawIncome', 'cost', k.row->'cost', 'rawCost', k.row->'rawCost',
      'estimatedCost', k.row->'estimatedCost', 'rawEstimatedCost', k.row->'rawEstimatedCost', 'pending', k.row->'pending', 'pendingCost', k.row->'pendingCost', 'status', k.row->'status', 'estado', k.row->'estado') AS data
    FROM clients c CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(c.row->'contracts') = 'array' THEN c.row->'contracts' ELSE '[]'::jsonb END) WITH ORDINALITY k(row, ord)
    ORDER BY client, code, k.ord LIMIT 201`
  const keyOf = (r: SnapshotContract) => `${normalizarCodigoFicha(r.client)}:${normalizarCodigoFicha(r.code)}`
  const counts = new Map<string, number>()
  for (const row of serviceRows) counts.set(keyOf(row), (counts.get(keyOf(row)) || 0) + 1)
  const ambiguous = serviceRows.some(r => !r.code || counts.get(keyOf(r))! > 1)
  const servicios: M12Margin[] = serviceRows.slice(0, M12_LIMIT).map(r => {
    const totals = rowTotals(r.data, 'real'), unknown = noKnownCost(r.data)
    const unidentified = !r.code || counts.get(keyOf(r))! > 1
    return { contrato: `${r.client || 'Sin cliente'} / ${r.code || 'Sin código'}${unidentified ? ' (identidad ambigua)' : ''}`, servicio: m12Text(r.name) || 'Servicio sin dato en snapshot', venta: unidentified ? null : totals.income, coste: unidentified || unknown ? null : totals.costReal, costeEstimado: unidentified || unknown ? null : totals.costEst, margen: unidentified || unknown ? null : totals.margin, porcentaje: unidentified || unknown ? null : totals.marginPct }
  })
  const latest = projection.margenUltimo
  const index = projection.rentabilidad.meses.indexOf(month)
  const total: M12Margin | null = !truncated && context.sourcesComplete && latest ? { contrato: 'TOTAL', servicio: 'Total del cliente en snapshot', venta: projection.rentabilidad.ingreso[index], coste: latest.costeReal, costeEstimado: latest.costeEstimado, margen: latest.margen, porcentaje: latest.pct } : null
  return { mes: month, servicios, total, aviso: [
    `Snapshot ${snapshot.id} · ${snapshot.kind} v${snapshot.version}, mes ${month}. Cifras nativas de la foto; sin fuentes ISP vivas ni recálculo.`,
    serviceRows.length > M12_LIMIT ? `Servicios truncados a ${M12_LIMIT}; sumas de la lista parciales. Total procede de filas cliente del snapshot.` : '',
    ambiguous ? 'Hay contratos repetidos o sin código dentro de una cuenta: cifras por contrato ambiguas ocultas, sin escoger por orden ni nombre.' : '',
    truncated ? 'Lectura de snapshot truncada al límite de consultas; total no disponible.' : '', !context.sourcesComplete ? incompleteSources : '',
    'Coste estimado se mantiene separado del coste real. No es un cierre certificado.',
  ].filter(Boolean).join(' ') }
}

async function readRenovaciones(context: M12Context, today: Date): Promise<M12BlockData['renovaciones']> {
  const rows = context.sources.length ? await prisma.ispContratoArea1.findMany({
    where: { ispClienteRowId: { in: context.sources.map(s => s.id) }, activo: true, fechaBaja: null },
    select: { id: true, codigoContratoIsp: true, tarifa: true, fechaAlta: true, permanenciaHasta: true, periodicidad: true }, orderBy: [{ permanenciaHasta: 'asc' }, { id: 'asc' }], take: CAP,
  }) : []
  const renovaciones = rows.slice(0, M12_LIMIT).filter(r => r.permanenciaHasta).map(r => ({ contrato: r.codigoContratoIsp, servicio: m12Text(r.tarifa) || 'Servicio sin dato', fecha: r.permanenciaHasta!.toISOString(), tipo: 'Fin de permanencia (no fecha de renovación)' }))
  let periodos: M12BlockData['renovaciones']['periodos'] = []
  let invoicesTruncated = false
  const where = context.permissions.finanzas ? invoiceWhere(context, today) : null
  if (where && rows.some(r => r.fechaAlta && /^mensual$/i.test(r.periodicidad || ''))) {
    const months = mesesCompletosFicha(today)
    // Sólo fechas; esta sección no puede filtrar ni transmitir importes de facturas.
    const invoices = await prisma.factura.findMany({ where: { AND: [where, { fecha: { gte: new Date(`${months[0]}-01T00:00:00Z`) } }] }, select: { fecha: true }, orderBy: [{ fecha: 'desc' }, { id: 'desc' }], take: CAP })
    invoicesTruncated = invoices.length > M12_LIMIT
    const starts = rows.filter(r => /^mensual$/i.test(r.periodicidad || '')).map(r => m12Iso(r.fechaAlta)).filter((v): v is string => Boolean(v)).sort()
    periodos = m12InvoiceGaps(months, invoices.map(r => r.fecha.toISOString().slice(0, 7)), starts[0] || null)
  }
  // Completitud de la lectura local, no certificación de cobertura ISP.
  return { renovaciones, periodos, completa: rows.length <= M12_LIMIT && !invoicesTruncated && context.sourcesComplete, aviso: [
    'Esta fuente sólo registra permanencia: no hay fecha de renovación contractual verificable. Las fechas son fin de permanencia, no compromisos de renovación.',
    'Periodos sin factura local son señales REVISAR, no prueba definitiva: cobertura de importación, facturación por otro contrato y periodicidad pueden ser incompletas.',
    !context.permissions.finanzas ? 'Sin permiso financiero: no se consultan facturas ni se muestran señales de periodos.' : '',
    invoicesTruncated ? `Cobertura de fechas de factura truncada a ${M12_LIMIT}; las señales de periodos son parciales.` : '',
    rows.length > M12_LIMIT ? `Contratos truncados a ${M12_LIMIT}; señales y fechas parciales.` : '', !context.sourcesComplete ? incompleteSources : '',
    !context.sources.length ? 'Sin fuente ISP local; no se infieren permanencias desde el fallback.' : '',
  ].filter(Boolean).join(' ') }
}

async function readActividad(context: M12Context): Promise<M12BlockData['actividad']> {
  if (!context.empresaId) return { eventos: [], notas: [], actuaciones: [], completa: false, aviso: 'Sin empresa CRM persistida vinculada. No se buscan coincidencias por nombre/email. Incidencias: sin tabla fuente vinculable fiable.' }
  // Ámbito empresa exacto: no extender a actividades de contactos compartidos con otras empresas.
  // CORREO se excluye en SQL; este bloque nunca elude la puerta de Outlook.
  const rows = await prisma.crmActividad.findMany({ where: { empresaId: context.empresaId, tipo: { not: 'CORREO' } },
    select: { id: true, tipo: true, titulo: true, descripcion: true, fechaActividad: true, creadoPorNombre: true, origen: true }, orderBy: [{ fechaActividad: 'desc' }, { id: 'desc' }], take: CAP })
  const all: M12Event[] = rows.slice(0, M12_LIMIT).map(r => ({ id: r.id, fecha: r.fechaActividad.toISOString(), tipo: r.tipo, titulo: m12Text(r.titulo, 250) || r.tipo, texto: m12Text(r.descripcion, 1000), autor: m12Text(r.creadoPorNombre, 250), fuente: `CrmActividad · ${r.origen}` }))
  return { eventos: all.filter(r => r.tipo !== 'NOTA'), notas: context.permissions.notas ? all.filter(r => r.tipo === 'NOTA') : [], actuaciones: all.filter(r => r.tipo !== 'NOTA'), completa: rows.length <= M12_LIMIT,
    aviso: `Actividad, notas y actuaciones CRM persistidas en el ámbito empresa; no son incidencias verificadas. No se consulta GuardiaIncidencia sin vínculo fiable de cliente. Correos sólo en su bloque propio.${rows.length > M12_LIMIT ? ` Historial truncado a ${M12_LIMIT}.` : ''}` }
}

async function readCorreos(context: M12Context): Promise<M12BlockData['correos']> {
  return readM12Mailbox(context.userId, context.impersonating, {
    identity: () => prisma.usuarioAdmin.findUnique({ where: { id: context.userId }, select: { id: true, activo: true, email: true } }),
    status: () => getOutlookConnectionStatus(context.userId),
    addresses: async () => {
      // readM12Block exige CRM + Contactos antes de leer dirección alguna.
      if (context.empresaId) {
        const company = await prisma.crmEmpresa.findUnique({ where: { id: context.empresaId }, select: {
          email: true, contactos: { where: { activo: true }, orderBy: [{ principal: 'desc' }, { contactoId: 'asc' }], take: 50,
            select: { contacto: { select: { email: true } } } },
        } })
        return direccionesRecibidos([company?.email, ...(company?.contactos.map(r => r.contacto.email) || [])])
      }
      if (!context.clienteIds.length) return []
      const contacts = await prisma.crmRegistroHubspot.findMany({ where: { clienteWebId: { in: context.clienteIds } }, select: { email: true }, orderBy: { id: 'asc' }, take: 50 })
      return direccionesRecibidos(contacts.map(r => r.email))
    },
    // Sólo el helper propio maneja y renueva credenciales; no selección manual,
    // escritura de contenido ni serialización/log de secretos desde M12.
    token: email => getOutlookUserAccessToken(context.userId, email, 'correo-lectura'),
    messages: (token, addresses, since) => leerCorreosRecibidos(token, addresses, { desde: since, top: 25 }),
  })
}

/** La puerta se comprueba ANTES de consultar la tabla de cualquier bloque. */
export async function readM12Block<K extends M12Block>(context: M12Context, block: K): Promise<M12BlockData[K]> {
  if (!m12DeploymentEnabled()) throw new M12AccessError(404, 'Ficha no disponible.')
  if (!context || !m12BlockAllowed(context.permissions, block) || (block === 'correos' && context.impersonating)) throw new M12AccessError(403, 'No tienes permiso para este bloque.')
  const today = new Date()
  switch (block) {
    case 'datos': return await readDatos(context) as M12BlockData[K]
    case 'contratos': return await readContratos(context) as M12BlockData[K]
    case 'facturas': return await readFacturas(context, today) as M12BlockData[K]
    case 'margen': return await readMargen(context, today) as M12BlockData[K]
    case 'renovaciones': return await readRenovaciones(context, today) as M12BlockData[K]
    case 'actividad': return await readActividad(context) as M12BlockData[K]
    case 'correos': return await readCorreos(context) as M12BlockData[K]
    default: throw new M12AccessError(400, 'Bloque no válido.')
  }
}
