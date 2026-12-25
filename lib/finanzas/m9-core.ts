/** M9: proyección y borrador puramente en memoria. Sin DB, red ni confirmaciones. */
import { createHash } from 'node:crypto'
import {
  a3CalendarDateKey, formatA3Amount, parseExactDecimalToCents, prepareA3ParallelDraft,
  type A3AccountConfig, type FacturaRecibidaA3Source,
} from './a3-parallel-core'
import type {
  M9Bank, M9Company, M9Contract, M9Document, M9Existing, M9ExportPreview,
  M9Missing, M9Proposal, M9View,
} from './m9-types'

function normalized(value: string | null): string {
  return (value ?? '').normalize('NFKC').normalize('NFD').replace(/\p{M}/gu, '')
    .toUpperCase().replace(/\s+/gu, ' ').trim()
}
function nifKey(value: string | null): string {
  return (value ?? '').normalize('NFKC').toUpperCase().replace(/[^\p{L}\p{N}]/gu, '')
}
function numberKey(value: string | null): string {
  return (value ?? '').normalize('NFKC').toUpperCase().replace(/\s+/gu, ' ').trim()
}
function escaped(value: string): string { return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') }
/** Whole tokens only. Adjacent series/year punctuation is not an invoice boundary. */
function containsToken(text: string, token: string): boolean {
  if (!token) return false
  return new RegExp(`(?<![\\p{L}\\p{N}_/.-])${escaped(token)}(?![\\p{L}\\p{N}_/-]|\\.[\\p{L}\\p{N}])`, 'u').test(text)
}

/** Known aliases, never a partial-word match or a guessed supplier. */
export function supplierRule(name: string | null): string | null {
  const text = normalized(name).replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
  const aliases: Array<[string, string[]]> = [
    ['Google', ['GOOGLE']], ['Acens', ['ACENS']],
    ['Datos 101', ['DATOS 101', 'DATOS101']], ['Templus', ['TEMPLUS']],
    ['West Telco', ['WEST TELCO', 'WESTTELCO']],
  ]
  const matches = aliases.filter(([, names]) => names.some(alias =>
    new RegExp(`(?:^| )${escaped(alias)}(?: |$)`, 'u').test(text)))
  return matches.length === 1 ? matches[0][0] : null
}

/** NIF punctuation is irrelevant; invoice separators, series and year are not. */
export function invoiceIdentity(nif: string | null, numero: string | null): string | null {
  const tax = nifKey(nif), number = numberKey(numero)
  return tax && /[\p{L}\p{N}]/u.test(number) ? JSON.stringify([tax, number]) : null
}
function cents(value: number | null): bigint | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  const result = parseExactDecimalToCents(String(value))
  return result !== null && result <= BigInt(Number.MAX_SAFE_INTEGER) && result >= -BigInt(Number.MAX_SAFE_INTEGER) ? result : null
}
function decimal(value: bigint): string {
  const absolute = value < BigInt(0) ? -value : value
  return `${value < BigInt(0) ? '-' : ''}${absolute / BigInt(100)}.${String(absolute % BigInt(100)).padStart(2, '0')}`
}
function date(value: string | null): string | null { return value ? a3CalendarDateKey(value) : null }
function validMonth(value: string): boolean { return /^\d{4}-(?:0[1-9]|1[0-2])$/.test(value) }
function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`
  if (value !== null && typeof value === 'object') return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stable((value as Record<string, unknown>)[key])}`).join(',')}}`
  return JSON.stringify(value) ?? 'null'
}
function compare(a: string, b: string): number { return a < b ? -1 : a > b ? 1 : 0 }
function documentOrder(a: M9Document, b: M9Document): number {
  return compare(a.id, b.id) || compare(a.ruta, b.ruta) || compare(a.itemId, b.itemId)
    || compare(a.driveId, b.driveId) || compare(stable(a), stable(b))
}
function incident(document: M9Document, message: string): void {
  if (!document.resultado.incidencias.includes(message)) document.resultado.incidencias.push(message)
}
function conflict(rows: Array<{ total: number | null; fecha: string | null }>): boolean {
  const totals = new Set(rows.map(row => cents(row.total)).filter(value => value !== null).map(String))
  const dates = new Set(rows.map(row => date(row.fecha)).filter(value => value !== null))
  return totals.size > 1 || dates.size > 1
}

/** Connected components cover hash/identity chains and repeated source items. */
function deduplicate(input: M9Document[], existing: M9Existing[]): {
  documentos: M9Document[]; existentes: Map<M9Document, string>; avisos: string[]
} {
  const documentos = input.map(document => ({ ...document, resultado: {
    ...document.resultado, lineas: document.resultado.lineas.map(line => ({ ...line })),
    incidencias: [...document.resultado.incidencias],
  } })).sort(documentOrder)
  const parents = documentos.map((_, index) => index)
  const root = (index: number): number => {
    while (parents[index] !== index) { parents[index] = parents[parents[index]]; index = parents[index] }
    return index
  }
  const keys = new Map<string, number>()
  documentos.forEach((document, index) => {
    const identity = invoiceIdentity(document.resultado.nif, document.resultado.numero)
    const hash = document.hash?.trim().toLowerCase()
    const item = document.itemId ? `${document.driveId}:${document.itemId}` : null
    for (const key of [hash ? `hash:${hash}` : null, identity ? `identity:${identity}` : null, item ? `item:${item}` : null]) {
      if (!key) continue
      const previous = keys.get(key)
      if (previous === undefined) keys.set(key, index)
      else parents[root(index)] = root(previous)
    }
  })
  const groups = new Map<number, M9Document[]>()
  documentos.forEach((document, index) => {
    const key = root(index); const rows = groups.get(key) ?? []; rows.push(document); groups.set(key, rows)
  })
  const existentes = new Map<M9Document, string>(), avisos: string[] = []
  const orderedExisting = [...existing].sort((a, b) => compare(a.id, b.id) || compare(stable(a), stable(b)))
  for (const rows of groups.values()) {
    const canonical = rows[0]
    const matches = orderedExisting.filter(item => rows.some(document =>
      (item.itemId !== null && item.itemId !== '' && item.itemId === document.itemId)
      || (invoiceIdentity(item.nif, item.numero) !== null
        && invoiceIdentity(item.nif, item.numero) === invoiceIdentity(document.resultado.nif, document.resultado.numero))))
    const hasConflict = conflict([...rows.map(document => document.resultado), ...matches])
    if (hasConflict) avisos.push(`Conflicto de identidad/contenido en ${canonical.nombre}: importe o fecha diferentes; revisión manual.`)
    for (const document of rows) {
      if (hasConflict) {
        incident(document, 'Conflicto de identidad/contenido: importes o fechas distintos; no contabilizar sin revisión.')
        if (document.estado !== 'DUPLICADA') document.estado = 'REVISAR'
      }
      const own = matches.filter(item => item.itemId !== null && item.itemId !== '' && item.itemId === document.itemId)
      const matched = own[0] ?? matches[0]
      if (matched) existentes.set(document, matched.id)
      // The original same item can be already accounted for without being an illicit copy.
      if (document !== canonical || (matched && own.length === 0)) {
        document.estado = 'DUPLICADA'; document.duplicadoDe = matched?.id ?? canonical.id
      }
      if (document.duplicadoDe) document.estado = 'DUPLICADA'
      if (document.estado === 'DUPLICADA') avisos.push(`Duplicado excluido: ${document.nombre} (${document.id}), copia de ${document.duplicadoDe ?? 'documento previamente identificado'}.`)
      else if (matched) avisos.push(`Factura ya existente: ${document.nombre} (${matched.id}); no se exportará otra vez.`)
    }
  }
  return { documentos, existentes, avisos }
}

function proposeContracts(document: M9Document, contracts: M9Contract[], supplier: string | null): M9Proposal['contratos'] {
  if (!supplier || document.estado !== 'LEIDA' || document.resultado.incidencias.length) return []
  const candidates = contracts.filter(contract => contract.activo && supplierRule(contract.proveedor) === supplier)
    .sort((a, b) => compare(a.id, b.id) || compare(a.codigo, b.codigo))
  const descriptions = document.resultado.lineas.map(line => normalized(line.descripcion))
  const explicit = candidates.map(contract => {
    const byCode = descriptions.some(text => containsToken(text, normalized(contract.codigo)))
    const byClient = !!normalized(contract.cliente) && descriptions.some(text => text === normalized(contract.cliente))
    return { contract, byCode, byClient }
  }).filter(match => match.byCode || match.byClient)
  if (explicit.length) return explicit.map(({ contract, byCode }) => ({
    id: contract.id, codigo: contract.codigo, cliente: contract.cliente,
    motivo: byCode ? 'Código de contrato explícito en una línea documental (token completo); propuesta pendiente de revisión.'
      : 'Cliente normalizado exactamente igual a una descripción documental; propuesta pendiente de revisión.',
  }))
  return candidates.map(contract => ({ id: contract.id, codigo: contract.codigo, cliente: contract.cliente,
    motivo: candidates.length === 1 ? 'Proveedor reconocido exactamente; única propuesta activa, sin confirmación automática.'
      : 'Varios contratos activos del mismo proveedor: no se puede elegir cliente sin evidencia documental explícita.',
  }))
}
function hasNif(text: string, nif: string | null): boolean {
  const key = nifKey(nif)
  if (!key) return false
  // Only punctuation/space may separate the characters of a labelled counterparty NIF.
  const pattern = [...key].map(escaped).join('[\\s./-]*')
  return new RegExp(`(?<![\\p{L}\\p{N}])${pattern}(?![\\p{L}\\p{N}])`, 'u').test(text)
}
function proposePayments(document: M9Document, bank: M9Bank[], supplier: string | null, existingId: string | null): M9Proposal['pagos'] {
  if (document.estado !== 'LEIDA' || document.resultado.incidencias.length) return []
  const result = document.resultado, total = cents(result.total)
  const issued = date(result.fecha)
  const dates = [issued, date(result.vencimiento)].filter((value): value is string => value !== null)
  if (total === null || total === BigInt(0) || !issued) return []
  return bank.filter(movement => {
    if (movement.empresa !== document.empresa || movement.conciliado
      || (movement.facturaId && movement.facturaId !== document.id && movement.facturaId !== existingId)) return false
    if (cents(movement.importe) !== -total) return false
    const movementDate = date(movement.fecha)
    if (!movementDate || movementDate < issued || !dates.some(reference => Math.abs(Date.parse(movementDate) - Date.parse(reference)) <= 45 * 86_400_000)) return false
    const reference = numberKey(`${movement.referencia ?? ''} ${movement.concepto}`)
    const text = normalized(`${movement.tercero ?? ''} ${movement.referencia ?? ''} ${movement.concepto}`)
    return (!!invoiceIdentity(result.nif, result.numero) && containsToken(reference, numberKey(result.numero)))
      || hasNif(text, result.nif) || (!!supplier && supplierRule(text) === supplier)
  }).sort((a, b) => compare(a.fecha, b.fecha) || compare(a.id, b.id)).map(movement => ({
    id: movement.id, fecha: movement.fecha, importe: movement.importe,
    motivo: 'Propuesta, no conciliación: empresa y céntimos firmados exactos, pago no anterior a la emisión y a ±45 días de emisión o vencimiento, con referencia de factura o proveedor fuerte.',
  }))
}
function supplierKey(name: string | null): string | null { return supplierRule(name) ?? (normalized(name) || null) }
function previousMonths(month: string): Set<string> {
  const result = new Set<string>(), reference = new Date(`${month}-01T00:00:00.000Z`)
  for (let i = 1; i <= 3; i++) {
    const previous = new Date(reference); previous.setUTCMonth(previous.getUTCMonth() - i)
    result.add(previous.toISOString().slice(0, 7))
  }
  return result
}

function readableInvoice(document: M9Document): boolean {
  const extracted = document.resultado
  const base = cents(extracted.base), iva = cents(extracted.iva), total = cents(extracted.total)
  return document.estado === 'LEIDA' && !extracted.incidencias.length
    && !!invoiceIdentity(extracted.nif, extracted.numero) && !!extracted.proveedor?.trim()
    && !!date(extracted.fecha) && base !== null && iva !== null && total !== null
    && base + iva === total && extracted.lineas.length > 0
    && extracted.lineas.every(line => !!line.descripcion.trim() && cents(line.importe) !== null)
}

export function createM9View(input: {
  empresa: M9Company; mes: string; documentos: M9Document[]; existentes: M9Existing[];
  contratos: M9Contract[]; banco: M9Bank[]; incompleto: boolean; avisos: string[]; totalDocumentos: number;
}): M9View {
  const valid = validMonth(input.mes)
  const existing = input.existentes.filter(item => item.empresa === input.empresa)
  const dedup = deduplicate(input.documentos.filter(document => document.empresa === input.empresa), existing)
  const avisos = [...input.avisos, ...dedup.avisos]
  if (!valid) avisos.push('Mes inválido: seleccione un periodo YYYY-MM; no se preparará ninguna descarga.')
  const documentos = dedup.documentos.filter(document => {
    const day = date(document.resultado.fecha)
    return valid && (!day || day.slice(0, 7) === input.mes)
  }).map(document => {
    const day = date(document.resultado.fecha)
    if (!day) {
      if (document.estado !== 'DUPLICADA') document.estado = 'REVISAR'
      incident(document, 'Fecha documental ausente o inválida: incluida únicamente para revisión, sin asignarle fecha del mes.')
      avisos.push(`Fecha documental pendiente: ${document.nombre}; incluida para revisión.`)
    }
    const proveedorRegla = supplierRule(document.resultado.proveedor)
    const facturaExistenteId = dedup.existentes.get(document) ?? null
    const contratos = proposeContracts(document, input.contratos, proveedorRegla)
    const pagos = proposePayments(document, input.banco, proveedorRegla, facturaExistenteId)
    return { documento: document, proveedorRegla, contratos, pagos, facturaExistenteId,
      estadoVinculo: contratos.length > 1 || pagos.length > 1 ? 'AMBIGUO'
        : contratos.length || pagos.length ? 'PROPUESTA' : 'SIN_COINCIDENCIA',
    } as M9Proposal
  })
  const paymentOwners = new Map<string, number>()
  for (const proposal of documentos) for (const payment of proposal.pagos) paymentOwners.set(payment.id, (paymentOwners.get(payment.id) ?? 0) + 1)
  for (const proposal of documentos) if (proposal.pagos.some(payment => (paymentOwners.get(payment.id) ?? 0) > 1)) {
    proposal.estadoVinculo = 'AMBIGUO'
    avisos.push(`Pago compartido por varias propuestas: ${proposal.documento.nombre}; requiere revisión sin conciliación automática.`)
  }
  const incompleto = input.incompleto || !valid
  if (incompleto) avisos.push('Lectura incompleta: no se declaran faltantes definitivos y la descarga contable queda bloqueada.')
  const faltantes: M9Missing[] = []
  if (valid && !incompleto) {
    const previous = previousMonths(input.mes)
    const histories = new Map<string, Set<string>>()
    const expected = new Map<string, { reasons: string[]; contracts: Set<string> }>()
    for (const item of existing) {
      const provider = supplierKey(item.proveedor), month = date(item.fecha)?.slice(0, 7)
      if (!provider || !item.valida || !month || !previous.has(month)) continue
      const months = histories.get(provider) ?? new Set<string>(); months.add(month); histories.set(provider, months)
    }
    for (const [provider, months] of histories) if (months.size >= 2) expected.set(provider, {
      reasons: ['Historial de facturas válidas en al menos dos meses distintos de los tres anteriores.'], contracts: new Set(),
    })
    for (const contract of input.contratos) {
      const provider = supplierKey(contract.proveedor)
      if (!provider || !contract.activo || !['MENSUAL', 'MONTHLY'].includes(normalized(contract.periodicidad))) continue
      const expectation = expected.get(provider) ?? { reasons: [], contracts: new Set<string>() }
      if (!expectation.reasons.includes('Contrato activo de periodicidad mensual explícita.')) expectation.reasons.push('Contrato activo de periodicidad mensual explícita.')
      expectation.contracts.add(contract.id); expected.set(provider, expectation)
    }
    const covered = new Set(existing.filter(item => item.valida && date(item.fecha)?.slice(0, 7) === input.mes).map(item => supplierKey(item.proveedor)))
    for (const proposal of documentos) {
      const document = proposal.documento
      if (readableInvoice(document) && date(document.resultado.fecha)?.slice(0, 7) === input.mes)
        covered.add(supplierKey(document.resultado.proveedor))
    }
    for (const [provider, expectation] of [...expected.entries()].sort(([a], [b]) => compare(a, b))) if (!covered.has(provider)) faltantes.push({
      proveedor: provider, mes: input.mes, motivo: `${expectation.reasons.join(' ')} Sin factura legible y válida del mes; revisar, no generar una factura.`,
      contratos: [...expectation.contracts].sort(compare),
    })
  }
  return { empresa: input.empresa, mes: input.mes, documentos, faltantes, incompleto,
    avisos: [...new Set(avisos)].sort(compare), totalDocumentos: input.totalDocumentos,
    buzon: { preparado: true, encendido: false,
      permiso: 'Para leer el buzón hace falta el permiso Mail.Read (Mail.Read.Shared para buzones compartidos), solo lectura.',
    },
  }
}

/** Determine a supported rate using exact integer cents and fiscal cent rounding, never a 21% default. */
function supportedRate(base: bigint, iva: bigint): string | null {
  if (iva === BigInt(0)) return null
  if (base === BigInt(0) || (base < BigInt(0)) !== (iva < BigInt(0))) return null
  const absoluteBase = base < BigInt(0) ? -base : base
  const absoluteIva = iva < BigInt(0) ? -iva : iva
  const matches = [4, 10, 21].filter(rate => (absoluteBase * BigInt(rate) + BigInt(50)) / BigInt(100) === absoluteIva)
  return matches.length === 1 ? String(matches[0]) : null
}

/** A3 draft only: accounting eligibility is independent of contract/payment proposals. */
export function prepareM9Export(view: M9View, cuentas: {
  proveedores: string; compras: string; iva: string;
}): M9ExportPreview {
  const hash = createHash('sha256').update(stable({ empresa: view.empresa, mes: view.mes,
    documentos: [...view.documentos].sort((a, b) => documentOrder(a.documento, b.documento))
      .map(proposal => ({ documento: proposal.documento, facturaExistenteId: proposal.facturaExistenteId })),
    cuentas, incompleto: view.incompleto,
  })).digest('hex')
  const incidencias: string[] = []; let blocked = false
  const block = (message: string): void => { blocked = true; incidencias.push(message) }
  if (view.incompleto) block('Lectura incompleta: descarga bloqueada; termine la lectura antes de preparar el borrador.')
  if (!validMonth(view.mes)) block('Periodo inválido: se requiere YYYY-MM.')
  const accountChecks = (['proveedores', 'compras', 'iva'] as const).map(field => {
    const valid = typeof cuentas?.[field] === 'string' && /^\d+$/.test(cuentas[field])
    if (!valid) block(`Cuenta de ${field} inválida o ausente: introduzca únicamente dígitos de forma explícita; no hay valores por defecto.`)
    return valid
  })
  const accountsValid = accountChecks.every(Boolean)
  const accountConfig: A3AccountConfig = {
    id: 'm9-cuentas-explicitas', label: 'Cuentas M9 elegidas explícitamente', explicitlySelected: accountsValid,
    selection: 'manual', accounts: {
      proveedores: cuentas?.proveedores, comprasServicios: cuentas?.compras,
      ivaSoportado4: cuentas?.iva, ivaSoportado10: cuentas?.iva, ivaSoportado21: cuentas?.iva,
    }, bankAccountByCuentaId: {},
  }
  const rechecked = deduplicate(view.documentos.map(proposal => proposal.documento).filter(document => document.empresa === view.empresa), [])
  const sources: FacturaRecibidaA3Source[] = []
  for (const document of rechecked.documentos) {
    const original = view.documentos.find(proposal => proposal.documento.id === document.id
      && proposal.documento.ruta === document.ruta && proposal.documento.itemId === document.itemId
      && proposal.documento.driveId === document.driveId)
    const label = `${document.nombre} (${document.id})`
    if (document.estado === 'DUPLICADA' || document.duplicadoDe) {
      incidencias.push(`Excluido ${label}: duplicado${document.duplicadoDe ? ` de ${document.duplicadoDe}` : ''}; nunca se exporta.`)
      if (document.resultado.incidencias.some(message => /^Conflicto/i.test(message)))
        block(`Revisión de ${label}: ${document.resultado.incidencias.join(' ')}`)
      continue
    }
    if (original?.facturaExistenteId) {
      incidencias.push(`Excluido ${label}: factura ya existente ${original.facturaExistenteId}; no se contabiliza dos veces.`)
      if (document.resultado.incidencias.length) block(`Revisión de ${label}: ${document.resultado.incidencias.join(' ')}`)
      continue
    }
    if (document.estado !== 'LEIDA' || document.resultado.incidencias.length) {
      block(`Excluido ${label}: requiere revisión${document.resultado.incidencias.length ? `; ${document.resultado.incidencias.join(' ')}` : ', no está LEIDA'}.`); continue
    }
    const extracted = document.resultado, day = date(extracted.fecha)
    const base = cents(extracted.base), iva = cents(extracted.iva), total = cents(extracted.total)
    if (!invoiceIdentity(extracted.nif, extracted.numero) || !extracted.proveedor?.trim()
      || !day || day.slice(0, 7) !== view.mes || normalized(extracted.moneda) !== 'EUR'
      || base === null || iva === null || total === null) {
      block(`Excluido ${label}: faltan NIF, número, proveedor, fecha documental del mes, moneda EUR o importes base/IVA/total exactos; los nulos no se convierten en cero.`); continue
    }
    if (base === BigInt(0) || total === BigInt(0) || base + iva !== total) {
      block(`Excluido ${label}: base + IVA no coincide exactamente con total o hay importe principal cero; posibles retenciones, no se ajusta ni se inventa el IRPF.`); continue
    }
    const rate = supportedRate(base, iva)
    if (iva !== BigInt(0) && rate === null) {
      block(`Excluido ${label}: IVA sin tasa única verificable 4/10/21 en céntimos; no se presupone un tipo.`); continue
    }
    const amounts = extracted.lineas.map(line => cents(line.importe))
    if (!extracted.lineas.length || extracted.lineas.some(line => !line.descripcion.trim())
      || amounts.some(amount => amount === null)
      || amounts.reduce<bigint>((sum, amount) => sum + (amount ?? BigInt(0)), BigInt(0)) !== base) {
      block(`Excluido ${label}: líneas ausentes, ilegibles o sin importes verificables cuya suma sea la base extraída; no se generan líneas ficticias.`); continue
    }
    if (!accountsValid) continue
    sources.push({ id: document.id, fecha: day, numFactura: extracted.numero, proveedor: extracted.proveedor,
      calidad: 'VALIDA', copiaDeId: null, conflictoIdentidad: false, duplicadoExterno: false,
      base: decimal(base), importeIva: decimal(iva), total: decimal(total), tipoIva: rate,
      // Zero retention is established only after the extracted base + IVA = total check.
      importeIrpf: '0.00',
    })
  }
  for (const proposal of view.documentos) if (proposal.documento.empresa !== view.empresa)
    block(`Excluido ${proposal.documento.nombre}: documento de otra empresa.`)
  const draft = prepareA3ParallelDraft({ accountConfig, facturasRecibidas: sources })
  for (const incidence of draft.incidences) {
    incidencias.push(`${incidence.sourceId}: ${incidence.message}`)
    if (incidence.severity === 'BLOQUEANTE') blocked = true
  }
  if (draft.totals.entries === 0) block('No hay ningún asiento elegible; revise los documentos y las incidencias visibles.')
  return { hash, csv: view.incompleto ? '' : `\uFEFF${draft.csv}`,
    listo: !blocked && draft.totals.entries > 0,
    incidencias: [...new Set(incidencias)],
    lineas: draft.lines.map(line => ({ asiento: line.asiento, apunte: line.apunte, fecha: line.fecha,
      cuenta: line.cuenta, concepto: line.concepto, debe: formatA3Amount(line.debeCentimos),
      haber: formatA3Amount(line.haberCentimos), documento: line.documento, diario: line.diario,
    })),
  }
}
