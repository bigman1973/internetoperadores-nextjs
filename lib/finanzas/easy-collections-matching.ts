import { normalizarReferenciaLiteral, normalizarTerceroExacto } from './reconciliation-proposals'

/** M8 sólo prepara propuestas. El cierre y la capacidad siguen siendo de B4. */
export const M8_TOLERANCIA_CENTIMOS = 2
export type M8Confidence = 'ALTA' | 'MEDIA' | 'BAJA'
export type M8Invoice = Readonly<{
  id: string; numero: string | null; cliente: string | null; fecha: string | null; vencimiento: string | null
  objetivoCentimos: number | null; asignadoCentimos: number; stale: boolean
}>
export type M8Movement = Readonly<{
  id: string; fecha: string; concepto: string; tercero: string | null; referencia?: string | null; infoAdicional?: string | null
  importeCentimos: number; utilizado: boolean; version: number
}>
export type M8KnownDifference = Readonly<{
  motivo: 'COMISION' | 'INTERESES' | 'IVA_COMISION' | 'REDONDEO'; importeCentimos: number; evidenciaId: string
}>
/** Sólo un adaptador de fuentes existentes puede aportar un grupo validado. */
export type M8DocumentedGroup = Readonly<{
  movimientoId: string; tipo: 'REMESA' | 'CONFIRMING_DRAXTON'; evidenciaId: string; validado: boolean
  facturas: readonly Readonly<{ facturaId: string; importeCentimos: number }>[]
  diferencias: readonly M8KnownDifference[]
}>
export type M8Proposal = Readonly<{
  movimientoId: string; fechaBanco: string; concepto: string; importeBancoCentimos: number; version: number
  facturaIds: readonly string[]; totalFacturasCentimos: number | null; diferencias: readonly M8KnownDifference[]
  residualCentimos: number | null; confianza: M8Confidence; metodo: 'REFERENCIA' | 'CLIENTE' | 'REMESA' | 'CONFIRMING_DRAXTON'
  razones: readonly string[]; vencimientoCoincide: boolean
  cierreExacto: boolean; requiereConfirmacionHumana: true; noEscrituras: true; facturasAMarcarCobradas: readonly []
}>

const MAX_CENTS = 2_147_483_647
function cents(value: unknown, zero = false): value is number {
  return Number.isSafeInteger(value) && (value as number) >= -MAX_CENTS - 1 && (value as number) <= MAX_CENTS && (zero || value !== 0)
}
export function m8CivilDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const parsed = new Date(`${value}T00:00:00.000Z`)
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
}
function pending(invoice: M8Invoice): number | null {
  if (invoice.stale || !cents(invoice.objetivoCentimos) || invoice.objetivoCentimos <= 0 || !cents(invoice.asignadoCentimos, true)
    || invoice.asignadoCentimos < 0 || invoice.asignadoCentimos > invoice.objetivoCentimos) return null
  const result = invoice.objetivoCentimos - invoice.asignadoCentimos
  return result > 0 ? result : null
}
/** Sólo M8: mismos caracteres, ignorando espacios; no se borran otros signos. */
export function m8ReferenceKey(value: string): string {
  return normalizarReferenciaLiteral(value).replace(/\s/gu, '').replace(/^DRAX(\d{2})(\d{1,12})$/, 'DRAX$1/$2')
}
/** Superset SQL, nunca decisión: el matcher vuelve a verificar signos y límites. */
export function m8ReferencePrefilter(value: string): string {
  return normalizarReferenciaLiteral(value).replace(/[\s/]/gu, '')
}
/** Puntuación bancaria de razón social; conserva TODAS las letras y números,
 * incluida la forma jurídica. No aliases, abreviaturas ni similitud de nombres. */
