import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/** OFFLINE ONLY: no pg/Prisma, process env, .env, connection, DDL execution or file writes.
 * Run: node_modules/.bin/tsx scripts/verify-rentabilidad-pr25-production-sql-local.ts
 * --plan => JSON instructions, --preflight-sql => read-only catalog/source receipt SQL,
 * --new-catalog-sql => byte-identical post-forward receipt query executed by rollback.
 * Parent owns real local tests. An actual restoration DDL failure is STOP, no retry.
 */
export const DIRECTORY = 'prisma/migrations/20261214_161500_area3_pr25_bundle_production';
export const TABLES = ['rentabilidad_reconciliation_events', 'rentabilidad_pr25_panel_context', 'rentabilidad_runtime_presentations'] as const;
export const FUNCTIONS = [
  'rentabilidad_reconciliation_text_valid(jsonb,integer)',
  'rentabilidad_reconciliation_shared_valid(jsonb,text)',
  'rentabilidad_reconciliation_target_valid(jsonb,text)',
  'rentabilidad_reconciliation_signature_valid(jsonb,text)',
  'rentabilidad_reconciliation_append_only()',
  'rentabilidad_pr25_panel_context_append_only()',
  'rentabilidad_runtime_append_only()',
] as const;
export const TRIGGERS = [
  ['rentabilidad_reconciliation_events', 'rentabilidad_reconciliation_no_mutation', 31, FUNCTIONS[4]],
  ['rentabilidad_reconciliation_events', 'rentabilidad_reconciliation_no_truncate', 34, FUNCTIONS[4]],
  ['rentabilidad_pr25_panel_context', 'rentabilidad_pr25_panel_context_no_mutation', 31, FUNCTIONS[5]],
  ['rentabilidad_pr25_panel_context', 'rentabilidad_pr25_panel_context_no_truncate', 34, FUNCTIONS[5]],
  ['rentabilidad_runtime_presentations', 'rentabilidad_runtime_immutable', 31, FUNCTIONS[6]],
  ['rentabilidad_runtime_presentations', 'rentabilidad_runtime_no_truncate', 34, FUNCTIONS[6]],
] as const;
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const canonical = (o: Record<string, string>) => JSON.stringify(o, Object.keys(o).sort());
export const SCHEMA = 'PR25_RUNTIME_PRESENTATION_PRODUCTION_V1';
export const SCOPE = sha(canonical({ environment: 'PRODUCTION', audience: 'SUPER_ADMIN', schema: SCHEMA }));
const PORT_LITERAL = "current_setting('port')::integer IS DISTINCT FROM 5432";

/** Parent-only in-memory wrapper. Proof MUST come from live local socket identity,
 * not a fabricated descriptor. Canonical executable Production SQL stays unchanged.
 * Reject TCP, default env/DSNs and any unknown port-guard spelling. */
