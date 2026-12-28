#!/usr/bin/env node
'use strict';
// Cliente del backend, no scheduler instalado. Reutiliza el secreto Stage existente.
const HOST = 'https://staging.internetoperadores.com';
const PATH = '/api/cron/soporte-remoto-check';
async function main() {
  const secret = process.env.RENTABILIDAD_STAGING_CRON_SECRET;
  if (process.env.RENTABILIDAD_SCHEDULER_TARGET !== 'staging' || !secret || secret.length < 16 || /[\r\n]/.test(secret)) {
    console.error('M18: STAGING_ENV_REQUIRED'); process.exitCode = 1; return;
  }
  const response = await fetch(HOST + PATH, {
    method: 'GET', redirect: 'manual',
    headers: { Authorization: `Bearer ${secret}`, Accept: 'application/json' },
    signal: AbortSignal.timeout(75_000),
  });
  if (response.status !== 200 || !response.headers.get('content-type')?.startsWith('application/json')) {
    console.error(`M18: CHECK_HTTP_${Number.isInteger(response.status) ? response.status : 0}`); process.exitCode = 1; return;
  }
  const text = await response.text();
  if (Buffer.byteLength(text) > 32 * 1024) throw new Error();
  const data = JSON.parse(text);
  if (typeof data.ok !== 'boolean') throw new Error();
  const mail = ['NOT_NEEDED', 'SENT', 'FAILED', 'UNCERTAIN', 'PENDING', 'DEDUPLICATED'].includes(data.mailStatus) ? data.mailStatus : 'UNKNOWN';
  console.log(JSON.stringify({ monitor: 'support-downloads', target: 'staging', ok: data.ok, mailStatus: mail }));
  if (!data.ok || ['FAILED', 'UNCERTAIN', 'UNKNOWN', 'PENDING'].includes(mail)) process.exitCode = 2;
}
main().catch(() => { console.error('M18: CHECK_FAILED'); process.exitCode = 1; });
