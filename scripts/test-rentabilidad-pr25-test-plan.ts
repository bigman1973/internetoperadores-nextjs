import test from 'node:test'
import assert from 'node:assert/strict'
import {
  simulateReconciliation,
  suggestExactDenomination,
  type ClientGroup,
  type ReconciliationLine,
  type ReconciliationTestPlan,
} from '../lib/rentabilidad/reconciliation-test-plan'

// Synthetic staging fixtures only: no real customer, contract or invoice data.
const recipients = (keys: string[]) => keys.map(clientKey => ({ clientKey }))
const clientLine = (lineKey: string, amountCents: string, clientKey = 'A'): ReconciliationLine => ({ lineKey, amountCents, destination: 'CLIENT', clientKey })
const simulateUnchecked = (input: unknown) => simulateReconciliation(input as Parameters<typeof simulateReconciliation>[0])
const matchUnchecked = (candidate: unknown, available: unknown) => suggestExactDenomination(candidate as Parameters<typeof suggestExactDenomination>[0], available as Parameters<typeof suggestExactDenomination>[1])

function assertKnownConservation(plan: ReconciliationTestPlan) {
  const zero = BigInt(0)
  const known = plan.lines.reduce((sum, line) => line.amountCents === undefined ? sum : sum + BigInt(line.amountCents), zero)
  const allocated = Object.values(plan.clientGroupTotals).reduce((sum, amount) => sum + BigInt(amount), zero)
  const structure = plan.lines.filter(line => line.status === 'PENDING_STRUCTURE').reduce((sum, line) => sum + BigInt(line.amountCents!), zero)
  assert.equal(BigInt(plan.structureKnownCents), structure)
  assert.equal(known, allocated + structure)
  for (const line of plan.lines) {
    if (line.status === 'ALLOCATED') {
      assert.equal(line.allocations.reduce((sum, allocation) => sum + BigInt(allocation.amountCents), zero), BigInt(line.amountCents!))
    } else {
      assert.deepEqual(line.allocations, [])
      if (line.status === 'UNKNOWN_AMOUNT') assert.equal(Object.hasOwn(line, 'amountCents'), false)
    }
  }
  assert.equal(plan.fullSumConservation, true)
}

test('15329 / 6 assigns five 2555 and one 2554 in lexical client order', () => {
  const plan = simulateReconciliation({ lines: [{ lineKey: 'six', amountCents: '15329', destination: 'SHARED', recipients: recipients(['A', 'B', 'C', 'D', 'E', 'F']) }] })
  assert.deepEqual(plan.lines[0].allocations.map(a => [a.clientKey, a.amountCents]), [['A', '2555'], ['B', '2555'], ['C', '2555'], ['D', '2555'], ['E', '2555'], ['F', '2554']])
  assert.equal(plan.structureKnownCents, '0')
  assertKnownConservation(plan)
})

test('3804 / 4 assigns exactly 951 each', () => {
  const plan = simulateReconciliation({ lines: [{ lineKey: 'four', amountCents: '3804', destination: 'SHARED', recipients: recipients(['D', 'B', 'C', 'A']) }] })
  assert.deepEqual(plan.lines[0].allocations.map(a => a.amountCents), ['951', '951', '951', '951'])
  assertKnownConservation(plan)
})

test('structure 100 plus client 50 keeps only 100 in structure and conserves known 150', () => {
  const plan = simulateReconciliation({ lines: [{ lineKey: 'structure', amountCents: '100', destination: 'SHARED', recipients: [] }, clientLine('client', '50')] })
  assert.equal(plan.structureKnownCents, '100')
  assert.deepEqual(plan.clientGroupTotals, { 'client:A': '50' })
  assert.equal(plan.lines.find(line => line.lineKey === 'structure')?.status, 'PENDING_STRUCTURE')
  assertKnownConservation(plan)
})

test('allocated costs alone never contribute to structure', () => {
  const plan = simulateReconciliation({ lines: [clientLine('one', '100'), clientLine('two', '50', 'B')] })
  assert.equal(plan.structureKnownCents, '0')
  assert.deepEqual(plan.clientGroupTotals, { 'client:A': '100', 'client:B': '50' })
  assertKnownConservation(plan)
})

