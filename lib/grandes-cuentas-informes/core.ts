export const MAX_REPORT_BYTES = 8 * 1024 * 1024

export class ReportsError extends Error {
  constructor(message: string, public readonly status = 400) { super(message); this.name = 'ReportsError' }
}

/** Only the already-authorized production and staging deployment identities. No new flags. */
export function assertReportsPdfEnvironment(env: Record<string, string | undefined> = process.env) {
  if (!((env.VERCEL_ENV === 'production' && env.VERCEL_GIT_COMMIT_REF === 'main') ||
        (env.VERCEL_ENV === 'preview' && env.VERCEL_GIT_COMMIT_REF === 'staging'))) {
    throw new ReportsError('El informe de horas no está habilitado en este despliegue.', 403)
  }
}
