#!/usr/bin/env -S node --import tsx
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { requireSupportDownloadConfig } from '../lib/soporte-remoto/check'
import { SUPPORT_OPERATOR_TEST_CONFIRMATION } from '../lib/soporte-remoto/operator-test-receipt'
import type { SupportOperatorTestDependencies, SupportOperatorTestExecution } from '../lib/soporte-remoto/operator-test'
import type { SupportMonitorDb } from '../lib/soporte-remoto/store'

type CliDb = SupportMonitorDb & { $disconnect: () => Promise<void> }
type CliDependencies = Omit<SupportOperatorTestDependencies, 'loadDb'> & {
  args?: string[]
  interactive?: boolean
  confirm?: (challenge: string) => Promise<string>
  loadDb?: () => Promise<CliDb>
  print?: (message: string, error?: boolean) => void
}

/** Sin dotenv, endpoint, scheduler ni flags de modo. Importar este módulo no ejecuta nada.
 * Las seams permiten probar el CLI sin teclado, Prisma, correo ni red reales. */
export async function runSupportDownloadOperatorTestCli(dependencies: CliDependencies = {}): Promise<number> {
  const env = dependencies.env ?? process.env
  const print = dependencies.print ?? ((message: string, error = false) => error ? console.error(message) : console.log(message))
  try { requireSupportDownloadConfig(env) } catch { print('M18 TEST: CONFIG_BLOCKED', true); return 1 }
  if ((dependencies.args ?? process.argv.slice(2)).length !== 0
    || !(dependencies.interactive ?? Boolean(process.stdin.isTTY && process.stdout.isTTY))) {
    print('M18 TEST: MANUAL_TTY_REQUIRED_NO_ARGUMENTS', true); return 1
  }
  let confirmation: string
  try {
    const confirm = dependencies.confirm ?? (async (challenge: string) => {
      const { createInterface } = await import('node:readline/promises')
      const prompt = createInterface({ input: process.stdin, output: process.stdout })
      try {
        return await prompt.question('Prueba STAGING: persistirá rojo TEST y reservará correo a SAT; no hay reenvío ciego.\n'
          + `Escriba literalmente:\n${challenge}\n> `)
      } finally { prompt.close() }
    })
    confirmation = await confirm(SUPPORT_OPERATOR_TEST_CONFIRMATION)
  } catch { print('M18 TEST: CONFIRMATION_REQUIRED', true); return 1 }
  if (confirmation !== SUPPORT_OPERATOR_TEST_CONFIRMATION) { print('M18 TEST: CONFIRMATION_REQUIRED', true); return 1 }

  let client: CliDb | undefined
  let result: SupportOperatorTestExecution | undefined
  let failed = false
  let cleanupRequested = false
  try {
    requireSupportDownloadConfig(env)
    // La carga del ejecutor y, más tarde, Prisma ocurren sólo después de guardia y confirmación manual.
    const { executeSupportDownloadOperatorTest } = await import('../lib/soporte-remoto/operator-test')
    result = await executeSupportDownloadOperatorTest(confirmation, {
      env, fetcher: dependencies.fetcher, sendEmail: dependencies.sendEmail, now: dependencies.now, runId: dependencies.runId,
      loadDb: async () => {
        requireSupportDownloadConfig(env)
        let loaded: CliDb
        if (dependencies.loadDb) loaded = await dependencies.loadDb()
        else {
          const dsn = env.DATABASE_URL
          const { PrismaClient } = await import('@prisma/client')
          requireSupportDownloadConfig(env)
          loaded = new PrismaClient({ datasources: { db: { url: dsn } }, log: [] }) as unknown as CliDb
        }
        // Un import/carga tardío no puede dejar un cliente vivo después del deadline del ejecutor.
        if (cleanupRequested) { await loaded.$disconnect(); throw new Error('M18_TEST_CLI_CLOSED') }
        client = loaded
        return client
      },
    })
  } catch { failed = true }
  finally {
    cleanupRequested = true
    try { await client?.$disconnect() } catch { failed = true }
  }
  if (failed || !result) { print('M18 TEST: EXECUTION_OR_CLEANUP_FAILED', true); return 1 }
  // Sólo campos acotados del ejecutor propio. Nunca DSN, auth, errores raw, respuestas Graph ni JSON DB.
  print(JSON.stringify({ mode: 'TEST', scenario: result.scenario, ok: false,
    scenarioPassed: result.scenarioPassed, processedRows: result.checkId ? 5 : 0,
    mailStatus: result.mailStatus, ...(result.errorCode ? { errorCode: result.errorCode } : {}) }))
  return result.errorCode ? 1 : result.scenarioPassed && result.mailStatus === 'SENT' ? 0 : 2
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runSupportDownloadOperatorTestCli().then(code => { process.exitCode = code }).catch(() => {
    console.error('M18 TEST: EXECUTION_FAILED'); process.exitCode = 1
  })
}