test('structure-only known amounts remain undistributed and globally conserved', () => {
  const plan = simulateReconciliation({ lines: [{ lineKey: 'pending', amountCents: '100', destination: 'CLIENT' }] })
  assert.deepEqual(plan.clientGroupTotals, {})
  assert.equal(plan.structureKnownCents, '100')
  assertKnownConservation(plan)
})

test('unknown missing and null amounts stay separate from zero and known sums', () => {
  const plan = simulateReconciliation({ lines: [
    clientLine('zero', '0'),
    { lineKey: 'unknown-client', destination: 'CLIENT', clientKey: 'A' },
    { lineKey: 'unknown-structure', destination: 'SHARED', amountCents: null },
    { lineKey: 'structure', amountCents: '100', destination: 'SHARED' },
    clientLine('known', '50'),
  ] })
  assert.deepEqual(plan.unknownLineKeys, ['unknown-client', 'unknown-structure'])
  assert.equal(plan.lines.find(line => line.lineKey === 'zero')?.allocations[0].amountCents, '0')
  assert.equal(plan.structureKnownCents, '100')
  assert.deepEqual(plan.clientGroupTotals, { 'client:A': '50' })
  for (const key of plan.unknownLineKeys) assert.equal(plan.lines.find(line => line.lineKey === key)?.status, 'UNKNOWN_AMOUNT')
  assertKnownConservation(plan)
})

test('all-unknown and empty plans conserve only known cents without inventing amounts', () => {
  for (const lines of [[], [{ lineKey: 'unknown', destination: 'CLIENT', clientKey: 'A' }]] as ReconciliationLine[][]) {
    const plan = simulateReconciliation({ lines })
    assert.deepEqual(plan.clientGroupTotals, {})
    assert.equal(plan.structureKnownCents, '0')
    assertKnownConservation(plan)
  }
})

test('negative residuals preserve credits with deterministic -3 / -2 split', () => {
  const plan = simulateReconciliation({ lines: [{ lineKey: 'credit', amountCents: '-5', destination: 'SHARED', recipients: recipients(['B', 'A']) }] })
  assert.deepEqual(plan.lines[0].allocations.map(a => [a.clientKey, a.amountCents]), [['A', '-3'], ['B', '-2']])
  assertKnownConservation(plan)
})

test('small signed residuals, zero, and whole credits never flip allocation signs', () => {
  for (const amount of ['-1', '-2', '-15329', '0', '1', '2']) {
    const plan = simulateReconciliation({ lines: [{ lineKey: 'signed', amountCents: amount, destination: 'SHARED', recipients: recipients(['A', 'B', 'C', 'D', 'E', 'F']) }] })
    const negative = BigInt(amount) < BigInt(0)
    assert.ok(plan.lines[0].allocations.every(a => negative ? BigInt(a.amountCents) <= BigInt(0) : BigInt(a.amountCents) >= BigInt(0)))
    assertKnownConservation(plan)
  }
})

test('pending and allocated credits combine with debits without treating credits as absolute values', () => {
  const plan = simulateReconciliation({ lines: [clientLine('debit', '50'), clientLine('credit', '-70'), { lineKey: 'structure-credit', amountCents: '-100', destination: 'SHARED' }] })
  assert.equal(plan.structureKnownCents, '-100')
  assert.deepEqual(plan.clientGroupTotals, { 'client:A': '-20' })
  assertKnownConservation(plan)
})

test('integer strings above Number precision remain exact', () => {
  const plan = simulateReconciliation({ lines: [{ lineKey: 'huge', amountCents: '9007199254740993', destination: 'SHARED', recipients: recipients(['A', 'B']) }] })
  assert.deepEqual(plan.lines[0].allocations.map(a => a.amountCents), ['4503599627370497', '4503599627370496'])
  assertKnownConservation(plan)
})

test('literal integer strings canonicalize leading zeros and negative zero', () => {
  const plan = simulateReconciliation({ lines: [clientLine('positive', '00050'), clientLine('credit', '-00020'), clientLine('zero', '-0')] })
  assert.deepEqual(plan.clientGroupTotals, { 'client:A': '30' })
  assert.equal(plan.lines.find(line => line.lineKey === 'zero')?.amountCents, '0')
  assertKnownConservation(plan)
})

