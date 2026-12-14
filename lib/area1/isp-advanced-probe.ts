import 'server-only'
import { createHash, timingSafeEqual } from 'node:crypto'
import type { IspBookPage, IspBookPreset, IspComparisonPage, IspMaterialTargetRequest } from './isp-advanced-client'

/** 30/11/2026: prueba manual de lectura, NO sincronización. Usa el Bearer del
 * cron existente; jamás crea una sesión, llama a escritores ni devuelve PII. */
export const ISP_ADVANCED_DIAGNOSTIC = 'isp-avanzada'
const HOST = 'https://isp.internetpanel.net'
type Env = Record<string, string | undefined>
export const SAMPLE_OPERATIONS = ['clientes', 'contratos_todos', 'facturas_avanzadas', 'facturacion', 'efectos'] as const
export type SampleOperation = typeof SAMPLE_OPERATIONS[number]
export type ProbeRead = (operation: SampleOperation, params: Record<string, string | number>) => Promise<{ records: readonly Readonly<Record<string, unknown>>[]; receivedRecords?: number }>

export function probeRequestGate(request: Request, env: Env = process.env): { status: number; code: string } | null {
  let isolated = false
  try { const u = new URL(env.DATABASE_URL || ''); isolated = ['postgres:', 'postgresql:'].includes(u.protocol) && u.pathname === '/io_staging_finanzas' && decodeURIComponent(u.username) === 'io_staging_finanzas' } catch {}
  if (env.VERCEL_ENV !== 'preview' || env.VERCEL_GIT_COMMIT_REF !== 'staging' || env.FINANCE_STAGING_SANDBOX !== '1'
    || env.ISPGESTION_ADVANCED_STAGING_READ_ENABLED !== '1' || !isolated) return { status: 404, code: 'STAGING_REQUIRED' }
  const u = new URL(request.url)
  if (request.method !== 'GET' || u.pathname !== '/api/cron/rentabilidad-daily' || u.searchParams.get('diagnostico') !== ISP_ADVANCED_DIAGNOSTIC) return { status: 400, code: 'INVALID_DIAGNOSTIC' }
  if ([...u.searchParams.keys()].some(k => !['diagnostico', 'modo', 'operacion', 'pagina', 'periodo','campos','objetivo','variante','mostrar'].includes(k)) || [...u.searchParams.keys()].some(k => u.searchParams.getAll(k).length !== 1)) return { status: 400, code: 'INVALID_DIAGNOSTIC' }
  const mode = u.searchParams.get('modo') || 'puente'
  const materialMode = mode === 'material-objetivo' || mode === 'material-descubrimiento' || mode === 'material-lineas'
  if(u.searchParams.has('mostrar')&&(mode!=='libro'||u.searchParams.get('operacion')!=='facturas_avanzadas'||(u.searchParams.get('campos')==='billed-match-v2'?!['1','10','25'].includes(u.searchParams.get('mostrar')||''):u.searchParams.get('campos')!=='billed-lines-v1'||!['10','20'].includes(u.searchParams.get('mostrar')||''))))return {status:400,code:'INVALID_DIAGNOSTIC'}
  if(u.searchParams.get('campos')==='billed-match-v2'&&!u.searchParams.has('mostrar'))return {status:400,code:'INVALID_DIAGNOSTIC'}
  if (!materialMode && (u.searchParams.has('objetivo') || u.searchParams.has('variante'))) return { status: 400, code: 'INVALID_DIAGNOSTIC' }
  if(u.searchParams.has('campos')&&(mode!=='libro'||u.searchParams.get('operacion')!=='facturas_avanzadas'||!['detalle-v1','material-v1','billed-lines-v1','billed-match-v2'].includes(u.searchParams.get('campos')||'')))return {status:400,code:'INVALID_DIAGNOSTIC'}
  if (mode === 'diario-seco') {
    // Operación cerrada: una sola página PR25; no campos, mostrar, IDs ni URLs del caller.
    if ([...u.searchParams.keys()].some(k => !['diagnostico', 'modo', 'periodo', 'pagina'].includes(k))
      || !/^2026-(0[1-9]|1[0-2])$/.test(u.searchParams.get('periodo') || '')
      || !/^(0|[1-9]\d{0,2})$/.test(u.searchParams.get('pagina') || '')
      || Number(u.searchParams.get('pagina')) > 200) return { status: 400, code: 'INVALID_DIAGNOSTIC' }
  } else if (mode === 'material-lineas') {
    if (u.searchParams.get('operacion') !== 'facturas_avanzadas' || !/^(?:[1-9]|1[0-5])$/.test(u.searchParams.get('objetivo') || '')
      || (u.searchParams.has('variante') && u.searchParams.get('variante') !== 'pagina-minima')
      || u.searchParams.has('pagina') || u.searchParams.has('periodo')) return { status: 400, code: 'INVALID_DIAGNOSTIC' }
  } else if (materialMode) {
    const variant = u.searchParams.get('variante') || 'pagina-original'
    if (u.searchParams.get('operacion') !== 'facturas_avanzadas' || !/^(?:[1-9]|1[0-5])$/.test(u.searchParams.get('objetivo') || '')
      || !['pagina-original', 'numero-minimo', 'numero-cabecera', 'pagina-minima', 'pagina-json', 'pagina-array',
        ...(mode === 'material-descubrimiento' ? ['pagina-solo-costo'] : [])].includes(variant) || u.searchParams.has('periodo')
      || (mode === 'material-objetivo' && !['pagina-original', 'numero-minimo', 'numero-cabecera'].includes(variant))
      || (variant.startsWith('pagina-') ? u.searchParams.has('pagina') : !['0', '1'].includes(u.searchParams.get('pagina') || '0'))) return { status: 400, code: 'INVALID_DIAGNOSTIC' }
  } else if (mode === 'libro') {
    const operation=u.searchParams.get('operacion')||'',page=u.searchParams.get('pagina')||'0',period=u.searchParams.get('periodo')
    if(!['clientes','contratos_todos','facturas_avanzadas'].includes(operation)||!/^(0|[1-9]\d{0,2})$/.test(page)||Number(page)>(u.searchParams.get('campos')==='billed-match-v2'&&u.searchParams.get('mostrar')==='1'?999:200)
      ||(operation==='facturas_avanzadas'?!/^2026-(0[1-9]|1[0-2])$/.test(period||''):period!==null))return {status:400,code:'INVALID_DIAGNOSTIC'}
  } else if (mode === 'contraste') {
    const operation = u.searchParams.get('operacion') || '', page = u.searchParams.get('pagina') || '0', period = u.searchParams.get('periodo')
    if (!(SAMPLE_OPERATIONS as readonly string[]).includes(operation) || !/^(0|[1-9]\d{0,2})$/.test(page) || Number(page) > 200
      || (['clientes', 'contratos_todos'].includes(operation) ? period !== null : !['2026-10', '2026-11'].includes(period || ''))) return { status: 400, code: 'INVALID_DIAGNOSTIC' }
  } else {
  if (!['puente', 'familias', 'lectura'].includes(mode) || (mode === 'lectura' && !(SAMPLE_OPERATIONS as readonly string[]).includes(u.searchParams.get('operacion') || ''))
    || !['0', '1', '2'].includes(u.searchParams.get('pagina') || '1') || u.searchParams.has('periodo')) return { status: 400, code: 'INVALID_DIAGNOSTIC' }
  }
  const secret = env.RENTABILIDAD_STAGING_CRON_SECRET, actual = request.headers.get('authorization') || ''
  if (!secret || Buffer.byteLength(actual) !== Buffer.byteLength(`Bearer ${secret}`) || !timingSafeEqual(Buffer.from(actual), Buffer.from(`Bearer ${secret}`))) return { status: 401, code: 'UNAUTHORIZED' }
  // Un Bearer de servicio no autoriza requests de una sesión en actuación.
  if (request.headers.get('cookie') || request.headers.get('x-io-acting-session') || request.headers.get('x-io-impersonation-context')) return { status: 403, code: 'SERVICE_ONLY' }
  return null
}

