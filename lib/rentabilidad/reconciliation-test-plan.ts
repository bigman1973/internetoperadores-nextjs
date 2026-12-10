/**
 * PR25 staging-only test-plan core. Pure simulation: no server/store/runtime imports,
 * no persistence, and no production decision-making. Deliberately does not compile to
 * ReconciliationTarget: that schema cannot represent client/shared destinations.
 */
import { sourceHash } from './types'

export type DestinationKind = 'CLIENT' | 'SHARED'
export type ReconciliationRecipient = { clientKey: string; contractCodes?: string[] }
export type ReconciliationLine = {
  lineKey: string
  /** Optional unique raw-line identity, NOT an invoice identity shared by several lines. */
  sourceKey?: string
  /** Literal base-10 integer string, optionally negative; absent/null means unknown. */
  amountCents?: string | null
  destination: DestinationKind
  clientKey?: string
  recipients?: ReconciliationRecipient[]
}
export type ClientGroup = { groupKey: string; members: string[] }
export type NormalizedRecipient = {
  /** Lexically smallest participating member, never the first-seen member. */
  clientKey: string
  clientKeys: string[]
  groupKey?: string
  contractCodes: string[]
  /** Original client-to-contract associations, including aliases folded into one group. */
  provenance: { clientKey: string; contractCodes: string[] }[]
}
export type LineAllocation = {
  lineKey: string
  sourceKey?: string
  destination: DestinationKind
  status: 'ALLOCATED' | 'PENDING_STRUCTURE' | 'UNKNOWN_AMOUNT'
  amountCents?: string
  recipients: NormalizedRecipient[]
  allocations: (NormalizedRecipient & { amountCents: string })[]
}
export type ReconciliationTestPlan = {
  lines: LineAllocation[]
  /** Allocated cents only, keyed by `group:<groupKey>` or `client:<clientKey>`. */
  clientGroupTotals: Record<string, string>
  /** Known cents from PENDING_STRUCTURE lines only (including credits). */
  structureKnownCents: string
  /** Unknown amounts stay explicit and are never replaced with zero. */
  unknownLineKeys: string[]
  /** Per-line and global KNOWN amount conservation; does not imply all amounts are known. */
  fullSumConservation: boolean
  fingerprint: string
}
export type DenominationCandidate = { provider: string; denomination: string; [key: string]: unknown }

const MAX_TEXT_LENGTH = 400
const ZERO = BigInt(0)
const ONE = BigInt(1)
const compareText = (a: string, b: string): number => a < b ? -1 : a > b ? 1 : 0
const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value)
const text = (value: unknown, name: string): string => {
  if (typeof value !== 'string' || value.length > MAX_TEXT_LENGTH || value.trim() === '') throw new Error(`INVALID_${name.toUpperCase()}`)
  return value.trim()
}
const stableText = (value: unknown): string | null => {
  if (typeof value !== 'string' || value.length > MAX_TEXT_LENGTH) return null
  const normalized = value.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim()
  return normalized !== '' && normalized.length <= MAX_TEXT_LENGTH ? normalized : null
}
const cents = (value: unknown): bigint => {
  // Do not coerce numbers, trim money, accept exponents, or round through Number.
  if (typeof value !== 'string' || value.length > MAX_TEXT_LENGTH || value !== value.trim() || !/^-?[0-9]+$/.test(value)) throw new Error('INVALID_CENTS')
  return BigInt(value)
}
const out = (value: bigint): string => value.toString()
const identityOf = (recipient: { groupKey?: string; clientKey: string }): string => recipient.groupKey === undefined ? `client:${recipient.clientKey}` : `group:${recipient.groupKey}`