export function adaptForLocalSocketOnly(sql: string, proof: {
  database: string; currentUser: string; sessionUser: string; serverPort: number;
  serverAddress: null; socketDirectory: string; clientPort: number;
}) {
  assert.equal(proof.database, 'railway'); assert.equal(proof.currentUser, 'postgres');
  assert.equal(proof.sessionUser, 'postgres'); assert.equal(proof.serverPort, 5545);
  assert.equal(proof.clientPort, 5545); assert.equal(proof.serverAddress, null);
  assert.match(proof.socketDirectory, /^\//);
  const count = sql.split(PORT_LITERAL).length - 1;
  assert(count >= 1, 'Exact Production port literal required');
  const otherPortChecks = [...sql.matchAll(/current_setting\('port'\)/g)].length;
  assert.equal(count, otherPortChecks, 'Unknown port guard, STOP');
  return sql.replaceAll(PORT_LITERAL, "current_setting('port')::integer IS DISTINCT FROM 5545");
}
// No caller invokes the wrapper or connects to any database in this script.

/** One literal is the contract, not two independently maintained SQL queries.
 * The SQL dollar-quoted string passed to EXECUTE is returned WITHOUT trimming,
 * replacing INTO/AS, normalizing whitespace, or adding comments. Do not reuse
 * an old whole-pg_class-row receipt: VACUUM/ANALYZE must not produce DDL drift. */
export function extractNewCatalogSql(down: string) {
  const tag = '$pr25_catalog_receipt$';
  const chunks = down.split(tag);
  assert.equal(chunks.length, 3, 'Exactly one catalog SQL literal required');
  assert(chunks[0].endsWith('EXECUTE '), 'Catalog literal must be executed by down');
  assert(chunks[2].startsWith(' INTO catalog_hash;'), 'Down must use this literal receipt');
  assert(chunks[1].startsWith('\nWITH new_tables AS ('));
  assert(chunks[1].endsWith(' AS catalog_hash FROM objects;\n'));
  return chunks[1];
}
export const newCatalogSql = extractNewCatalogSql(readFileSync(resolve(DIRECTORY, 'rollback.sql'), 'utf8'));
export const CATALOG_CONTRACT = 'PR25_STABLE_DDL_CATALOG_V2';
export const INITIAL_INCOME_GUCS = {
  authorized: 'rentabilidad.pr25_rollback_initial_income_authorized',
  hash: 'rentabilidad.pr25_rollback_initial_income_hash',
} as const;

const target = TABLES.map(t => `'${t}'`).join(',');
const names = FUNCTIONS.map(f => `'${f.split('(')[0]}'`).join(',');
export const preflightSql = `-- READ ONLY receipt. Operator must validate external endpoint BEFORE connection.
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SELECT current_database() AS db,current_user AS usr,session_user AS session_usr,
  current_setting('port') AS port,inet_server_addr() AS server_addr,
  current_setting('transaction_read_only') AS ro,current_setting('session_replication_role') AS replication LIMIT 1;
SELECT id,activo,rol::text AS role FROM public.usuarios_admin WHERE id=3 LIMIT 1;
-- Must yield ZERO rows, including every function overload, type and index collision.
SELECT c.relname,c.relkind,pg_get_userbyid(c.relowner) AS owner,c.relacl FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname='public' AND (c.relname=ANY(ARRAY[${target}]) OR c.relname LIKE 'rentabilidad_reconciliation%'
    OR c.relname LIKE 'rentabilidad_pr25_panel_context%' OR c.relname LIKE 'rentabilidad_runtime%') ORDER BY c.relname LIMIT 100;
SELECT p.oid::regprocedure::text AS signature,pg_get_userbyid(p.proowner) AS owner,p.proacl,pg_get_functiondef(p.oid) AS definition
  FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname=ANY(ARRAY[${names}])
  ORDER BY signature LIMIT 100;
SELECT t.typname,t.typtype,pg_get_userbyid(t.typowner) AS owner FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace
  WHERE n.nspname='public' AND t.typname=ANY(ARRAY[${target}]) ORDER BY t.typname LIMIT 100;
-- Capture exact native preimages incl. owner, ACL, attributes, triggers and constraints.
SELECT p.oid::regprocedure::text AS signature,pg_get_functiondef(p.oid) AS definition,row_to_json(p) AS attributes
  FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public'
  AND (p.proname LIKE 'rentabilidad%' OR p.proname LIKE 'guard_rentabilidad%') ORDER BY signature LIMIT 1000;
SELECT t.tgrelid::regclass::text AS table_name,t.tgname,pg_get_triggerdef(t.oid,true) AS definition,row_to_json(t) AS attributes
  FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname='public' AND NOT t.tgisinternal ORDER BY table_name,t.tgname LIMIT 10000;
SELECT c.relname,pg_get_userbyid(c.relowner) AS owner,c.relacl,c.relrowsecurity,c.relforcerowsecurity
  FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='r'
  ORDER BY c.relname LIMIT 1000;
SELECT d.defaclrole::regrole::text AS owner,d.defaclnamespace::regnamespace::text AS namespace,d.defaclobjtype,d.defaclacl
  FROM pg_default_acl d ORDER BY owner,namespace,d.defaclobjtype LIMIT 1000;
COMMIT;
-- All row counts must be below LIMIT or paginate; never infer complete catalog from truncation.
-- Hash all preexisting source/book, revisions/lines/snapshots/publications, native DETAIL/SUMMARY,
-- installations, bank evidence, users and sessions in a SEPARATE RR/RO receipt.
-- Fingerprint query template (only fixed reviewed identifiers substituted):
-- SELECT count(*)::text AS rows,md5(coalesce(string_agg(row_text,'' ORDER BY row_text COLLATE "C"),'')) AS fingerprint
-- FROM (SELECT row_to_json(r)::text AS row_text FROM public.<reviewed_table> r) s LIMIT 1;
-- The source receipt and native pg_get_functiondef/pg_get_triggerdef/owner/ACL/constraint
-- hashes must be identical after forward ROLLBACK and forward COMMIT/down COMMIT.
`;

export const plan = {
  status: 'DESIGN_ONLY_NOT_EXECUTED', base: '3a560a3cd72ce8ac5ab12c21383fb7c1a82f8ad5',
  forward: `${DIRECTORY}/migration.sql`, down: `${DIRECTORY}/rollback.sql`,
  objects: { tables: TABLES, functions: FUNCTIONS, triggers: TRIGGERS, explicitIndex: 'rentabilidad_reconciliation_provider_idx' },
  runtime: { schema: SCHEMA, scope: SCOPE, publication: ['publication_id', 'publication_version', 'publication_hash'],
    effectiveReportSnapshot: ['snapshot_id', 'snapshot_version', 'snapshot_hash'],
    globalPublicationNotEffectiveSnapshot: true,
    summarySchema: 'io-production-fast-summary-pr25-v1',
    summaryScope: 'e2e8e6aa7bbc00c61f52e1d988ea4a7b0196c08bd8eeb075103de94b1eb920b2',
    hashReceipts: ['runtime_coverage_validated=12', 'validated_source_hash', 'validated_summary_hash', 'validated_report_hash'],
    validation: 'Adapter revalidates 12 ordered Production period heads, current global publication/revision/native bases, separate context/events pins and approved annual evidence under native fence; sourceHash is canonicalJson SHA256 over actual source descriptor. summary/report hashes cover the exact stored payload, not bytes of staging. SQL compares per-row validated receipt, not cryptographic authentication.' },
  commonGucsPrefix: 'rentabilidad.pr25_',
  commonGucs: { actor_id: '3', principal_id: '3', is_impersonating: 'false', global_read_only: 'false',
    finance_deployment_read_only: 'false', io_production_read_only: 'false', external_actions_disabled: 'true', write_authorized: 'yes' },
  forwardGucs: { ddl_authorized: 'yes', preflight_catalog_reviewed: 'yes' },
  eventGucs: ['validated_payload_hash', 'validated_request_hash', 'validated_request_id'],
  contextGucs: ['context_income_only_authorized=yes', 'context_executor=actual payload executor (Manus if approved)', 'validated_payload_hash'],
  context: '2026 only, head+1/previous_hash CAS, income null or SAFE_ONLY_V2 with full contractCoverage including complete:false metadata; root sourceManifest/lines/groups empty. No invoice IDs fabricated; census/line semantics and real Production manifest validated by parent.',
  downGucs: ['rollback_old_restored=full base SHA', 'rollback_publishers_stopped=yes', 'rollback_all_objects_were_new=yes',
    'rollback_authorized=yes', 'rollback_expected_catalog_hash=actual --new-catalog-sql stable V2 receipt',
    'rollback_context_exported_sha256=actual export SHA if nonempty',
    'rollback_initial_income_authorized=yes ONLY for the independently revalidated own initial derived approval',
    'rollback_initial_income_hash=actual sourceHash(stored initial payload), lowercase SHA256, exact equality'],
  catalogReceipt: { contract: CATALOG_CONTRACT, querySha256: sha(newCatalogSql), byteIdenticalDownQuery: true,
    actualDatabaseCatalogHash: 'NOT_COMPUTED_OFFLINE: parent must capture actual query result after forward COMMIT',
    stability: 'Explicit DDL fields/definitions/owners/ACL/options/comments/security; no whole catalog rows or heap statistics/freeze/visibility/file counters. Previous receipts are invalid; never bypass a mismatch.' },
  initialDerivedIncomeException: {
    gucs: INITIAL_INCOME_GUCS, expectedDraftPayloadSha256: '8d80d874f409942e64711fe3d4f2800158a94758bb7f7a034a58e33614dadc0b',
    draftIsNotAuthorizationOrAutomaticGuc: true,
    parentPrerequisites: 'Revalidate own Production manifest and original source/census; recompute canonical reader sourceHash(actual stored payload), compare independently to approved draft, export real context and SHA256 that export. Only then SET LOCAL the two GUCs. SQL does not authenticate source provenance or recalculate canonical JSON SHA256.',
    exactRow: 'Only one context in the whole table: year=2026, version=1, previous_hash=NULL, actor_id=3, schema/year correct, root sourceManifest/lines/groups=[], income SAFE_ONLY_V2 with nonempty contractCoverage; source_hash exactly equals the explicitly authorized lowercase SHA256 GUC.',
    preservation: 'Derived initial approval only, never assignment/source changes; original census/source untouched. ANY event/shared decision, second/compensatory version or changed initial payload/hash aborts. Future legitimate human data survive.',
  },
  rollbackProcedure: 'After real forward COMMIT restore old code and stop publishers, then stable exact-object receipt, three ACCESS EXCLUSIVE locks, ledger-empty gate and actual context export/preservation before any DROP. Only empty context or a single initial neutral/strictly approved derived income row is removable. All other income/history/human events abort; no CASCADE.',
  stages: [
    '0 Offline script + PostgreSQL grammar/PLpgSQL dry inspection only. No restoration DDL until parent validates source/owner/trigger preflight.',
    '1 Live socket-only 5545 identity in parent wrapper. Unadapted Production SQL must reject 5545 with 55000. Never OR local into production guard.',
    '2 Forward BEGIN READ COMMITTED READ WRITE + reviewed DDL GUCs; verify 3/7/6, owners, invoker/search_path, REVOKE/ACL, exact triggers A/31/34; ROLLBACK; compare baseline hashes.',
    '3 Negative cases separately reviewed before restoration execution: savepoint/rollback each expected SQLSTATE; always stop on unexpected success/failure. Do not catch-and-retry actual restoration DDL failures.',
    '4 Real forward COMMIT on local restoration, new-catalog receipt; no source/native writes. Exercise only newly created namespaces; leave ledger empty for down success case.',
    '5 Real down COMMIT under explicit guards; compare full preexisting source/book/native/catalog hashes to baseline and all 3/7/6 absent. Down-negative cases roll back and preserve rows.',
  ],
  negatives: [
    ['wrong database/user/session user/internal port', '55000 identity; unchanged source hashes'],
    ['read-only or replica role', '55000 (25006 possible for attempted write in RO); ALWAYS triggers reject replica; never disable native triggers'],
    ['actor!=3, inactive/not SUPER_ADMIN, missing principal, impersonation, global readonly flags, missing approval', '42501; actor fixture changes never touch restoration users'],
    ['preexisting table/type/index/function overload or wrong native owner/trigger/function body', '55000 preflight; no CREATE OR REPLACE; capture full actual catalog'],
    ['TRUNCATE all 3 tables even empty', '55000 statement trigger'],
    ['UPDATE/DELETE populated new rows', '55000 row trigger; empty UPDATE/DELETE do not invoke row triggers and mutate nothing'],
    ['events version gap/old previousHash, context version gap/old previous_hash', '23514 CAS under advisory fence'],
    ['wrong source/request hash, requestId/payload mismatch, missing hash receipt', '23514; syntax plus actual canonical adapter validation'],
    ['event duplicate requestId same input/actor', 'Application returns idempotent old row before INSERT; direct repeated INSERT rejected by CAS/UNIQUE; cross actor/input replay rejects'],
    ['shared invalid ZOOM/unknown keys/empty recipients/duplicate clients/groups/contracts/provenance/multiclient without group', 'helper=false; event target 23514; positive CLOUD_101/ACENS/GOOGLE_WORKSPACE shape passes, real membership still adapter validated'],
    ['context nonempty sourceManifest/lines/groups or SAFE_ONLY_V2/coverage missing', '23514; complete:false entries remain allowed; complete:true requires equal nonempty unique reference sets'],
    ['context invoice business IDs including spaces/slashes', 'do not coerce to integers; parent verifies original line shape and own manifest'],
    ['runtime staging scope/schema, bad global publication/revision/effective report head', '23514; global publication ID may legitimately differ from all monthly effective snapshot IDs'],
    ['runtime fewer/misordered 12 heads, wrong context/event pin/annual source, wrong summary/report canonical hash', 'adapter rejects before SQL; missing per-row receipt 23514'],
    ['runtime replay same stored content with ON CONFLICT DO NOTHING', 'No second row; changed content same PK 23514 conflict; reader validates stored hashes every hit'],
    ['down missing old-code/stopped/newobjects/export/catalog receipt', '55000, no DROP'],
    ['down nonempty human ledger including inactive/historical shared', '55000 PR25_ROLLBACK_LEDGER_NOT_EMPTY under exclusive lock; preserve ledger'],
    ['down two contexts including neutral compensation or any historical income', '55000 PR25_ROLLBACK_CONTEXT_HISTORY_PRESERVE; retain namespace'],
    ['down single changed year/version/previous_hash/actor/root arrays', '55000 PR25_ROLLBACK_LEGITIMATE_INCOME_PRESERVE; retain namespace'],
    ['down initial income missing/no authorization, missing/invalid/different expected hash, wrong policy or missing/empty coverage', '55000 PR25_ROLLBACK_LEGITIMATE_INCOME_PRESERVE; retain namespace'],
    ['down initial derived approval with independently revalidated own source/payload, exact expected SHA256, both GUCs and real export; ledger empty', 'Only narrowly eligible success; source/census/native baseline hashes must remain identical'],
    ['VACUUM/ANALYZE without DDL drift after post-forward receipt', 'Stable V2 catalog hash unchanged; no statistics/visibility/freeze attributes in query'],
    ['ALTER owner/ACL/security/options/comments/default/constraint/index/trigger/function definition', '55000 PR25_ROLLBACK_CATALOG_RECEIPT_MISMATCH; no DROP; drift guards unchanged'],
    ['forward COMMIT then down COMMIT', 'actual equality of baseline preexisting catalog + source hashes required, not a successful fake receipt'],
  ],
};

function verify() {
  const forward = readFileSync(resolve(DIRECTORY, 'migration.sql'), 'utf8');
  const down = readFileSync(resolve(DIRECTORY, 'rollback.sql'), 'utf8');
  // Do not strip function bodies: catalog checks must see exact invoker definitions.
  const uncomment = (s: string) => s.replace(/--[^\n]*/g, '');
  const f = uncomment(forward), d = uncomment(down);
  const tables = [...f.matchAll(/CREATE TABLE public\.(\w+)/g)].map(m => m[1]);
  const funcs = [...f.matchAll(/CREATE FUNCTION public\.(\w+)/g)].map(m => m[1]);
  const triggers = [...f.matchAll(/CREATE TRIGGER (\w+)/g)].map(m => m[1]);
  assert.deepEqual(tables, [...TABLES]); assert.deepEqual(funcs.sort(), FUNCTIONS.map(x => x.split('(')[0]).sort());
  assert.deepEqual(triggers.sort(), TRIGGERS.map(x => x[1]).sort());
  assert.equal((f.match(/ENABLE ALWAYS TRIGGER/g) ?? []).length, 6);
  assert.equal((f.match(/SECURITY INVOKER/g) ?? []).length, 7);
  assert.equal((f.match(/SET search_path=pg_catalog,public/g) ?? []).length, 7);
  assert.equal((f.match(/CREATE INDEX/g) ?? []).length, 1);
  assert.equal((f.match(/CREATE OR REPLACE|SECURITY DEFINER|\bGRANT\b|\bCASCADE\b|DROP TABLE|DROP FUNCTION/gi) ?? []).length, 0);
  assert.equal((f.match(/INSERT INTO\s+public\.(?!rentabilidad_)/g) ?? []).length, 0);
  assert.equal((f.match(/\b(?:UPDATE|DELETE FROM|TRUNCATE TABLE)\s+public\./g) ?? []).length, 0);
  assert(!f.includes('io_staging_finanzas')); assert(!f.includes('stage-business-blocks-material-get-v1'));
  assert(f.includes(SCHEMA) && f.includes(SCOPE));
  assert(f.includes("(seen.summary - ARRAY['preparedAt','projectionHash']) IS DISTINCT FROM (NEW.summary - ARRAY['preparedAt','projectionHash'])"), 'Replay may ignore only preparation timestamp and its derived hash');
  assert(f.includes('seen.report_hash IS DISTINCT FROM NEW.report_hash') && f.includes('seen.report IS DISTINCT FROM NEW.report'), 'Replay report/hash must remain exact');
  assert(!f.includes('seen.summary_hash IS DISTINCT FROM NEW.summary_hash'), 'Timestamp-only summary replay must preserve existing row');
  assert.equal((d.match(/DROP TABLE public\./g) ?? []).length, 3);
  assert.equal((d.match(/DROP FUNCTION public\./g) ?? []).length, 7);
  assert.equal((d.match(/\bCASCADE\b|DROP\s+(?:TABLE|FUNCTION)\s+IF\s+EXISTS/gi) ?? []).length, 0);
  assert(d.indexOf('PR25_ROLLBACK_CONTEXT_EXPORT_REQUIRED') < d.indexOf('DROP TABLE'));
  assert(d.indexOf('PR25_ROLLBACK_LEDGER_NOT_EMPTY') < d.indexOf('DROP TABLE'));
  assert(d.indexOf('PR25_ROLLBACK_CATALOG_RECEIPT_MISMATCH') < d.indexOf('PR25_ROLLBACK_LEDGER_NOT_EMPTY'));
  assert(d.indexOf('PR25_ROLLBACK_CONTEXT_HISTORY_PRESERVE') < d.indexOf('DROP TABLE'));
  assert(d.indexOf('PR25_ROLLBACK_LEGITIMATE_INCOME_PRESERVE') < d.indexOf('DROP TABLE'));
  assert.equal(extractNewCatalogSql(down), newCatalogSql, 'Down and newCatalogSql must be byte-identical');
  assert(!/row_to_json\s*\(/i.test(newCatalogSql), 'Whole catalog rows reintroduce unstable counters');
  assert(!/\b(?:relpages|reltuples|relallvisible|relallfrozen|relfrozenxid|relminmxid|relfilenode|indcheckxmin)\b/i.test(newCatalogSql));
  for (const field of ['c.relname', 'c.relkind', 'c.relowner', 'c.relacl', 'c.relrowsecurity', 'c.relforcerowsecurity',
    'c.reloptions', 'a.attnum', 'a.atttypid', 'a.attnotnull', 'a.attacl', 'a.attoptions', 'pg_get_expr',
    'pg_get_constraintdef', 'pg_get_indexdef', 'pg_get_triggerdef', 't.tgenabled', 'pg_get_functiondef',
    'p.proowner', 'p.proacl', 'p.prosecdef', 'p.proconfig', 'obj_description', 'col_description', 'pg_policy']) {
    assert(newCatalogSql.includes(field), `Stable catalog drift guard missing: ${field}`);
  }
  assert(d.includes("IF EXISTS(SELECT 1 FROM public.rentabilidad_reconciliation_events LIMIT 1)"));
  assert(d.includes('(SELECT count(*) FROM public.rentabilidad_pr25_panel_context)<>1'));
  for (const guard of ["initial_context.year::text IS DISTINCT FROM '2026'", 'initial_context.version IS DISTINCT FROM 1',
    'initial_context.previous_hash IS NOT NULL', 'initial_context.actor_id IS DISTINCT FROM 3',
    "initial_context.payload->'sourceManifest' IS DISTINCT FROM '[]'::jsonb",
    "initial_context.payload->'lines' IS DISTINCT FROM '[]'::jsonb", "initial_context.payload->'groups' IS DISTINCT FROM '[]'::jsonb",
    `current_setting('${INITIAL_INCOME_GUCS.authorized}',true) IS DISTINCT FROM 'yes'`,
    `current_setting('${INITIAL_INCOME_GUCS.hash}',true)`, "initial_income_hash !~ '^[a-f0-9]{64}$'",
    'initial_context.source_hash IS DISTINCT FROM initial_income_hash',
    "jsonb_typeof(initial_context.payload->'income') IS DISTINCT FROM 'object'",
    "initial_context.payload#>>'{income,matchingPolicy}' IS DISTINCT FROM 'SAFE_ONLY_V2'",
    "jsonb_typeof(initial_context.payload#>'{income,contractCoverage}') IS DISTINCT FROM 'array'",
    "jsonb_array_length(initial_context.payload#>'{income,contractCoverage}')=0",
    "current_setting('rentabilidad.pr25_rollback_context_exported_sha256',true) !~ '^[a-f0-9]{64}$'"]) {
    assert(d.includes(guard), `Strict rollback guard missing: ${guard}`);
  }
  assert(!/[a-f0-9]{64}/i.test(d), 'Approved income SHA256 must be supplied by caller, never hardcoded in SQL');
  assert.equal((d.match(/\b(?:INSERT INTO|UPDATE|DELETE FROM|TRUNCATE TABLE)\s+public\./gi) ?? []).length, 0);
  for (const t of TABLES) assert(d.includes(`LOCK TABLE public.${t} IN ACCESS EXCLUSIVE MODE`));
  const funcsOrder = Object.fromEntries(FUNCTIONS.map(x => [x.split('(')[0], f.indexOf(`CREATE FUNCTION public.${x.split('(')[0]}`)]));
  assert(funcsOrder.rentabilidad_reconciliation_shared_valid < funcsOrder.rentabilidad_reconciliation_target_valid);
  console.log(JSON.stringify({ status: 'OFFLINE_STATIC_CHECKS_PASSED', databaseTests: 'NOT_EXECUTED',
    sqlGrammarAndPlpgsqlCompilation: 'REQUIRES_PARENT_DRY_CHECK', objects: { tables: 3, functions: 7, triggers: 6 },
    files: { [`${DIRECTORY}/migration.sql`]: sha(forward), [`${DIRECTORY}/rollback.sql`]: sha(down),
      'scripts/verify-rentabilidad-pr25-production-sql-local.ts': sha(readFileSync(resolve('scripts/verify-rentabilidad-pr25-production-sql-local.ts'), 'utf8')) },
    catalog: { contract: CATALOG_CONTRACT, sqlSha256: sha(newCatalogSql), byteIdenticalDownQuery: true, actualDatabaseCatalogHash: 'NOT_COMPUTED_OFFLINE' },
    initialIncomeGucs: INITIAL_INCOME_GUCS, schema: SCHEMA, scope: SCOPE }, null, 2));
}

if (process.argv.includes('--preflight-sql')) console.log(preflightSql);
else if (process.argv.includes('--plan')) console.log(JSON.stringify(plan, null, 2));
else if (process.argv.includes('--new-catalog-sql')) process.stdout.write(newCatalogSql);
else verify();
