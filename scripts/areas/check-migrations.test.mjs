import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { additiveSqlCheck, migrationNameValid, CRM_EMPRESA_EXCEPTION } from './check-migrations.mjs';

test('las migraciones nuevas exigen prefijo areaN', () => {
  assert.equal(migrationNameValid('20261030_area3_g7_readonly_guard'), true);
  assert.equal(migrationNameValid('20261030_g7_readonly_guard'), false);
  assert.equal(migrationNameValid('20261030_area10_fuera'), false);
});

test('el protector CREATE TRIGGER BEFORE TRUNCATE es aditivo y no es un TRUNCATE ejecutado', () => {
  const protector = `
    CREATE FUNCTION area3_proteger_truncate() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'protegido'; END $$;
    CREATE TRIGGER area3_protector BEFORE TRUNCATE ON area3_auditoria
      FOR EACH STATEMENT EXECUTE FUNCTION area3_proteger_truncate();
  `;
  assert.equal(additiveSqlCheck(protector), true);
});

test('TRUNCATE TABLE, TRUNCATE abreviado y DROP reales siguen bloqueados', () => {
  for (const sql of ['TRUNCATE TABLE area3_auditoria;', 'TRUNCATE area3_auditoria;', 'DROP TABLE area3_auditoria;', 'DROP VIEW area3_resumen;', 'DROP TRIGGER area3_protector ON area3_auditoria;']) {
    assert.equal(additiveSqlCheck(sql), false, sql);
  }
});

test('excepción Víctor 29/11: sólo bytes exactos y los dos contacto_id nullable', () => {
  const name = CRM_EMPRESA_EXCEPTION.name;
  const sql = readFileSync(new URL('../../prisma/migrations/' + name + '/migration.sql', import.meta.url), 'utf8');
  assert.equal(migrationNameValid(name), true);
  assert.equal(additiveSqlCheck(sql, name), true);
  assert.equal(additiveSqlCheck(sql), false, 'sin identidad no hay excepción');
  assert.equal(additiveSqlCheck(sql, '20261206_crm_actividades_empresa'), false, 'nombre antiguo cerrado');
  assert.equal(additiveSqlCheck(sql, '20261206_area1_otra'), false, 'no extensible a otra migración');
  for (const destructive of [
    'DROP TABLE crm_actividades;', 'DROP COLUMN empresa_id;',
    'ALTER TABLE "crm_actividades" ALTER COLUMN "otro" DROP NOT NULL;',
    'ALTER TABLE "otra" ALTER COLUMN "contacto_id" DROP NOT NULL;',
    'ALTER TABLE "crm_actividades" DROP CONSTRAINT crm_actividades_destino_check;',
    'DELETE FROM crm_tareas;', 'TRUNCATE crm_tareas;',
  ]) {
    assert.equal(additiveSqlCheck(sql + '\n' + destructive, name), false, destructive);
    assert.equal(additiveSqlCheck(destructive, name), false, 'sólo fragmento no autorizado');
    assert.equal(additiveSqlCheck(destructive, '20261207_area1_nueva'), false);
  }
  for (const statement of CRM_EMPRESA_EXCEPTION.statements) {
    assert.equal(additiveSqlCheck(sql.replace(statement, ''), name), false, 'no quitar una de las dos');
    assert.equal(additiveSqlCheck(sql + '\n' + statement, name), false, 'no duplicar');
  }
  assert.equal(additiveSqlCheck(sql + '\n-- cambio no acreditado', name), false, 'hash integral inmutable');
});