function normalizeGroups(groups: ClientGroup[] = []) {
  if (!Array.isArray(groups)) throw new Error('INVALID_GROUPS')
  const byMember = new Map<string, string>()
  const groupKeys = new Set<string>()
  for (const group of groups) {
    if (!isRecord(group)) throw new Error('INVALID_GROUP')
    const groupKey = text(group.groupKey, 'group_key')
    if (!Array.isArray(group.members) || group.members.length === 0) throw new Error('INVALID_GROUP_MEMBERS')
    if (groupKeys.has(groupKey)) throw new Error('DUPLICATE_GROUP_KEY')
    groupKeys.add(groupKey)
    const members = group.members.map(v => text(v, 'client_key')).sort(compareText)
    if (new Set(members).size !== members.length) throw new Error('DUPLICATE_GROUP_MEMBER')
    for (const member of members) {
      if (byMember.has(member)) throw new Error('CLIENT_IN_MULTIPLE_GROUPS')
      byMember.set(member, groupKey)
    }
  }
  return { byMember }
}

function normalizeRecipients(line: ReconciliationLine, groups: ReturnType<typeof normalizeGroups>): NormalizedRecipient[] {
  if (line.recipients !== undefined && !Array.isArray(line.recipients)) throw new Error('INVALID_RECIPIENTS')
  const declaredClient = line.clientKey === undefined ? undefined : text(line.clientKey, 'client_key')
  const raw = line.recipients ?? []
  const seenClients = new Set<string>()
  const byIdentity = new Map<string, NormalizedRecipient>()
  // A CLIENT declaration must agree with recipients, retaining their contract provenance.
  const effective = line.destination === 'CLIENT' && raw.length === 0 && declaredClient !== undefined
    ? [{ clientKey: declaredClient }]
    : raw
  for (const recipient of effective) {
    if (!isRecord(recipient)) throw new Error('INVALID_RECIPIENT')
    const clientKey = text(recipient.clientKey, 'client_key')
    if (seenClients.has(clientKey)) throw new Error('DUPLICATE_CLIENT_RECIPIENT')
    seenClients.add(clientKey)
    const groupKey = groups.byMember.get(clientKey)
    const identity = identityOf({ clientKey, groupKey })
    if (recipient.contractCodes !== undefined && !Array.isArray(recipient.contractCodes)) throw new Error('INVALID_CONTRACT_CODES')
    const contractCodes = recipient.contractCodes === undefined ? [] : recipient.contractCodes.map(v => text(v, 'contract_code')).sort(compareText)
    if (new Set(contractCodes).size !== contractCodes.length) throw new Error('DUPLICATE_CONTRACT_CODE')
    const provenance = { clientKey, contractCodes: [...contractCodes] }
    const existing = byIdentity.get(identity)
    if (existing) {
      existing.clientKeys.push(clientKey)
      existing.clientKeys.sort(compareText)
      existing.clientKey = existing.clientKeys[0]
      existing.contractCodes = [...new Set([...existing.contractCodes, ...contractCodes])].sort(compareText)
      existing.provenance.push(provenance)
      existing.provenance.sort((a, b) => compareText(a.clientKey, b.clientKey))
    } else {
      byIdentity.set(identity, { clientKey, clientKeys: [clientKey], ...(groupKey === undefined ? {} : { groupKey }), contractCodes, provenance: [provenance] })
    }
  }
  if (line.destination === 'CLIENT') {
    if (seenClients.size > 1) throw new Error('MULTIPLE_CLIENT_RECIPIENTS')
    if (declaredClient !== undefined && seenClients.size === 1 && !seenClients.has(declaredClient)) throw new Error('CONTRADICTORY_CLIENT_RECIPIENT')
  }
  return [...byIdentity.values()].sort((a, b) => compareText(identityOf(a), identityOf(b)))
}

