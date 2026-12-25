#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { resolve, dirname, isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { stagingOrigin, loadProfile } from './safety.mjs';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
function git(args) {
  const result = spawnSync('git', args, { cwd: ROOT, encoding: 'utf8', timeout: 30000 });
  if (result.status !== 0) throw Error('M14_GIT_NO_VERIFICABLE');
  return result.stdout.trim();
}
export function parseArgs(args) {
  const modeFlag = args.shift();
  if (!['--public', '--synthetic', '--full'].includes(modeFlag)) throw Error('M14_MODO_REQUERIDO');
  let output = resolve(tmpdir(), `io-m14-${Date.now()}`);
  if (args.length) {
    if (args.length !== 2 || args[0] !== '--output' || !isAbsolute(args[1])) throw Error('M14_ARGUMENTOS_INVALIDOS');
    output = resolve(args[1]);
  }
  if (output === ROOT || output.startsWith(ROOT + '/')) throw Error('M14_INFORMES_FUERA_REPO');
  return { mode: modeFlag.slice(2), output };
}
function blocked(output, mode, commit, code) {
  const report = { schema: 'io.m14.e2e-report.v1', mode, commit, capturedAt: new Date().toISOString(), ok: false,
    publishAllowed: false, result: 'blocked', code, total: 0, passed: 0, failed: 0, skipped: 0 };
  writeFileSync(join(output, 'resumen.json'), JSON.stringify(report, null, 2) + '\n', { mode: 0o600 });
  writeFileSync(join(output, 'INFORME-M14.md'), `# M14 · Publicación bloqueada\n\n**Resultado: BLOQUEADO.** Código: ${code}.\n\nModo: ${mode}. Commit: ${commit || 'sin verificar'}.\n\nNo se ha ejecutado la matriz de roles. No equivale a cero fallos ni autoriza producción.\n\nSe necesitan cinco sesiones sintéticas preexistentes y exclusivas de staging, con datos sintéticos y despliegue del mismo SHA. M14 no crea usuarios, no inicia sesión, no accede a Azure ni busca secretos. Las pruebas públicas y las locales no sustituyen esta comprobación.\n`, { mode: 0o600 });
  console.log(JSON.stringify({ ...report, reportFile: join(output, 'INFORME-M14.md') }));
}
export function main(argv = process.argv.slice(2)) {
  const { mode, output } = parseArgs([...argv]);
  mkdirSync(output, { recursive: true, mode: 0o700 });
  let commit = null;
  try {
    stagingOrigin(process.env.M14_BASE_URL);
    commit = git(['rev-parse', 'HEAD']);
    if (mode === 'full') {
      loadProfile(process.env.M14_PROFILE_FILE, ROOT);
      if (git(['branch', '--show-current']) !== 'staging' || git(['status', '--porcelain'])) throw Error('M14_STAGING_LIMPIO_REQUERIDO');
      if (process.env.M14_DEPLOYED_SHA !== commit) throw Error('M14_SHA_DESPLEGADO_NO_ACREDITADO');
      if (git(['ls-remote', 'origin', 'refs/heads/staging']).split(/\s/)[0] !== commit) throw Error('M14_STAGING_HA_CAMBIADO');
    }
    // Child deliberately does not inherit DB URLs, Azure, credentials or deployment secrets.
    const env = { PATH: process.env.PATH || '', HOME: process.env.HOME || '', LANG: 'C.UTF-8', TZ: 'Europe/Madrid',
      M14_MODE: mode, M14_BASE_URL: stagingOrigin(process.env.M14_BASE_URL), M14_ARTIFACT_DIR: output, M14_COMMIT: commit,
      ...(mode === 'full' ? { M14_PROFILE_FILE: process.env.M14_PROFILE_FILE } : {}),
      ...(process.env.CI ? { CI: 'true' } : {}),
      ...(process.env.GITHUB_STEP_SUMMARY ? { GITHUB_STEP_SUMMARY: process.env.GITHUB_STEP_SUMMARY } : {}),
      ...(process.env.PLAYWRIGHT_BROWSERS_PATH ? { PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH } : {}),
    };
    const result = spawnSync(process.execPath, ['node_modules/@playwright/test/cli.js', 'test', '--config', 'playwright.m14.config.ts'], {
      cwd: ROOT, env, encoding: 'utf8', timeout: 30 * 60 * 1000, maxBuffer: 12 * 1024 * 1024,
    });
    // Logs are useful locally but not uploaded by CI; only sanitized summary + HTML.
    writeFileSync(join(output, 'ejecucion.log'), `${result.stdout || ''}${result.stderr || ''}`, { mode: 0o600 });
    if (!existsSync(join(output, 'resumen.json'))) throw Error('M14_RUNNER_SIN_INFORME');
    const report = JSON.parse(readFileSync(join(output, 'resumen.json'), 'utf8'));
    if (mode === 'full' && git(['ls-remote', 'origin', 'refs/heads/staging']).split(/\s/)[0] !== commit) throw Error('M14_STAGING_HA_CAMBIADO');
    const ok = result.status === 0 && !result.error && report.ok === true && report.skipped === 0 && report.total > 0;
    if (!ok) { report.ok = false; report.publishAllowed = false; }
    writeFileSync(join(output, 'resumen.json'), JSON.stringify(report, null, 2) + '\n', { mode: 0o600 });
    console.log(JSON.stringify({ ok, mode, total: report.total, passed: report.passed, publishAllowed: mode === 'full' && ok, reportFile: join(output, 'INFORME-M14.md') }));
    return ok ? 0 : 1;
  } catch (error) {
    const code = /^M14_[A-Z_]+$/.test(error.message) ? error.message : 'M14_FALLO_CERRADO';
    blocked(output, mode, commit, code);
    return 1;
  }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { process.exitCode = main(); }
  catch { console.log(JSON.stringify({ ok: false, publishAllowed: false, code: 'M14_ARGUMENTOS_INVALIDOS' })); process.exitCode = 1; }
}
