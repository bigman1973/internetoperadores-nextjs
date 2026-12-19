import 'server-only';
import { inspect } from 'node:util';
import { getServerSession } from 'next-auth';
import { authOptions } from '../auth';
import { prisma } from '../prisma';
import { financeEnvironment } from '../finanzas/finance-environment';
import { assertFinanceRuntimeReady } from '../finanzas/finance-runtime-safety';
import { createIspAdvancedProductionReadClient } from './isp-advanced-client';
import { readIspCompleteBook, type CompleteBookPlan, type CompleteBookNormalizers,
  type CompleteBookManifest, type CompleteBookCheckpoint, type CompleteBookReadResult } from './isp-complete-book-reader';

/** SERVER TRUST BOUNDARY: only code-owned, prepared inputs; NEVER HTTP JSON,
 * server-action arguments, UI props, cron or a route. Callbacks/checkpoints carry
 * identities. Caller must keep them private/in-memory and not log/persist them.
 * No environment, transport, session, auth or finance adapters may be injected.
 * This module is inert until explicitly called; importing it grants no GET.
 */
export type IspProductionBookServerInput = Readonly<{
  plan: CompleteBookPlan;
  maxPagesThisRun: number;
  normalizers?: CompleteBookNormalizers;
  manifest?: CompleteBookManifest;
  resume?: CompleteBookCheckpoint;
  preparedAt?: string;
  checkpoint?: (state: CompleteBookCheckpoint) => Promise<void>;
}>;
type FailureCode = 'ISP_CALLER_AUTH_REQUIRED' | 'ISP_CALLER_OWNER_REQUIRED' |
  'ISP_CALLER_INPUT_INVALID' | 'ISP_CALLER_PLAN_INVALID' | 'ISP_CALLER_SCOPE_FUTURE' |
  'ISP_CALLER_BUDGET_INVALID' | 'ISP_CALLER_PRODUCTION_REQUIRED' | 'ISP_CALLER_FAILED';
export class IspProductionBookCallerError extends Error {
  constructor(readonly code: FailureCode) { super(code); this.name = 'IspProductionBookCallerError'; }
  toJSON() { return { code: this.code }; }
}
const fail = (code: FailureCode): never => { throw new IspProductionBookCallerError(code); };
export type IspProductionBookPrivateResult = Readonly<{
  kind: 'PRIVATE_ISP_BOOK_DIAGNOSTIC';
  dataState: 'PENDIENTE';
  productionReady: false;
  /** Non-enumerable, sensitive internal data. Not a UI DTO. */
  book: CompleteBookReadResult;
}>;
function madridToday(): string {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  const get = (type: string) => parts.find(p => p.type === type)!.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}
function boundedPlan(input: IspProductionBookServerInput): CompleteBookPlan {
  const allowed = ['plan', 'maxPagesThisRun', 'normalizers', 'manifest', 'resume', 'preparedAt', 'checkpoint'];
  const ownData = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' &&
    [Object.prototype, null].includes(Object.getPrototypeOf(v)) &&
    Object.values(Object.getOwnPropertyDescriptors(v)).every(d => 'value' in d);
  if (!ownData(input) || Reflect.ownKeys(input).some(k => typeof k !== 'string' || !allowed.includes(k))) fail('ISP_CALLER_INPUT_INVALID');
  if (!Number.isSafeInteger(input.maxPagesThisRun) || input.maxPagesThisRun < 1 || input.maxPagesThisRun > 24) fail('ISP_CALLER_BUDGET_INVALID');
  const p = input.plan;
  if (!ownData(p) || Reflect.ownKeys(p).some(k => typeof k !== 'string' || !['periods', 'asOf', 'pageBase', 'maxPage'].includes(k)) ||
    !Array.isArray(p.periods) || p.periods.length < 1 || p.periods.length > 12 ||
    p.periods.some(m => typeof m !== 'string' || !/^2026-(0[1-9]|1[0-2])$/.test(m)) ||
    new Set(p.periods).size !== p.periods.length || typeof p.asOf !== 'string' || !/^2026-\d{2}-\d{2}$/.test(p.asOf) ||
    !Number.isFinite(Date.parse(`${p.asOf}T00:00:00Z`)) || new Date(`${p.asOf}T00:00:00Z`).toISOString().slice(0, 10) !== p.asOf ||
    ![0, 1].includes(p.pageBase ?? 0) || !Number.isSafeInteger(p.maxPage ?? 200) ||
    (p.maxPage ?? 200) < (p.pageBase ?? 0) || (p.maxPage ?? 200) > 200 ||
    input.checkpoint !== undefined && typeof input.checkpoint !== 'function') fail('ISP_CALLER_PLAN_INVALID');
  if (p.asOf > madridToday() || p.periods.some(m => m > p.asOf.slice(0, 7))) fail('ISP_CALLER_SCOPE_FUTURE');
  return { periods: [...p.periods], asOf: p.asOf, pageBase: p.pageBase ?? 0, maxPage: p.maxPage ?? 200 };
}