test('runtime amount validation rejects numbers, coercion, whitespace and unsafe formats', () => {
  const invalid: unknown[] = [0, 1, -5, Number.MAX_SAFE_INTEGER + 1, NaN, Infinity, BigInt(1), true, {}, [], '', ' ', ' 1', '1 ', '1\n', '1\r', '1\t', '+1', '--1', '- 1', '1.0', '1e3', '0x10', '1,000', '1_000', '１２', '1'.repeat(401), { toString: () => '1' }]
  for (const amountCents of invalid) {
    for (const destination of ['CLIENT', 'SHARED']) {
      assert.throws(() => simulateUnchecked({ lines: [{ lineKey: 'bad', amountCents, destination, ...(destination === 'CLIENT' ? { clientKey: 'A' } : {}) }] }), /INVALID_CENTS/, `amount ${String(amountCents)} for ${destination}`)
    }
  }
})

test('shared group aliases count once and preserve per-client contract provenance', () => {
  const plan = simulateReconciliation({
    groups: [{ groupKey: 'G', members: ['ALIAS_B', 'ALIAS_A'] }],
    lines: [{ lineKey: 'grouped', amountCents: '100', destination: 'SHARED', recipients: [
      { clientKey: 'ALIAS_B', contractCodes: ['CONTRACT_B', 'CONTRACT_COMMON'] },
      { clientKey: 'ALIAS_A', contractCodes: ['CONTRACT_A', 'CONTRACT_COMMON'] },
      { clientKey: 'OTHER', contractCodes: ['CONTRACT_OTHER'] },
    ] }],
  })
  assert.deepEqual(plan.clientGroupTotals, { 'client:OTHER': '50', 'group:G': '50' })
  const grouped = plan.lines[0].allocations.find(a => a.groupKey === 'G')!
  assert.equal(grouped.clientKey, 'ALIAS_A')
  assert.deepEqual(grouped.clientKeys, ['ALIAS_A', 'ALIAS_B'])
  assert.deepEqual(grouped.contractCodes, ['CONTRACT_A', 'CONTRACT_B', 'CONTRACT_COMMON'])
  assert.deepEqual(grouped.provenance, [
    { clientKey: 'ALIAS_A', contractCodes: ['CONTRACT_A', 'CONTRACT_COMMON'] },
    { clientKey: 'ALIAS_B', contractCodes: ['CONTRACT_B', 'CONTRACT_COMMON'] },
  ])
  assert.deepEqual(plan.lines[0].recipients.find(r => r.groupKey === 'G')?.provenance, grouped.provenance)
  assertKnownConservation(plan)
})

test('several contracts of one client do not give several allocation weights', () => {
  const plan = simulateReconciliation({ lines: [{ lineKey: 'contracts', amountCents: '100', destination: 'SHARED', recipients: [
    { clientKey: 'A', contractCodes: ['C3', 'C1', 'C2'] }, { clientKey: 'B', contractCodes: ['C4'] },
  ] }] })
  assert.deepEqual(plan.clientGroupTotals, { 'client:A': '50', 'client:B': '50' })
  assert.deepEqual(plan.lines[0].allocations[0].contractCodes, ['C1', 'C2', 'C3'])
  assertKnownConservation(plan)
})

test('group and standalone client with the same raw key do not collide or lose residual cents', () => {
  const plan = simulateReconciliation({ groups: [{ groupKey: 'X', members: ['ALIAS'] }], lines: [{ lineKey: 'collision', amountCents: '5', destination: 'SHARED', recipients: recipients(['ALIAS', 'X']) }] })
  assert.deepEqual(plan.clientGroupTotals, { 'client:X': '3', 'group:X': '2' })
  assert.equal(plan.lines[0].allocations.length, 2)
  assertKnownConservation(plan)
})

test('namespaced totals stay distinct across lines, including raw keys containing namespace text', () => {
  const plan = simulateReconciliation({ groups: [{ groupKey: 'X', members: ['ALIAS'] }], lines: [clientLine('group', '10', 'ALIAS'), clientLine('standalone', '20', 'X'), clientLine('prefixed', '30', 'group:X')] })
  assert.deepEqual(plan.clientGroupTotals, { 'client:X': '20', 'client:group:X': '30', 'group:X': '10' })
  assertKnownConservation(plan)
})

