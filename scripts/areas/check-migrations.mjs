#!/usr/bin/env node
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { ROOT } from './run-batteries.mjs';

export function migrationNameValid(name) { return /^\d{8}(?:_\d{6})?_area[1-9]_[a-z0-9]+(?:_[a-z0-9]+)*$/.test(name); }
// Excepción única autorizada por Víctor ("Sí"), transmitida por Claude el 29/11/2026.
// Registro: config/areas.json + docs/areas/20261129-excepcion-crm-empresa.md.
// El hash íntegro congela toda la migración: ni otros DROP ni SQL añadido se admiten.
export const CRM_EMPRESA_EXCEPTION = Object.freeze({
  name: '20261206_area1_crm_actividades_empresa',
  sha256: '421351e0d933661356f8be1ad68ee985268f5a26e540f4a4bbfdc9634582897e',
  statements: Object.freeze([
    'ALTER TABLE "crm_actividades" ALTER COLUMN "contacto_id" DROP NOT NULL;',
    'ALTER TABLE "crm_tareas" ALTER COLUMN "contacto_id" DROP NOT NULL;',
  ]),
});
export function additiveSqlCheck(sql, migrationName) {
  let text = sql.replace(/\/\*[\s\S]*?\*\//g, '').replace(/--[^\n]*/g, '');
  if (migrationName === CRM_EMPRESA_EXCEPTION.name) {
    if (createHash('sha256').update(sql).digest('hex') !== CRM_EMPRESA_EXCEPTION.sha256) return false;
    for (const statement of CRM_EMPRESA_EXCEPTION.statements) {
      if (text.split(statement).length !== 2) return false;
      text = text.replace(statement, '');
    }
  }
  // Preserve staging's conservative executable-SQL check. BEFORE TRUNCATE
  // is a trigger declaration, not execution; no destructive SQL is allowed.
  const destructive = /\b(?:DROP\b|TRUNCATE(?:\s+TABLE)?\s+(?!ON\b)(?:ONLY\s+)?[\w".]+|DELETE\s+FROM|UPDATE\s+[\w".]|RENAME\s+(?:TO|COLUMN)|ALTER\s+COLUMN\s+\w+\s+TYPE)\b/i;
  return !destructive.test(text);
}
export function main() {
  const baseline = JSON.parse(readFileSync(join(ROOT, 'config/migration-baseline.json'), 'utf8'));
  const dir = join(ROOT, 'prisma/migrations'), results = [];
  for (const entry of readdirSync(dir, { withFileTypes: true }).filter(x => x.isDirectory())) {
    const file = join(dir, entry.name, 'migration.sql');
    if (!existsSync(file)) { results.push({ name: entry.name, ok: false, reason: 'MIGRATION_SQL_REQUIRED' }); continue; }
    const sql = readFileSync(file, 'utf8'), hash = createHash('sha256').update(sql).digest('hex');
    if (baseline.migrations[entry.name]) results.push({ name: entry.name, ok: baseline.migrations[entry.name].includes(hash), reason: 'LEGACY_MIGRATION_IMMUTABLE' });
    else results.push({ name: entry.name, ok: migrationNameValid(entry.name) && additiveSqlCheck(sql, entry.name), reason: 'NEW_MIGRATION_REQUIRES_AREA_PREFIX_AND_ADDITIVE_SQL' });
  }
  const failures = results.filter(x => !x.ok);
  console.log(JSON.stringify({ ok: !failures.length, failures, checked: results.length, sqlApplied: false, notice: 'Comprobación lexical; requiere además revisión y ensayo SQL reversible.' }));
  return failures.length ? 1 : 0;
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main();
