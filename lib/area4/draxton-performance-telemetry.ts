import { AsyncLocalStorage } from 'node:async_hooks'
import type { PrismaClient } from '@prisma/client'

// Temporary observation only: no authority, request identity, data or shared cache.
const STATE = Symbol.for('internetoperadores.area4.draxton.performance.v1')
const INSTALLED = Symbol.for('internetoperadores.area4.draxton.performance.prisma.v1')
const ROUTES = {
  '/api/admin/clientes/ggcc/draxton/actualizaciones': 'actualizaciones',
  '/api/admin/clientes/ggcc/draxton/guardias': 'guardias',
  '/api/admin/clientes/ggcc/draxton/organigrama': 'organigrama',
  '/api/admin/clientes/ggcc/draxton/personal-contrato': 'personal-contrato',
} as const
const PHASES = {
  proxy: ['acting', 'personal_boundary', 'registry', 'high_risk'],
  handler: ['authorize_initial', 'transaction', 'revalidate', 'business', 'response'],
} as const
const READS = new Set([
  'findUnique', 'findUniqueOrThrow', 'findFirst', 'findFirstOrThrow',
  'findMany', 'count', 'aggregate', 'groupBy',
  'queryRaw', 'queryRawUnsafe', '$queryRaw', '$queryRawUnsafe', 'rawRead',
])
type Part = keyof typeof PHASES
type Phase = (typeof PHASES)[Part][number]
type Metric = { elapsedMs: number; logicalReads: number; readElapsedMs: number; error: boolean }
type Root = {
  part: Part
  route: (typeof ROUTES)[keyof typeof ROUTES]
  total: Metric
  phases: Partial<Record<Phase, Metric>>
  firstSampleInInstance: boolean
  open: boolean
}
type Scope = { root: Root; metrics: Metric[] }
type State = { storage: AsyncLocalStorage<Scope | undefined>; sampled: boolean }
const globals = globalThis as typeof globalThis & { [STATE]?: State }
const state: State = globals[STATE] ?? (globals[STATE] = { storage: new AsyncLocalStorage<Scope | undefined>(), sampled: false })
const metric = (): Metric => ({ elapsedMs: 0, logicalReads: 0, readElapsedMs: 0, error: false })
function clock(): number {
  try { return performance.now() } catch { return 0 }
}
function elapsed(start: number): number { return Math.max(0, clock() - start) }
function failed(scope: Scope): void {
  for (const value of scope.metrics) value.error = true
}
function unobserved<T>(callback: () => T | Promise<T>): T | Promise<T> {
  return state.storage.getStore() ? state.storage.run(undefined, callback) : callback()
}
function emit(root: Root): void {
  // Build only this static allowlist. Never serialize callback inputs or outcomes.
  try {
    const phases: Partial<Record<Phase, Metric>> = {}
    for (const name of PHASES[root.part]) {
      const value = root.phases[name]
      if (value) phases[name] = { elapsedMs: value.elapsedMs, logicalReads: value.logicalReads, readElapsedMs: value.readElapsedMs, error: value.error }
    }
    console.info('area4-performance-v1 ' + JSON.stringify({
      part: root.part, route: root.route, phase: 'total',
      elapsedMs: root.total.elapsedMs, logicalReads: root.total.logicalReads,
      readElapsedMs: root.total.readElapsedMs, error: root.total.error,
      firstSampleInInstance: root.firstSampleInInstance,
      recordedAt: new Date().toISOString(), phases,
    }))
  } catch { /* Logging must never alter the original return or exception. */ }
}

export async function runDraxtonPerformanceRoot<T>(
  request: { method: string; nextUrl: { pathname: string } },
  part: Part,
  callback: () => T | Promise<T>,
): Promise<T> {
  // Do not inspect URL queries, headers, cookies, body or any identity field.
  if (process.env.VERCEL_ENV !== 'production' || request.method !== 'GET') return unobserved(callback)
  const path = request.nextUrl.pathname
  if (!Object.prototype.hasOwnProperty.call(ROUTES, path) || (part !== 'proxy' && part !== 'handler')) return unobserved(callback)
  const root: Root = {
    part, route: ROUTES[path as keyof typeof ROUTES], total: metric(), phases: {},
    firstSampleInInstance: !state.sampled, open: true,
  }
  state.sampled = true
  const start = clock()
  const scope: Scope = { root, metrics: [root.total] }
  return state.storage.run(scope, async () => {
    try { return await callback() }
    catch (error) { failed(scope); throw error }
    finally { root.total.elapsedMs = elapsed(start); root.open = false; emit(root) }
  })
}

function phaseScope(name: Phase): Scope | null {
  const parent = state.storage.getStore()
  if (!parent?.root.open || !(PHASES[parent.root.part] as readonly string[]).includes(name)) return null
  const value = parent.root.phases[name] ?? (parent.root.phases[name] = metric())
  // Each phase has its own ALS scope; concurrent siblings never share a pointer.
  return { root: parent.root, metrics: parent.metrics.includes(value) ? parent.metrics : [...parent.metrics, value] }
}
export async function withDraxtonPerformancePhase<T>(name: Phase, callback: () => T | Promise<T>): Promise<T> {
  const scope = phaseScope(name)
  if (!scope) return callback()
  const start = clock(), value = scope.root.phases[name]!
  return state.storage.run(scope, async () => {
    try { return await callback() }
    catch (error) { failed(scope); throw error }
    finally { value.elapsedMs += elapsed(start) }
  })
}
/** Keep NextResponse.json synchronous and return its exact original object. */
export function withDraxtonPerformancePhaseSync<T>(name: Phase, callback: () => T): T {
  const scope = phaseScope(name)
  if (!scope) return callback()
  const start = clock(), value = scope.root.phases[name]!
  return state.storage.run(scope, () => {
    try { return callback() }
    catch (error) { failed(scope); throw error }
    finally { value.elapsedMs += elapsed(start) }
  })
}

/** Counts attempted logical read API calls, never physical SQL or returned rows. */
export function installDraxtonPerformancePrisma(client: Pick<PrismaClient, '$use'>): void {
  // Non-production instances retain their existing middleware pipeline exactly.
  if (process.env.VERCEL_ENV !== 'production') return
  const target = client as typeof client & { [INSTALLED]?: boolean }
  if (target[INSTALLED]) return
  client.$use(async (params, next) => {
    const scope = state.storage.getStore()
    if (!scope?.root.open || !READS.has(params.action)) return next(params)
    for (const value of scope.metrics) value.logicalReads += 1
    const start = clock()
    try { return await next(params) }
    catch (error) { failed(scope); throw error }
    finally {
      const duration = elapsed(start)
      for (const value of scope.metrics) value.readElapsedMs += duration
    }
  })
  Object.defineProperty(target, INSTALLED, { value: true, enumerable: false, configurable: false, writable: false })
}