test('reversing group members and recipients chooses the same representative and fingerprint', () => {
  const groups: ClientGroup[] = [{ groupKey: 'G', members: ['ALIAS_Z', 'ALIAS_A'] }]
  const lines: ReconciliationLine[] = [{ lineKey: 'grouped', amountCents: '7', destination: 'SHARED', recipients: [{ clientKey: 'ALIAS_Z', contractCodes: ['Z'] }, { clientKey: 'ALIAS_A', contractCodes: ['A'] }, { clientKey: 'OTHER' }] }]
  const first = simulateReconciliation({ groups, lines })
  const second = simulateReconciliation({ groups: [{ groupKey: 'G', members: [...groups[0].members].reverse() }], lines: [{ ...lines[0], recipients: [...lines[0].recipients!].reverse() }] })
  assert.deepEqual(second, first)
  assert.equal(first.lines[0].recipients.find(r => r.groupKey === 'G')?.clientKey, 'ALIAS_A')
  assert.equal(first.fingerprint, second.fingerprint)
})

test('line/client/group/contract order changes are idempotent and inputs are not mutated', () => {
  const groups: ClientGroup[] = [{ groupKey: 'G2', members: ['Y', 'Z'] }, { groupKey: 'G1', members: ['A', 'B'] }]
  const lines: ReconciliationLine[] = [
    { lineKey: 'b', sourceKey: 'raw:b', amountCents: '11', destination: 'SHARED', recipients: [{ clientKey: 'B', contractCodes: ['C2', 'C1'] }, { clientKey: 'Z' }, { clientKey: 'A' }, { clientKey: 'OTHER' }] },
    { ...clientLine('a', '4'), sourceKey: 'raw:a' },
    { lineKey: 'unknown', destination: 'CLIENT', clientKey: 'Y' },
  ]
  const original = structuredClone({ groups, lines })
  const first = simulateReconciliation({ groups, lines })
  const second = simulateReconciliation({ groups: [...groups].reverse().map(g => ({ ...g, members: [...g.members].reverse() })), lines: [...lines].reverse().map(line => ({ ...line, ...(line.recipients ? { recipients: [...line.recipients].reverse().map(r => ({ ...r, ...(r.contractCodes ? { contractCodes: [...r.contractCodes].reverse() } : {}) })) } : {}) })) })
  assert.deepEqual(second, first)
  assert.deepEqual({ groups, lines }, original)
  assertKnownConservation(first)
})

test('CLIENT rejects multiple distinct recipients even when they belong to one group', () => {
  for (const groups of [undefined, [{ groupKey: 'G', members: ['A', 'B'] }]]) {
    for (const clientKey of [undefined, 'A']) {
      assert.throws(() => simulateReconciliation({ groups, lines: [{ lineKey: 'multiple', amountCents: '10', destination: 'CLIENT', clientKey, recipients: recipients(['A', 'B']) }] }), /MULTIPLE_CLIENT_RECIPIENTS/)
    }
  }
})

test('CLIENT rejects contradictory clientKey and recipients without silently discarding recipients', () => {
  for (const groups of [undefined, [{ groupKey: 'G', members: ['A', 'B'] }]]) {
    assert.throws(() => simulateReconciliation({ groups, lines: [{ lineKey: 'contradiction', amountCents: '10', destination: 'CLIENT', clientKey: 'A', recipients: recipients(['B']) }] }), /CONTRADICTORY_CLIENT_RECIPIENT/)
  }
})

test('CLIENT accepts a matching recipient and preserves contracts rather than replacing it', () => {
  const plan = simulateReconciliation({ lines: [{ ...clientLine('matching', '50'), recipients: [{ clientKey: ' A ', contractCodes: ['C2', 'C1'] }] }] })
  assert.deepEqual(plan.lines[0].allocations[0].contractCodes, ['C1', 'C2'])
  assert.deepEqual(plan.lines[0].allocations[0].provenance, [{ clientKey: 'A', contractCodes: ['C1', 'C2'] }])
  assertKnownConservation(plan)
})

test('duplicate line identities are rejected after trimming', () => {
  assert.throws(() => simulateReconciliation({ lines: [clientLine('x', '1'), clientLine(' x ', '2', 'B')] }), /DUPLICATE_LINE/)
})

test('duplicate true raw source-line identities are rejected after trimming', () => {
  assert.throws(() => simulateReconciliation({ lines: [{ ...clientLine('x', '1'), sourceKey: 'raw:1' }, { ...clientLine('y', '2'), sourceKey: ' raw:1 ' }] }), /DUPLICATE_SOURCE/)
})