const SAFE_FIELDS = new Set([
  'id', 'clienteid', 'id_cliente', 'cliente', 'codigo', 'codigo_cliente', 'cod_cliente', 'id_contrato', 'contrato', 'numero_contrato',
  'id_tarifa', 'tarifa', 'estado', 'situacion', 'Situacion', 'tipo', 'tipo_documento', 'Factura', 'Numero_operacion',
  'fecha', 'fecha_inicio', 'fecha_fin', 'fecha_alta', 'fecha_baja', 'Fecha_facturacion', 'vencimiento', 'fecha_vencimiento',
  'base_imponible', 'iva', 'total', 'importe', 'cuota', 'precio', 'precio_periodo', 'importe_pendiente', 'periodicidad', 'descripcion_tarifa',
])
const normalizedSafeFields = new Set([...SAFE_FIELDS].map(key => key.toLowerCase().replace(/_/g, '')))
export function projectProbeRecords(records: readonly Readonly<Record<string, unknown>>[]) {
  return records.slice(0, 3).map(row => Object.fromEntries(Object.entries(row).filter(([key, value]) => normalizedSafeFields.has(key.toLowerCase().replace(/_/g, '')) && (value === null || ['string', 'number', 'boolean'].includes(typeof value)))
    .map(([key, value]) => [key, typeof value === 'string' ? value.slice(0, 100) : value])))
}