/** Explicit native Production entrypoint. No staging flag or injectable factory.
 * Runtime guard here AND unchanged transport guard on every physical attempt.
 * <=24 logical pages/run (transport may retry each GET up to its native limit).
 * asOf is a Madrid calendar date, bounded by the native Madrid clock, 2026 only.
 * Missing accreditation stays diagnostic/null under the real reader defaults.
 */
export async function readIspCompleteBookProductionServer(input: IspProductionBookServerInput): Promise<IspProductionBookPrivateResult> {
  try {
    const session = await getServerSession(authOptions);
    if (!session?.user || session.impersonation || session.user.userType !== 'admin') fail('ISP_CALLER_AUTH_REQUIRED');
    if (String(session.user.id) !== '3') fail('ISP_CALLER_OWNER_REQUIRED');
    const owner = await prisma.usuarioAdmin.findUnique({ where: { id: 3 }, select: { id: true, activo: true, rol: true } });
    if (!owner || owner.id !== 3 || owner.activo !== true || owner.rol !== 'SUPER_ADMIN') fail('ISP_CALLER_OWNER_REQUIRED');
    const plan = boundedPlan(input);
    const { maxPagesThisRun, normalizers, manifest, resume, preparedAt, checkpoint } = input;
    if (financeEnvironment({ stagingSandbox: process.env.FINANCE_STAGING_SANDBOX,
      vercelEnvironment: process.env.VERCEL_ENV, productionEnabled: process.env.FINANCE_MODEL_PRODUCTION_ENABLED,
      automaticLinksDisabled: process.env.FINANCE_AUTOMATIC_LINKS_DISABLED, databaseUrl: process.env.DATABASE_URL }) !== 'production') fail('ISP_CALLER_PRODUCTION_REQUIRED');
    await assertFinanceRuntimeReady();
    const book = await readIspCompleteBook({ plan, transport: createIspAdvancedProductionReadClient(),
      normalizers, manifest, resume, maxPagesThisRun, preparedAt, checkpoint });
    const summary = Object.freeze({ kind: 'PRIVATE_ISP_BOOK_DIAGNOSTIC' as const, dataState: 'PENDIENTE' as const, productionReady: false as const });
    return Object.freeze(Object.defineProperties({ ...summary }, {
      book: { value: book, enumerable: false },
      toJSON: { value: () => summary, enumerable: false },
      [inspect.custom]: { value: () => summary, enumerable: false },
    })) as IspProductionBookPrivateResult;
  } catch (error) {
    // No upstream message, cause, URL, PII, checkpoint or provider stack escapes.
    if (error instanceof IspProductionBookCallerError) throw error;
    throw new IspProductionBookCallerError('ISP_CALLER_FAILED');
  }
}