test('sourceKey is optional and distinct lines from one synthetic invoice are both counted', () => {
  const withSources = simulateReconciliation({ lines: [{ ...clientLine('invoice-fixture:line:1', '40'), sourceKey: 'invoice-fixture:raw:1' }, { ...clientLine('invoice-fixture:line:2', '60'), sourceKey: 'invoice-fixture:raw:2' }] })
  const withoutSources = simulateReconciliation({ lines: [clientLine('invoice-fixture:line:1', '40'), clientLine('invoice-fixture:line:2', '60')] })
  for (const plan of [withSources, withoutSources]) {
    assert.equal(plan.lines.length, 2)
    assert.deepEqual(plan.clientGroupTotals, { 'client:A': '100' })
    assertKnownConservation(plan)
  }
})

test('duplicate recipient identities are rejected for both destinations even with clientKey declared', () => {
  for (const destination of ['CLIENT', 'SHARED'] as const) {
    assert.throws(() => simulateReconciliation({ lines: [{ lineKey: 'duplicate', amountCents: '10', destination, clientKey: 'A', recipients: [{ clientKey: 'A', contractCodes: ['C1'] }, { clientKey: ' A ', contractCodes: ['C2'] }] }] }), /DUPLICATE_CLIENT_RECIPIENT/)
  }
})

test('duplicate contract codes for the same recipient are rejected after trimming', () => {
  assert.throws(() => simulateReconciliation({ lines: [{ lineKey: 'duplicate-contract', amountCents: '10', destination: 'CLIENT', clientKey: 'A', recipients: [{ clientKey: 'A', contractCodes: ['C', ' C '] }] }] }), /DUPLICATE_CONTRACT_CODE/)
})

test('duplicate group keys, duplicate members, and cross-group overlaps are rejected', () => {
  assert.throws(() => simulateReconciliation({ groups: [{ groupKey: 'G', members: ['A'] }, { groupKey: ' G ', members: ['B'] }], lines: [] }), /DUPLICATE_GROUP_KEY/)
  assert.throws(() => simulateReconciliation({ groups: [{ groupKey: 'G', members: ['A', ' A '] }], lines: [] }), /DUPLICATE_GROUP_MEMBER/)
  assert.throws(() => simulateReconciliation({ groups: [{ groupKey: 'G1', members: ['A'] }, { groupKey: 'G2', members: [' A '] }], lines: [] }), /CLIENT_IN_MULTIPLE_GROUPS/)
})

test('malformed runtime structures fail explicitly instead of discarding invalid input', () => {
  const cases: [unknown, RegExp][] = [
    [null, /INVALID_LINES/], [{ lines: null }, /INVALID_LINES/], [{ lines: [null] }, /INVALID_LINE/],
    [{ lines: [], groups: null }, /INVALID_GROUPS/], [{ lines: [], groups: [null] }, /INVALID_GROUP/],
    [{ lines: [], groups: [{ groupKey: 'G', members: [] }] }, /INVALID_GROUP_MEMBERS/],
    [{ lines: [{ ...clientLine('x', '1'), destination: 'CONTRACT' }] }, /INVALID_DESTINATION/],
    [{ lines: [{ ...clientLine('x', '1'), recipients: null }] }, /INVALID_RECIPIENTS/],
    [{ lines: [{ ...clientLine('x', '1'), recipients: [null] }] }, /INVALID_RECIPIENT/],
    [{ lines: [{ ...clientLine('x', '1'), recipients: [{ clientKey: 'A', contractCodes: 'C1' }] }] }, /INVALID_CONTRACT_CODES/],
    [{ lines: [{ ...clientLine('x', '1'), recipients: [{ clientKey: 'A', contractCodes: [null] }] }] }, /INVALID_CONTRACT_CODE/],
  ]
  for (const [input, expected] of cases) assert.throws(() => simulateUnchecked(input), expected)
})

test('keys must be nonblank bounded strings including optional source and client keys', () => {
  for (const value of ['', ' ', 'A'.repeat(401), 123, null]) {
    for (const field of ['lineKey', 'sourceKey', 'clientKey']) {
      assert.throws(() => simulateUnchecked({ lines: [{ ...clientLine('x', '1'), [field]: value }] }), new RegExp(`INVALID_${field.replace('Key', '_KEY').toUpperCase()}`))
    }
  }
})

