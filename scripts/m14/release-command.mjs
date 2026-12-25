#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { main as runM14, ROOT } from './run.mjs';

// Invoked as an argv inside the existing Areas lock, after its original guard.
if (process.argv[2] !== '--' || process.argv.length < 4) {
  console.error('M14_COMANDO_AUTORIZADO_REQUERIDO');
  process.exitCode = 64;
} else if (runM14(['--full']) !== 0) {
  // A stale receipt, synthetic-only run or missing sessions cannot reach operator argv.
  console.error('M14_PUBLICACION_BLOQUEADA');
  process.exitCode = 1;
} else {
  const argv = process.argv.slice(3);
  const result = spawnSync(argv[0], argv.slice(1), { cwd: ROOT, stdio: 'inherit', shell: false });
  process.exitCode = result.error ? 1 : result.status ?? 1;
}