const comparisonFields = new Set(('id clienteid id_cliente cliente codigo codigo_cliente cod_cliente id_contrato contrato numero_contrato id_albaran id_factura proveedor empresaid '
  + 'personafisica categoria baneado '
  + 'fecha fecha_inicio fechainicio fecha_fin fecha_alta fecha_baja fecha_modificacion fecha_factura fecha_vencimiento vencimiento fecha_cobro fecha_creacion fecha_rectificativa '
  + 'id_tarifa importe_remesar descuento_total permanencia duracion_permanencia periodicidad id_motivobaja '
  + 'base base_imponible base_imponible_operacion total_impuesto iva iva_operacion total importe cuota precio precio_periodo importe_pendiente pendiente total_pendiente total_pendiente_vencido '
  + 'situacion estado tipo tipo_documento serie serie_facturacion serie_factura numero_documento documento numero_operacion factura '
  + 'anulado factura_rectificativa rectificada total_retencion total_descuento coste remesado remesa devuelto impagado proviene_cuota efectos_forma_pago id_cobro forma_cobro moneda_facturacion '
  + 'unidades cantidad descuento precio_unitario id_articulo id_servicio id_producto').split(' '))
const identityFields: Record<string, string> = { nombrecompleto: 'nombre', nombre_comercial: 'nombre', cuenta_nombre: 'nombre', nombre_cliente: 'nombre',
  nif: 'nif', cif: 'nif', nif_cif: 'nif', cuenta_nif: 'nif', titulo: 'titulo', tarifa: 'tarifa', concepto_facturacion: 'concepto' }
const hashIdentity = (prefix: string, value: unknown) => {
  const normalized = String(value ?? '').normalize('NFKD').replace(/\p{M}/gu, '').toUpperCase().replace(/[^A-Z0-9]/g, '')
  return normalized ? createHash('sha256').update(`${prefix}:${normalized}`).digest('hex') : null
}
/** Solo escalares de negocio acreditados y hashes de identidad. Nunca payloads,
 * contactos, credenciales/password_app, bancos/IBAN, domicilios ni observaciones. */
export function projectComparisonRecords(records: readonly Readonly<Record<string, unknown>>[]) {
  return records.map(row => {
    const output: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(row)) {
      const field = key.toLowerCase()
      if (Object.prototype.hasOwnProperty.call(identityFields, field)) { output[`${field}_hash`] = hashIdentity(identityFields[field], value); continue }
      if (!comparisonFields.has(field)) continue
      if (value === null || typeof value === 'boolean' || typeof value === 'number' && Number.isFinite(value)) output[field] = value
      else if (typeof value === 'string' && value.length <= 100 && !/[<>\r\n]/.test(value)) output[field] = value
    }
    return output
  })
}