test('unknown amounts do not bypass destination or duplicate-recipient validation', () => {
  assert.throws(() => simulateUnchecked({ lines: [{ lineKey: 'unknown', destination: 'OTHER' }] }), /INVALID_DESTINATION/)
  assert.throws(() => simulateReconciliation({ lines: [{ lineKey: 'unknown', destination: 'SHARED', recipients: recipients(['A', 'A']) }] }), /DUPLICATE_CLIENT_RECIPIENT/)
})

const available = [
  { provider: ' Provider  X ', denomination: ' Plan  Básico ', code: 'one' },
  { provider: 'Other', denomination: 'Plan Básico', code: 'two' },
]

test('exact matcher uses lowercase and whitespace normalization within one provider', () => {
  assert.equal(suggestExactDenomination({ provider: 'provider\tX', denomination: 'plan\n básico' }, available)?.code, 'one')
  assert.equal(suggestExactDenomination({ provider: 'other', denomination: 'plan básico' }, available)?.code, 'two')
})

test('exact matcher uses NFKC including composed accents and compatible characters', () => {
  assert.equal(suggestExactDenomination({ provider: 'ＰＲＯＶＩＤＥＲ Ｘ', denomination: 'PLAN BA\u0301SICO' }, available)?.code, 'one')
})

test('exact matcher never removes accents or suffixes and never matches the wrong provider', () => {
  for (const denomination of ['plan basico', 'plan básico extra', 'plan', 'plan-basico']) {
    assert.equal(suggestExactDenomination({ provider: 'provider x', denomination }, available), null)
  }
  assert.equal(suggestExactDenomination({ provider: 'wrong', denomination: 'plan básico' }, available), null)
  assert.equal(suggestExactDenomination({ provider: 'provider x', denomination: 'plan básico' }, [{ provider: 'other', denomination: 'plan básico' }]), null)
  assert.equal(suggestExactDenomination({ provider: 'Proveédor', denomination: 'Plan' }, [{ provider: 'Proveedor', denomination: 'Plan' }]), null)
})

test('exact matcher rejects ambiguous normalized duplicates, even identical records', () => {
  assert.equal(suggestExactDenomination({ provider: 'other', denomination: 'plan básico' }, [...available, { provider: 'OTHER', denomination: 'PLAN BÁSICO', code: 'three' }]), null)
  assert.equal(suggestExactDenomination({ provider: 'provider x', denomination: 'plan básico' }, [available[0], available[0]]), null)
})

test('empty and blank matcher inputs return null even if empty candidates exist', () => {
  for (const blank of ['', ' ', '\t\n', '\u00a0', '\u3000']) {
    for (const field of ['provider', 'denomination']) {
      const candidate = { provider: 'P', denomination: 'D', [field]: blank }
      assert.equal(suggestExactDenomination(candidate, [candidate]), null)
    }
  }
})

test('matcher enforces 400-character bounds and handles malformed runtime values safely', () => {
  const boundary = { provider: 'P'.repeat(400), denomination: 'D'.repeat(400) }
  assert.deepEqual(suggestExactDenomination(boundary, [boundary]), boundary)
  const tooLong = { provider: 'P'.repeat(401), denomination: 'D' }
  assert.equal(suggestExactDenomination(tooLong, [tooLong]), null)
  assert.equal(suggestExactDenomination({ provider: 'P', denomination: 'D'.repeat(401) }, [{ provider: 'P', denomination: 'D'.repeat(401) }]), null)
  for (const candidate of [null, {}, { provider: 1, denomination: 'D' }, { provider: 'P', denomination: null }]) assert.equal(matchUnchecked(candidate, available), null)
  assert.equal(matchUnchecked({ provider: 'P', denomination: 'D' }, null), null)
  assert.equal(matchUnchecked({ provider: 'P', denomination: 'D' }, [null, {}, { provider: '', denomination: 'D' }]), null)
})

test('matcher returns a separate suggestion object and never mutates available inputs', () => {
  const before = structuredClone(available)
  const suggestion = suggestExactDenomination({ provider: 'provider x', denomination: 'plan básico' }, available)!
  assert.notEqual(suggestion, available[0])
  suggestion.code = 'changed-suggestion-only'
  assert.deepEqual(available, before)
})
