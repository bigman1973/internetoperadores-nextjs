import { centimos, fechaValida, mesesPeriodo, mismaIdentidadCliente, normalizar, periodicidad, type Periodicidad, type ServicioRenovacion } from './core'
export interface ContratoOrigen {
  id: string; contrato: string; cliente: string; clienteClave: string | null; nif: string | null
  producto: string; proveedor: string | null; inicio: string | null; fin: string | null
  periodicidad: string | null; concepto: string | null; cantidad: unknown; venta: unknown; fuente: string
}
export interface ContratoProyeccion {
  contrato: string; clienteClave: string | null; nif: string | null; producto: string | null
  cantidad: unknown; coste: unknown; venta: unknown; periodicidad: string | null; inicio: string | null; fin: string | null
}
const cantidad = (v: unknown): number | null => v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : null
const product = (v: string) => /GOOGLE|GSUITE/.test(normalizar(v)) ? 'Google Workspace' : /DACAST|PLATAFORMATVONLINE/.test(normalizar(v)) ? 'Dacast' : /ZOOM|WESTTELCO/.test(normalizar(v)) ? 'Zoom' : v
const vendor = (v: string, p: string | null): string | null => p || (v === 'Google Workspace' ? 'Google' : v === 'Dacast' ? 'Dacast' : v === 'Zoom' ? 'West Telco' : null)
function mismaIdentidad(c: ContratoOrigen, p: ContratoProyeccion) { return c.contrato === p.contrato && mismaIdentidadCliente(c, p) }
function notaPeriodicidad(p: Periodicidad) { return p === 'SIN_DATO' || p === 'OTRA' ? 'Falta una periodicidad y una fecha de facturación confirmadas.' : 'Calendario calculado desde la fecha de inicio. La venta registrada no confirma por sí sola el importe de cada factura.' }
/** Datos de origen y planificación se conservan separados; no contiene persistencia ni sincronización. */
export function construirInventario(contratos: readonly ContratoOrigen[], proyecciones: readonly ContratoProyeccion[]): ServicioRenovacion[] {
  const duplicados = new Set(contratos.filter((c, i) => contratos.findIndex(x => x.contrato === c.contrato) !== i).map(c => c.contrato))
  if (duplicados.size) throw Error('CONTRATOS_AMBIGUOS')
  const all: ServicioRenovacion[] = contratos.map(c => {
    const matches = proyecciones.filter(p => mismaIdentidad(c, p)), p = matches.length === 1 ? matches[0] : null
    const producto = product(p?.producto || c.producto)
    // El concepto ISP identifica trimestre/mes. Nunca se inventa una periodicidad mensual por ausencia.
    const origen = periodicidad(c.periodicidad || c.concepto)
    const per = origen === 'SIN_DATO' || origen === 'OTRA' ? periodicidad(p?.periodicidad) : origen
    return { id: `contrato:${c.contrato}`, contrato: c.contrato, cliente: c.cliente, clienteClave: c.clienteClave, nif: c.nif,
      producto, cantidad: cantidad(c.cantidad) ?? cantidad(p?.cantidad), proveedor: vendor(producto, c.proveedor),
      inicio: fechaValida(c.inicio) ?? fechaValida(p?.inicio), fin: fechaValida(c.fin), renovacionProveedor: null,
      periodicidadOrigen: origen, periodicidad: per, cambioDesde: null,
      ventaCentimos: centimos(c.venta), costeCentimos: centimos(p?.coste), importePrevistoCentimos: null,
      primeraFactura: null, fuente: c.fuente, notas: [notaPeriodicidad(per), ...(p ? ['Coste de referencia de la última proyección del panel; no es un nuevo cargo ni un coste anual confirmado.'] : [])] }
  })
  // Encargo de Víctor del 24/12/2026: es planificación, no un cambio de contrato o factura ISP.
  const esBorges = (s: ServicioRenovacion) => normalizar(s.nif) === 'P2507000D' || (!s.nif && s.clienteClave === '000101005075')
  const borges = all.find(s => s.contrato === '2553' && esBorges(s))
  const baseBorges: ServicioRenovacion = borges ?? {
    id: 'plan:borges-google-2553', contrato: '2553', cliente: 'Ajuntament de les Borges Blanques', clienteClave: null, nif: 'P2507000D', producto: 'Google Workspace', cantidad: null, proveedor: 'Google', inicio: null, fin: null,
    renovacionProveedor: null, periodicidadOrigen: 'SIN_DATO', periodicidad: 'TRIMESTRAL', cambioDesde: null, ventaCentimos: null, costeCentimos: null, importePrevistoCentimos: null, primeraFactura: null, fuente: 'Encargo de Víctor · 24/12/2026', notas: ['Contrato no localizado inequívocamente en el inventario de origen.'] }
  const fira = all.find(s => s.contrato === '4271' && mismaIdentidadCliente(baseBorges, s))
  baseBorges.cantidad = 56; baseBorges.periodicidad = 'TRIMESTRAL'; baseBorges.primeraFactura = '2027-01-01'
  baseBorges.importePrevistoCentimos = (56 + 6) * 810 * 3
  baseBorges.componentes = [
    { nombre: 'Google Workspace', contrato: '2553', cantidad: 56, precioMensualCentimos: 810, importeCentimos: 56 * 810 * 3 },
    { nombre: "Fira de l’Oli", contrato: fira?.contrato ?? null, cantidad: 6, precioMensualCentimos: 810, importeCentimos: 6 * 810 * 3 },
  ]
  baseBorges.notas.push('Próxima factura 01/01/2027, enero–marzo: 56 usuarios Google + 6 Fira de l’Oli a 8,10 €/usuario/mes. Previsión sin IVA según el encargo de Víctor del 24/12; no modifica el precio guardado en ISP.', 'Fira se incluye en este aviso único. Sus líneas deben comprobarse por separado en Facturación.')
  if (!borges) all.push(baseBorges)
  for (const s of all) {
    if ((s.contrato === '5829' && ['VALLCOMPANY', 'VALLCOMPANYS', 'VALLCOMPANYSSA', 'VALLCOMPANYSSAU'].includes(normalizar(s.cliente))) || (s.contrato === '5277' && ['SANTBER', 'SANTBER2020', 'SANTBER2020SL'].includes(normalizar(s.cliente)))) {
      s.periodicidad = 'MENSUAL'; s.cambioDesde = '2027-01-01'; s.primeraFactura = '2027-01-01'
      s.notas.push('Pasa a facturación mensual desde enero de 2027 según Víctor (24/12). Se conserva la periodicidad del origen. Confirma el importe mensual en ISP; no se divide automáticamente la cuota trimestral.')
    }
  }
  for (const [contrato, cliente] of [['5829', 'Vall Companys'], ['5277', 'Santber 2020 SL']]) {
    if (!all.some(s => s.contrato === contrato && s.cambioDesde === '2027-01-01')) all.push({
      id: `plan:mensual:${contrato}`, contrato, cliente, clienteClave: null, nif: null, producto: 'Servicios: cambio a mensual',
      cantidad: null, proveedor: null, inicio: null, fin: null, renovacionProveedor: null, periodicidadOrigen: 'SIN_DATO',
      periodicidad: 'MENSUAL', cambioDesde: '2027-01-01', primeraFactura: '2027-01-01', ventaCentimos: null, costeCentimos: null,
      importePrevistoCentimos: null, fuente: 'Planificación de Víctor · 24/12/2026',
      notas: ['Cambio a mensual desde enero de 2027. Contrato de origen no identificado para este cliente; cantidades, proveedor y cuota sin dato. Comprueba la identidad del cliente y el contrato en ISP antes de facturar.'],
    })
  }
  const dacast = all.find(s => s.contrato === '4922' && esBorges(s))
  const d: ServicioRenovacion = dacast ?? { id: 'plan:borges-dacast-4922', contrato: '4922', cliente: baseBorges.cliente, clienteClave: baseBorges.clienteClave, nif: 'P2507000D', producto: 'Dacast', cantidad: null, proveedor: 'Dacast', inicio: null, fin: null, renovacionProveedor: null, periodicidadOrigen: 'SIN_DATO', periodicidad: 'ANUAL', cambioDesde: null, ventaCentimos: null, costeCentimos: null, importePrevistoCentimos: null, primeraFactura: null, fuente: 'Referencia anual Dacast ya existente en el panel', notas: [] }
  d.producto = 'Dacast'; d.proveedor = 'Dacast'; d.periodicidad = 'ANUAL'; d.renovacionProveedor = '2027-10-26'; d.calendarioConfirmado = false
  // La factura de cliente se conoce por mes, no por día: no fijar ficticiamente 26/10 como fecha de venta.
  d.primeraFactura = null; d.inicio = '2026-10-26'; d.importePrevistoCentimos = null
  if (!dacast) d.ventaCentimos = 200000
  d.costeCentimos = 183458
  d.notas.push('Vigencia proveedor 26/10/2026–26/10/2027. Renovación proveedor 26/10/2027. Próxima factura de licencia: octubre de 2027; día pendiente de confirmar.', 'Venta anual de licencia 2.000,00 €; coste octubre 2026 confirmado por Víctor en el panel: 1.834,58 €, comisión incluida. El soporte mensual 4923 no se suma de nuevo.', 'La fecha del proveedor no se utiliza como fecha exacta de factura del cliente.')
  if (!dacast) all.push(d)
  return all.filter(s => s !== fira && (s.id === baseBorges.id || s.id === d.id || s.cambioDesde || (mesesPeriodo(s.periodicidad) ?? 0) > 1 || ['Zoom'].includes(s.producto) || (['OTRA', 'SIN_DATO'].includes(s.periodicidad) && /LICENCI|HOSTING|DOMINIO|BACKUP|GOOGLE|CLOUD/.test(normalizar(s.producto)))))
    .sort((a, b) => a.cliente.localeCompare(b.cliente, 'es') || (a.contrato ?? '').localeCompare(b.contrato ?? ''))
}
