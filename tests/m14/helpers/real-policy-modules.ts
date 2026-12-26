import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInThisContext } from 'node:vm'
import ts from 'typescript'
import { NextResponse } from 'next/server'
import * as registry from '../../../lib/area4/section-registry'
import * as approvedRoles from '../../../lib/area4/approved-roles'
import { permisosFin } from '../../../lib/impuestos/auth-permisos'
import { esRevisor } from '../../../lib/area5/core'

/**
 * Evaluate complete CURRENT source modules, not copied permission implementations.
 * Only process.env is isolated. Every permission dependency is the real module;
 * unknown imports fail rather than reaching Prisma, auth, a network or a secret.
 * Same-realm evaluation preserves normal Node assert/deepEqual semantics.
 */
function evaluate<T>(file: string, dependencies: Record<string, unknown>, env: Record<string, string>): T {
  const url = new URL(`../../../lib/area4/${file}.ts`, import.meta.url)
  const output = ts.transpileModule(readFileSync(url, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText
  const exports: Record<string, unknown> = {}
  const execute = runInThisContext(`(function(exports, require, process) {\n${output}\n})`, {
    filename: url.pathname,
  }) as (exports: object, require: (name: string) => unknown, process: object) => void
  execute(exports, name => {
    assert.ok(Object.hasOwn(dependencies, name), `Unexpected runtime dependency: ${file}: ${name}`)
    return dependencies[name]
  }, Object.freeze({ env: Object.freeze({ ...env }) }))
  return exports as T
}

export function realPolicyModules(env: Record<string, string> = { AREA4_OWNER_USER_ID: '3' }) {
  const policy = evaluate<typeof import('../../../lib/area4/policy')>('policy', {
    '../impuestos/auth-permisos': { permisosFin }, './section-registry': registry,
  }, env)
  const payroll = evaluate<typeof import('../../../lib/area4/payroll-access')>('payroll-access', {
    '@/lib/area5/core': { esRevisor }, './policy': policy,
  }, env)
  const budget = evaluate<typeof import('../../../lib/area4/dashboard-reader-budget')>('dashboard-reader-budget', {}, env)
  const dashboard = evaluate<typeof import('../../../lib/area4/dashboard-model')>('dashboard-model', {
    './approved-roles': approvedRoles, './section-registry': registry, './policy': policy,
    './dashboard-reader-budget': budget,
  }, env)
  return { policy, payroll, dashboard }
}

/** The server authorization dependency is intentionally unavailable and never called.
 * Tests invoke only real selects, projections and read adapters with in-memory IO.
 * No own-payroll/native-auth authorizer is imported or exercised by this suite.
 */
export const operational = evaluate<typeof import('../../../lib/area4/draxton-operational')>(
  'draxton-operational', { 'next/server': { NextResponse }, './draxton-page-server': Object.freeze({}) }, {},
)
