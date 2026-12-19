import { isProxy } from 'node:util/types'

const evidenceKeys = ['http', 'contentType', 'jsonKind', 'characters', 'topLevelKeys',
  'authenticationError', 'jsonRecords', 'safeTextTokens', 'safeHtmlTags', 'errorFlags']
const flagKeys = ['emptyResult', 'sqlError', 'unknownColumn', 'querySyntax', 'projectionMention']
const prefix = ['no', 'se', 'han', 'encontrado', 'datos', 'para', 'el']

function ownDataObject(value: unknown, required: readonly string[], optional: readonly string[] = []): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || isProxy(value) || Array.isArray(value)) return false
  const prototype: unknown = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null) return false
  return required.every(key => Object.hasOwn(value, key)) && Reflect.ownKeys(value).every(key => {
    if (typeof key !== 'string' || (!required.includes(key) && !optional.includes(key))) return false
    const descriptor = Object.getOwnPropertyDescriptor(value, key)
    return descriptor !== undefined && Object.hasOwn(descriptor, 'value')
  })
}

function exactStrings(value: unknown, expected: readonly string[]): boolean {
  if (value === null || typeof value !== 'object' || isProxy(value) || !Array.isArray(value)
    || Object.getPrototypeOf(value) !== Array.prototype) return false
  if (Object.getOwnPropertyDescriptor(value, 'length')?.value !== expected.length
    || Reflect.ownKeys(value).length !== expected.length + 1) return false
  return expected.every((text, index) => {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(index))
    return descriptor !== undefined && Object.hasOwn(descriptor, 'value') && descriptor.value === text
  })
}

/** Historical sanitized signatures (02/12), corroborated by captures on 18/12.
 * Hidden tokens stay opaque: no reconstruction of upstream HTML or wider regex.
 * A match only closes pagination; it certifies neither all series nor stability,
 * completeness of the book, or authorization to run in Production.
 */
export function isIspObservedBookTerminal(
  operation: 'clientes' | 'contratos_todos' | 'facturas_avanzadas',
  page: number,
  evidence: unknown,
): boolean {
  if (!Number.isInteger(page) || page <= 0 || page > 200) return false
  let characters: number, hidden: number
  switch (operation) {
    case 'clientes': characters = 58; hidden = 2; break
    case 'contratos_todos': characters = 65; hidden = 3; break
    case 'facturas_avanzadas': characters = 68; hidden = 3; break
    default: return false
  }
  if (!ownDataObject(evidence, evidenceKeys.filter(key => key !== 'errorFlags'), ['errorFlags'])
    || evidence.http !== 200 || evidence.contentType !== 'HTML' || evidence.jsonKind !== 'INVALID'
    || evidence.characters !== characters || evidence.authenticationError !== false || evidence.jsonRecords !== null
    || !exactStrings(evidence.topLevelKeys, []) || !exactStrings(evidence.safeHtmlTags, ['b', 'b'])
    || !exactStrings(evidence.safeTextTokens, [...prefix, ...Array.from({ length: hidden }, () => '<hidden>')])) return false
  if (Object.hasOwn(evidence, 'errorFlags')) {
    const flags = evidence.errorFlags
    if (!ownDataObject(flags, flagKeys) || flags.emptyResult !== true || flags.sqlError !== false
      || flags.unknownColumn !== false || flags.querySyntax !== false || flags.projectionMention !== false) return false
  }
  return true
}