export function m8PartyKey(value: string): string {
  return normalizarTerceroExacto(value).replace(/[\s.,&]/gu, '')
}
export function literal(text: string, value: string | null, allowCompactDrax = true): boolean {
  if (!value?.trim()) return false
  const normalized = m8ReferenceKey(value)
  if (/^\d+$/.test(normalized) && normalized.length < 6) return false
  const compactDrax = allowCompactDrax && /^DRAX\d{2}\/\d{1,12}$/.test(normalized)
  const escaped = [...normalized].map(char => char === '/' && compactDrax ? '/?' : char.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s*')
  return new RegExp(`(^|[^\\p{L}\\p{N}])${escaped}(?=$|[^\\p{L}\\p{N}])`, 'u').test(normalizarReferenciaLiteral(text))
}
function completeName(text: string, name: string | null): boolean {
  if (!name?.trim() || name.trim().length < 4) return false
  const escaped = normalizarTerceroExacto(name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`(^|[^\\p{L}\\p{N}])${escaped}(?=$|[^\\p{L}\\p{N}])`, 'u').test(normalizarTerceroExacto(text))
}
function sum(values: readonly number[]): number | null {
  const result = values.reduce((total, value) => total + value, 0)
  return cents(result, true) ? result : null
}
function knownDifference(value: M8KnownDifference): boolean {
  return ['COMISION', 'INTERESES', 'IVA_COMISION', 'REDONDEO'].includes(value.motivo)
    && cents(value.importeCentimos) && typeof value.evidenciaId === 'string' && !!value.evidenciaId.trim()
}

/** No obtiene una comisión de la diferencia. Exige etiqueta e importe con signo literales. */
export function m8ExplicitBankDifferences(movementId: string, text: string): readonly M8KnownDifference[] {
  const patterns = [
    ['IVA_COMISION', /\bIVA\s+(?:DE\s+)?COMISI[ÓO]N\b/giu],
    ['COMISION', /(?<!IVA\s)(?<!IVA DE\s)\bCOMISI[ÓO]N(?:ES)?\b/giu],
    ['INTERESES', /\bINTERESES?\b/giu],
  ] as const
  const result: M8KnownDifference[] = []
  for (const [motivo, pattern] of patterns) {
    const labels = [...text.matchAll(pattern)]
    // Una etiqueta duplicada, incompleta o sin signo no se resuelve por residuo.
    if (labels.length !== 1) continue
    const label = labels[0]
    const tail = text.slice(label.index! + label[0].length)
    const amount = /^\s*[:=]?\s*([+-])\s*(\d+)(?:([.,])(\d{1,2}))?(?![\d.,])/u.exec(tail)
    if (!amount) continue
    const unsigned = Number(amount[2]) * 100 + Number((amount[4] ?? '').padEnd(2, '0'))
    const importeCentimos = amount[1] === '-' ? -unsigned : unsigned
    if (!cents(importeCentimos)) continue
    const quote = `${label[0]}${amount[0]}`.trim()
    result.push({ motivo, importeCentimos, evidenciaId: `BANCO:${movementId}:${motivo}:${quote}` })
  }
  return result
}
export function m8DifferencesProved(lines: readonly Readonly<{ motivoDiferencia: string; importeCentimos: number }>[], proof: readonly M8KnownDifference[]): boolean {
  if (lines.length !== proof.length || proof.some(value => !knownDifference(value))) return false
  const keys = lines.map(line => `${line.motivoDiferencia}:${line.importeCentimos}`)
  const sources = proof.map(value => `${value.motivo}:${value.importeCentimos}`)
  return new Set(keys).size === keys.length && new Set(sources).size === sources.length && keys.every(key => sources.includes(key))
}

export function proposeM8Collections(input: Readonly<{
  facturaId: string; facturas: readonly M8Invoice[]; movimientos: readonly M8Movement[]
  grupos?: readonly M8DocumentedGroup[]; lecturasTruncadas?: boolean
}>): readonly M8Proposal[] {
  const selected = input.facturas.find(invoice => invoice.id === input.facturaId)
  if (!selected || pending(selected) === null || !m8CivilDate(selected.fecha)) return []
  const proposals: M8Proposal[] = []
  const counts = new Map<string, number>()
  for (const invoice of input.facturas) counts.set(invoice.id, (counts.get(invoice.id) ?? 0) + 1)
  const movementCounts = new Map<string, number>()
  for (const movement of input.movimientos) movementCounts.set(movement.id, (movementCounts.get(movement.id) ?? 0) + 1)
  for (const movement of input.movimientos) {
    if (movementCounts.get(movement.id) !== 1) continue
    if (movement.utilizado || !cents(movement.importeCentimos) || movement.importeCentimos <= 0
      || !m8CivilDate(movement.fecha) || movement.fecha < selected.fecha || !Number.isSafeInteger(movement.version) || movement.version < 1) continue
    const text = [movement.concepto, movement.referencia ?? '', movement.infoAdicional ?? ''].join('\n')
    const documented = (input.grupos ?? []).filter(group => group.movimientoId === movement.id)
    const referenced = input.facturas.filter(invoice => literal(text, invoice.numero))
    const exactParty = !!movement.tercero?.trim() && !!selected.cliente?.trim()
      && m8PartyKey(movement.tercero) === m8PartyKey(selected.cliente)
    const named = exactParty || completeName(text, selected.cliente)
    const selectedGroup = documented.filter(group => group.facturas.some(line => line.facturaId === selected.id))
    if (referenced.length && !referenced.some(invoice => invoice.id === selected.id) && !selectedGroup.length) continue
    if (!referenced.some(invoice => invoice.id === selected.id) && !named && !selectedGroup.length) continue
    let invoices = referenced.length ? referenced : [selected]
    let allocations = invoices.map(invoice => pending(invoice))
    let differences = m8ExplicitBankDifferences(movement.id, text)
    let method: M8Proposal['metodo'] = referenced.length ? 'REFERENCIA' : 'CLIENTE'
    let strong = referenced.length > 0 && exactParty
    const reasons: string[] = [referenced.length ? 'NUMERO_FACTURA_LITERAL' : 'NOMBRE_CLIENTE_COMPLETO', 'BANCO_NO_ANTERIOR_A_EMISION', 'CAPACIDAD_PENDIENTE_B4']
    let evidenceValid = true
    if (documented.length) {
      const group = selectedGroup[0]
      evidenceValid = documented.length === 1 && selectedGroup.length === 1 && !!group?.validado && !!group?.evidenciaId.trim()
      if (group) {
        method = group.tipo
        invoices = group.facturas.map(line => input.facturas.find(invoice => invoice.id === line.facturaId)!).filter(Boolean)
        allocations = group.facturas.map(line => line.importeCentimos)
        differences = group.diferencias
        evidenceValid = evidenceValid && invoices.length === group.facturas.length && differences.every(knownDifference)
          && new Set(differences.map(value => value.evidenciaId)).size === differences.length
        strong = evidenceValid
        reasons.push(evidenceValid ? 'GRUPO_CON_EVIDENCIA_EXISTENTE' : 'GRUPO_SIN_EVIDENCIA_COMPLETA')
      }
    } else if (/\b(?:REMESA|ABONO\s+SEPA|CONFIRMING|CESI[ÓO]N\s+DE\s+CR[EÉ]DITOS)\b/iu.test(text)) {
      evidenceValid = false
      reasons.push('REMESA_CONFIRMING_REQUIERE_FUENTE_DOCUMENTAL_EXISTENTE')
    }
    const identityUnique = new Set(invoices.map(invoice => invoice.id)).size === invoices.length && invoices.every(invoice => counts.get(invoice.id) === 1)
      && (!referenced.length || new Set(referenced.map(invoice => m8ReferenceKey(invoice.numero!))).size === referenced.length)
    const capacityValid = invoices.length > 0 && allocations.length === invoices.length && invoices.every((invoice, index) => {
      const available = pending(invoice), amount = allocations[index]
      return available !== null && cents(amount) && amount > 0 && amount <= available && m8CivilDate(invoice.fecha) && invoice.fecha <= movement.fecha
    })
    const clientsValid = method !== 'REFERENCIA' || invoices.every(invoice => invoice.cliente?.trim() && selected.cliente?.trim()
      && m8PartyKey(invoice.cliente) === m8PartyKey(selected.cliente))
    const compactReference = method === 'REFERENCIA' && referenced.some(invoice => !literal(text, invoice.numero, false))
    const compactValid = !compactReference || (referenced.length === 1 && exactParty
      && differences.length === 0 && pending(selected) === movement.importeCentimos)
    if (compactReference) reasons.push(compactValid ? 'DRAX_SIN_BARRA_IMPORTE_Y_CLIENTE_EXACTOS' : 'DRAX_SIN_BARRA_REQUIERE_IMPORTE_Y_CLIENTE_EXACTOS')
    const total = capacityValid ? sum(allocations as number[]) : null
    const difference = sum(differences.map(value => value.importeCentimos))
    const residual = total !== null && difference !== null ? movement.importeCentimos - total - difference : null
    const residualValid = cents(residual, true)
    const valid = identityUnique && capacityValid && clientsValid && compactValid && evidenceValid && residualValid
    let confidence: M8Confidence = valid && residual === 0 && strong && !input.lecturasTruncadas ? 'ALTA' : valid ? 'MEDIA' : 'BAJA'
    if (!identityUnique) reasons.push('REFERENCIA_O_FACTURA_AMBIGUA')
    if (!capacityValid) reasons.push('FECHA_O_CAPACIDAD_NO_VERIFICABLE')
    if (input.lecturasTruncadas) { confidence = 'BAJA'; reasons.push('LECTURA_TRUNCADA_NO_PRUEBA_UNICIDAD') }
    if (residualValid && residual !== 0) {
      confidence = valid && Math.abs(residual) <= M8_TOLERANCIA_CENTIMOS ? 'MEDIA' : 'BAJA'
      reasons.push(Math.abs(residual) <= M8_TOLERANCIA_CENTIMOS ? 'TOLERANCIA_SOLO_INFORMATIVA' : 'RESIDUAL_SIN_JUSTIFICAR')
    }
    if (differences.length) reasons.push('DEDUCCIONES_EXPLICITAS_CON_EVIDENCIA')
    proposals.push({
      movimientoId: movement.id, fechaBanco: movement.fecha, concepto: movement.concepto, importeBancoCentimos: movement.importeCentimos, version: movement.version,
      facturaIds: identityUnique && capacityValid ? invoices.map(invoice => invoice.id) : [selected.id], totalFacturasCentimos: total,
      diferencias: differences, residualCentimos: residualValid ? residual : null, confianza: confidence, metodo: method, razones: reasons,
      vencimientoCoincide: m8CivilDate(selected.vencimiento) && selected.vencimiento === movement.fecha,
      cierreExacto: valid && residual === 0, requiereConfirmacionHumana: true, noEscrituras: true, facturasAMarcarCobradas: [],
    })
  }
  // Dos cobros exactos que reclaman una FI no se asignan por orden ni por fecha.
  const claims = new Map<string, number>()
  for (const proposal of proposals.filter(value => value.confianza === 'ALTA')) for (const id of proposal.facturaIds) claims.set(id, (claims.get(id) ?? 0) + 1)
  return proposals.map(proposal => proposal.confianza === 'ALTA' && proposal.facturaIds.some(id => (claims.get(id) ?? 0) > 1)
    ? { ...proposal, confianza: 'MEDIA' as const, razones: [...proposal.razones, 'VARIOS_MOVIMIENTOS_RECLAMAN_LA_FACTURA'] } : proposal)
    .sort((left, right) => ({ ALTA: 0, MEDIA: 1, BAJA: 2 }[left.confianza] - { ALTA: 0, MEDIA: 1, BAJA: 2 }[right.confianza]) || left.fechaBanco.localeCompare(right.fechaBanco) || left.movimientoId.localeCompare(right.movimientoId))
}