export async function runIspAdvancedProbe(request: Request, read: ProbeRead, env: Env = process.env, fetcher: typeof fetch = fetch,
  compare?: (operation: SampleOperation, page: IspComparisonPage) => Promise<{ records: readonly Readonly<Record<string, unknown>>[]; receivedRecords?: number; envelope?: string }>,
  book?: (operation:'clientes'|'contratos_todos'|'facturas_avanzadas',page:IspBookPage)=>Promise<{records:readonly Readonly<Record<string,unknown>>[];receivedRecords?:number;envelope?:string}>,
  materialTarget?: (params: IspMaterialTargetRequest) => Promise<{ records: readonly Readonly<Record<string, unknown>>[]; receivedRecords?: number; responseBytes?: number }>) {
  const gate = probeRequestGate(request, env)
  if (gate) return { status: gate.status, body: { codigo: gate.code } }
  const u = new URL(request.url)
  // El handler ofrece el adapter sólo tras comprobar BD y actor vivos. No puente fallback.
  if (u.searchParams.get('modo') === 'diario-seco') return { status: 400, body: { codigo: 'DAILY_PREFLIGHT_HANDLER_REQUIRED' } }
  if (u.searchParams.get('modo') === 'material-lineas') {
    if (!materialTarget) return { status: 503, body: { codigo: 'MATERIAL_TARGET_READER_REQUIRED' } }
    const params: IspMaterialTargetRequest = { objetivo: Number(u.searchParams.get('objetivo')), variante: 'pagina-minima' }
    const { projectIspMaterialLines, IspMaterialLinesError } = await import('./isp-material-lines')
    try {
      // El callback cerrado selecciona y valida la identidad exacta; jamás se
      // busca otra fila, cambia la variante ni se hace fallback al libro.
      const result = await materialTarget(params)
      if (result.records.length !== 1 || result.receivedRecords !== 1 || !Number.isSafeInteger(result.responseBytes)
        || result.responseBytes! < 1 || result.responseBytes! > 10 * 1024 * 1024) throw Error('MATERIAL_TARGET_INVALID')
      return { status: 200, body: { diagnostico: ISP_ADVANCED_DIAGNOSTIC, modo: 'material-lineas',
        operacion: 'facturas_avanzadas', ...params, identidadVerificada: true, recibidos: 1,
        bytesEntradaHTTP: result.responseBytes, material: projectIspMaterialLines(result.records[0]),
        cobertura: 'SOLO_OBJETIVO_MANIFIESTO_NO_TOTAL', ausenciaDetalleAcreditada: false,
        escriturasISP: 0, importaciones: 0, recalculos: 0 } }
    } catch (error) {
      // Ni mensajes upstream/raw, ni records parciales ni evidencia con valores.
      return { status: 502, body: { codigo: error instanceof IspMaterialLinesError ? error.code : 'MATERIAL_LINES_READ_FAILED',
        escriturasISP: 0, importaciones: 0, recalculos: 0 } }
    }
  }
  if (['material-objetivo', 'material-descubrimiento'].includes(u.searchParams.get('modo') || '')) {
    if (!materialTarget) return { status: 503, body: { codigo: 'MATERIAL_TARGET_READER_REQUIRED' } }
    const params: IspMaterialTargetRequest = { objetivo: Number(u.searchParams.get('objetivo')),
      variante: (u.searchParams.get('variante') || 'pagina-original') as IspMaterialTargetRequest['variante'],
      ...(u.searchParams.has('pagina') ? { pagina: Number(u.searchParams.get('pagina')) as 0 | 1 } : {}) }
    const result = await materialTarget(params)
    if (result.records.length !== 1 || result.receivedRecords !== 1 || !Number.isSafeInteger(result.responseBytes)
      || result.responseBytes! < 1 || result.responseBytes! > 10 * 1024 * 1024) throw Error('MATERIAL_TARGET_INVALID')
    // Selección/identidad verificadas por el lector cerrado antes de este punto.
    if (u.searchParams.get('modo') === 'material-descubrimiento') {
      const { inspectMaterialDiscovery } = await import('./isp-material-discovery')
      return { status: 200, body: { diagnostico: ISP_ADVANCED_DIAGNOSTIC, modo: 'material-descubrimiento',
        operacion: 'facturas_avanzadas', ...params, identidadVerificada: true, recibidos: 1,
        bytesEntradaHTTP: result.responseBytes, descubrimiento: inspectMaterialDiscovery(result.records[0]),
        cobertura: 'SOLO_OBJETIVO_MANIFIESTO_NO_TOTAL', ausenciaDetalleAcreditada: false,
        escriturasISP: 0, importaciones: 0, recalculos: 0 } }
    }
    // No se reutiliza projectMaterialBookInspection ni se hashea el payload.
    const { inspectMaterialTargetShape } = await import('./isp-material-probe')
    return { status: 200, body: { diagnostico: ISP_ADVANCED_DIAGNOSTIC, modo: 'material-objetivo',
      operacion: 'facturas_avanzadas', ...params, identidadVerificada: true, recibidos: 1,
      bytesEntradaHTTP: result.responseBytes, shapes: inspectMaterialTargetShape(result.records[0]),
      cobertura: 'SOLO_OBJETIVO_MANIFIESTO_NO_TOTAL', ausenciaDetalleAcreditada: false,
      escriturasISP: 0, importaciones: 0, recalculos: 0 } }
  }
  if(u.searchParams.get('modo')==='libro') {
    if(!book)return {status:503,body:{codigo:'BOOK_READER_REQUIRED'}}
    const operation=u.searchParams.get('operacion') as 'clientes'|'contratos_todos'|'facturas_avanzadas'
    const page:IspBookPage={pagina:Number(u.searchParams.get('pagina')||'0'),...(u.searchParams.has('periodo')?{periodo:u.searchParams.get('periodo')!}:{}),...(u.searchParams.has('campos')?{campos:u.searchParams.get('campos') as IspBookPreset}:{})}
    if(u.searchParams.has('mostrar'))Object.assign(page,{mostrar:Number(u.searchParams.get('mostrar')) as 1|10|20|25})
    if(page.campos==='billed-match-v2') {
      const {projectBilledDocuments}=await import('./isp-billed-document-probe')
      const {IspBilledLinesError}=await import('./isp-billed-lines-probe')
      const {IspAdvancedError}=await import('./isp-advanced-client')
      try {
        const result=await book(operation,page)
        if(!Array.isArray(result.records)||result.records.length>(page.mostrar??0)||(result.receivedRecords??result.records.length)!==result.records.length)throw Error('BILLED_BOOK_INVALID')
        const projection=projectBilledDocuments(result.records)
        return {status:200,body:{diagnostico:ISP_ADVANCED_DIAGNOSTIC,modo:'libro',operacion:operation,pagina:page.pagina,periodo:page.periodo,camposSolicitados:page.campos,mostrar:page.mostrar,recibidos:result.records.length,...projection,formato:result.envelope??'UNVERIFIED',cobertura:'PAGINA_NO_TOTAL',escriturasISP:0,importaciones:0,recalculos:0}}
      } catch(error) {
        return {status:502,body:{codigo:error instanceof IspBilledLinesError?error.code:error instanceof IspAdvancedError?error.code:'BILLED_LINES_READ_FAILED',httpISP:error instanceof IspAdvancedError?error.responseEvidence?.http??null:null,evidenciaRespuesta:error instanceof IspAdvancedError?error.responseEvidence:undefined,escriturasISP:0,importaciones:0,recalculos:0}}
      }
    }
    if(page.campos==='billed-lines-v1') {
      const {projectBilledLineInspection,IspBilledLinesError}=await import('./isp-billed-lines-probe')
      try {
        const result=await book(operation,page)
        if(!Array.isArray(result.records)||result.records.length>(page.mostrar??100)
          ||(result.receivedRecords??result.records.length)!==result.records.length
          ||result.envelope!==undefined&&!['ARRAY','ENVELOPE','TERMINAL_MESSAGE'].includes(result.envelope))throw Error('BILLED_BOOK_INVALID')
        const projection=projectBilledLineInspection(result.records)
        return {status:200,body:{diagnostico:ISP_ADVANCED_DIAGNOSTIC,modo:'libro',operacion:operation,
          pagina:page.pagina,periodo:page.periodo,camposSolicitados:page.campos,mostrar:page.mostrar??100,recibidos:result.records.length,
          ...projection,formato:result.envelope??'UNVERIFIED',
          cobertura:'PAGINA_NO_TOTAL',escriturasISP:0,importaciones:0,recalculos:0}}
      } catch(error) {
        // Sólo código cerrado: no mensaje upstream, payload, huella raw ni salida parcial.
        if(page.mostrar!==undefined) {
          const {IspAdvancedError}=await import('./isp-advanced-client')
          const ispHttp=error instanceof IspAdvancedError&&Number.isInteger(error.responseEvidence?.http)?error.responseEvidence!.http:null
          return {status:502,body:{codigo:error instanceof IspBilledLinesError?error.code:error instanceof IspAdvancedError?error.code:'BILLED_LINES_READ_FAILED',
            httpISP:ispHttp,escriturasISP:0,importaciones:0,recalculos:0}}
        }
        return {status:502,body:{codigo:error instanceof IspBilledLinesError?error.code:'BILLED_LINES_READ_FAILED',
          escriturasISP:0,importaciones:0,recalculos:0}}
      }
    }
    const result=await book(operation,page)
    if(result.records.length>100||(result.receivedRecords??result.records.length)!==result.records.length)throw Error('BOOK_TRUNCATED')
    const projection=page.campos==='material-v1'
      ? (await import('./isp-material-probe')).projectMaterialBookInspection(result.records)
      : (await import('./isp-book-probe')).projectBookInspection(result.records)
    // El catálogo observado usa `campos`; no debe borrar el preset del ensayo.
    const {campos:camposSolicitados,...pageMetadata}=page
    return {status:200,body:{diagnostico:ISP_ADVANCED_DIAGNOSTIC,modo:'libro',operacion:operation,...pageMetadata,...(camposSolicitados?{camposSolicitados}:{}),mostrar:100,recibidos:result.records.length,
      ...projection,formato:result.envelope??'UNVERIFIED',huellaPagina:createHash('sha256').update(JSON.stringify(result.records)).digest('hex'),
      cobertura:'PAGINA_NO_TOTAL',escriturasISP:0,importaciones:0,recalculos:0}}
  }
  if (u.searchParams.get('modo') === 'contraste') {
    if (!compare) return { status: 503, body: { codigo: 'COMPARISON_READER_REQUIRED' } }
    const operation = u.searchParams.get('operacion') as SampleOperation
    const page: IspComparisonPage = { pagina: Number(u.searchParams.get('pagina') || '0'),
      ...(u.searchParams.has('periodo') ? { periodo: u.searchParams.get('periodo') as '2026-10' | '2026-11' } : {}) }
    const result = await compare(operation, page)
    if (result.records.length > 100 || (result.receivedRecords ?? result.records.length) !== result.records.length) throw Error('COMPARISON_TRUNCATED')
    return { status: 200, body: { diagnostico: ISP_ADVANCED_DIAGNOSTIC, modo: 'contraste', operacion: operation, ...page, mostrar: 100,
      recibidos: result.records.length, registros: projectComparisonRecords(result.records),
      formato: result.envelope ?? 'UNVERIFIED',
      campos: [...new Set(result.records.flatMap(row => Object.keys(row)))].slice(0, 500),
      huellaPagina: createHash('sha256').update(JSON.stringify(result.records)).digest('hex'),
      cobertura: 'PAGINA_NO_TOTAL', escriturasISP: 0, importaciones: 0, recalculos: 0 } }
  }
  if ((u.searchParams.get('modo') || 'puente') === 'lectura') {
    const operation = u.searchParams.get('operacion') as SampleOperation
    const params: Record<string, string | number> = { mostrar: 3, pagina: Number(u.searchParams.get('pagina') || '1') }
    if (operation === 'efectos') { params.order = 'ASC'; params.tipo = 'Ventas' }
    else if (operation !== 'facturacion') params.orden = 'ASC'
    // Cuotas: se mantiene fecha_din literal; primera muestra del mes en curso sin filtros de fecha.
    const result = await read(operation, params)
    return { status: 200, body: { diagnostico: ISP_ADVANCED_DIAGNOSTIC, modo: 'lectura', operacion: operation, pagina: params.pagina,
      recibidos: result.receivedRecords ?? result.records.length, proyectados: result.records.length, campos: [...new Set(result.records.flatMap(row => Object.keys(row)))].slice(0, 150),
      muestra: projectProbeRecords(result.records), escriturasISP: 0, importaciones: 0, recalculos: 0 } }
  }
  const id = env.ISPGESTION_CF_ACCESS_CLIENT_ID, secret = env.ISPGESTION_CF_ACCESS_CLIENT_SECRET
  if (!id || !secret) return { status: 503, body: { codigo: 'ACCESS_CREDENTIALS_MISSING' } }
  const accessHeaders = { 'CF-Access-Client-Id': id, 'CF-Access-Client-Secret': secret }
  const families = [
    ['clientes', '/api/clientes?mostrar=1&pagina=1'], ['contratos_todos', '/api/contratos_todos?mostrar=1&pagina=1'],
    ['servicios_contrato', '/api/servicios_contrato?contrato=1'], ['facturas_avanzadas', '/api/facturas_avanzadas/?mostrar=1&pagina=1'],
    ['efectos', '/api/efectos?mostrar=1&pagina=1'], ['situacion_efectos', '/api/situacion_efectos?id=1'],
    ['facturacion', '/api/facturacion?mostrar=1&pagina=1'], ['facturas_cliente', '/api/facturas/p/000014?mostrar=1&pagina=1'],
    ['contratos_cliente', '/api/contratos/p/000014'], ['formas_pago', '/api/formas_pago'],
    ['grupo_facturacion_cliente', '/api/grupo_facturacion/p/000014'], ['tarifas', '/api/tarifas'],
  ]
  // Sin Basic: acredita el paso por nginx, NO datos/identidades ni éxito funcional
  // de cada función ISP. Se cancela el cuerpo sin interpretarlo ni almacenarlo.
  const familyMode = u.searchParams.get('modo') === 'familias'
  const tests = familyMode ? families.map(([name, path]) => ({ name, path, method: 'GET', access: true, expected: [200, 401] })) : [
    { name: 'healthz_sin_token', path: '/healthz', method: 'GET', access: false, expected: [302, 401, 403] },
    { name: 'healthz_con_token', path: '/healthz', method: 'GET', access: true, expected: [200] },
    // Negativas inofensivas: jamás llamar a funciones GET mutadoras de ISP.
    { name: 'fuera_whitelist', path: '/api/io_prueba_no_permitida', method: 'GET', access: true, expected: [403] },
    { name: 'sufijo_no_permitido', path: '/api/clientes/extra_no_permitido', method: 'GET', access: true, expected: [403] },
    { name: 'healthz_post_bloqueado', path: '/healthz', method: 'POST', access: true, expected: [405] },
    { name: 'healthz_put_bloqueado', path: '/healthz', method: 'PUT', access: true, expected: [405] },
    { name: 'healthz_delete_bloqueado', path: '/healthz', method: 'DELETE', access: true, expected: [405] },
  ]
  const results = []
  for (const test of tests) {
    try {
      const response = await fetcher(`${HOST}${test.path}`, { method: test.method, headers: test.access ? accessHeaders : {}, redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(12000) })
      let bridge = false
      if (test.name === 'healthz_con_token' && response.status === 200) {
        const reader = response.body?.getReader(); let text = ''; let bytes = 0
        if (reader) { for (;;) { const chunk = await reader.read(); if (chunk.done) break; bytes += chunk.value.byteLength; if (bytes > 4096) { void reader.cancel(); throw new Error('BOUNDED_HEALTH') } text += new TextDecoder().decode(chunk.value) } }
        try { const data = JSON.parse(text); bridge = data.estado === 'PUENTE_LOCAL_OK' && data.isp_verificado === false } catch {}
      } else { void response.body?.cancel().catch(() => undefined) }
      results.push({ prueba: test.name, http: response.status, ok: test.expected.includes(response.status) && (test.name !== 'healthz_con_token' || bridge) })
    } catch { results.push({ prueba: test.name, http: null, ok: false, codigo: 'TRANSPORT_FAILED' }) }
  }
  return { status: 200, body: { diagnostico: ISP_ADVANCED_DIAGNOSTIC, modo: familyMode ? 'familias' : 'puente', pruebas: results,
    soloPruebasInofensivas: true, familiaPermitidaDocumentada: 12, familiasPositivasComprobadas: familyMode && results.every(r => r.ok),
    sinBasic: true, whitelistVpsCompletaAcreditada: false, escriturasISP: 0, importaciones: 0, recalculos: 0 } }
}