/** Equal split per distinct client/group identity, never weighted by contracts or aliases. */
export function simulateReconciliation(input: { lines: ReconciliationLine[]; groups?: ClientGroup[] }): ReconciliationTestPlan {
  if (!isRecord(input) || !Array.isArray(input.lines)) throw new Error('INVALID_LINES')
  const groups = normalizeGroups(input.groups)
  const lineKeys = new Set<string>()
  const sourceKeys = new Set<string>()
  const totals = new Map<string, bigint>()
  const lines: LineAllocation[] = []
  const unknownLineKeys: string[] = []
  const ordered = input.lines.map(line => {
    if (!isRecord(line)) throw new Error('INVALID_LINE')
    return { line, key: text(line.lineKey, 'line_key') }
  }).sort((a, b) => compareText(a.key, b.key))
  let structureKnown = ZERO
  let knownAmount = ZERO
  for (const { line, key: lineKey } of ordered) {
    if (lineKeys.has(lineKey)) throw new Error('DUPLICATE_LINE')
    lineKeys.add(lineKey)
    const sourceKey = line.sourceKey === undefined ? undefined : text(line.sourceKey, 'source_key')
    if (sourceKey !== undefined && sourceKeys.has(sourceKey)) throw new Error('DUPLICATE_SOURCE')
    if (sourceKey !== undefined) sourceKeys.add(sourceKey)
    if (line.destination !== 'CLIENT' && line.destination !== 'SHARED') throw new Error('INVALID_DESTINATION')
    const recipients = normalizeRecipients(line, groups)
    const base = { lineKey, ...(sourceKey === undefined ? {} : { sourceKey }), destination: line.destination, recipients }
    if (line.amountCents === undefined || line.amountCents === null) {
      unknownLineKeys.push(lineKey)
      lines.push({ ...base, status: 'UNKNOWN_AMOUNT', allocations: [] })
      continue
    }
    const amount = cents(line.amountCents)
    knownAmount += amount
    if (recipients.length === 0) {
      structureKnown += amount
      lines.push({ ...base, status: 'PENDING_STRUCTURE', amountCents: out(amount), allocations: [] })
      continue
    }
    const divisor = BigInt(recipients.length)
    const quotient = amount / divisor
    const remainder = amount % divisor
    const step = remainder < ZERO ? -ONE : ONE
    const count = Number(remainder < ZERO ? -remainder : remainder)
    const allocations = recipients.map((recipient, index) => {
      const identity = identityOf(recipient)
      const allocated = quotient + (index < count ? step : ZERO)
      totals.set(identity, (totals.get(identity) ?? ZERO) + allocated)
      return {
        ...recipient,
        clientKeys: [...recipient.clientKeys],
        contractCodes: [...recipient.contractCodes],
        provenance: recipient.provenance.map(item => ({ clientKey: item.clientKey, contractCodes: [...item.contractCodes] })),
        amountCents: out(allocated),
      }
    })
    lines.push({ ...base, status: 'ALLOCATED', amountCents: out(amount), allocations })
  }
  const allocatedTotal = [...totals.values()].reduce((sum, amount) => sum + amount, ZERO)
  const clientGroupTotals = Object.fromEntries([...totals.entries()].sort(([a], [b]) => compareText(a, b)).map(([key, value]) => [key, out(value)]))
  const fullSumConservation = knownAmount === allocatedTotal + structureKnown && lines.every(line => {
    if (line.status === 'UNKNOWN_AMOUNT') return line.amountCents === undefined && line.allocations.length === 0
    if (line.status === 'PENDING_STRUCTURE') return line.allocations.length === 0
    return line.allocations.reduce((sum, allocation) => sum + BigInt(allocation.amountCents), ZERO) === BigInt(line.amountCents!)
  })
  const fingerprint = sourceHash({ lines, clientGroupTotals, structureKnownCents: out(structureKnown), unknownLineKeys })
  return { lines, clientGroupTotals, structureKnownCents: out(structureKnown), unknownLineKeys, fullSumConservation, fingerprint }
}

/** Unique provider-scoped exact suggestion: NFKC, lowercase and whitespace only; never fuzzy or active. */
export function suggestExactDenomination(candidate: { provider: string; denomination: string }, available: DenominationCandidate[]): DenominationCandidate | null {
  if (!isRecord(candidate) || !Array.isArray(available)) return null
  const provider = stableText(candidate.provider)
  const denomination = stableText(candidate.denomination)
  if (provider === null || denomination === null) return null
  const matches = available.filter(item => isRecord(item) && stableText(item.provider) === provider && stableText(item.denomination) === denomination)
  return matches.length === 1 ? { ...matches[0] } : null
}
