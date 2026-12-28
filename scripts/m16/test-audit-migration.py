#!/usr/bin/env python3
"""QA sintética LOCAL de M16; no acredita compatibilidad con Production.

Uso (el padre prepara previamente el cluster vacío y ambas bases):
    python3 scripts/m16/test-audit-migration.py /tmp/m16-audit-qa-XXXX [recibo.json]

Sólo usa psql mediante un socket Unix existente, puerto 55417, usuario postgres.
No inicializa clusters, crea roles, concede privilegios ni usa DSN/TCP. Aplica
la migración Production completa exactamente una vez en la base LOCAL railway.
Los intentos negativos se revierten incluso si una protección está rota. Sólo
las dos filas sintéticas positivas pueden quedar confirmadas. No imprime SQL,
contenido de preguntas/respuestas, stderr de psql ni configuración heredada.
"""

import argparse
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import stat
import subprocess
import sys


PORT = "55417"
SOCKET_PREFIX = "/tmp/m16-audit-qa-"
DATABASE = "railway"
WRONG_DATABASE = "m16_wrong_database"
USER = "postgres"
TABLE = "public.m16_preguntas_auditoria"
SCRIPT_DIRECTORY = Path(__file__).resolve().parent
CONTRACT_PATH = SCRIPT_DIRECTORY / "audit-production-contract.json"
STAGE_PATH = SCRIPT_DIRECTORY / "20261225_m16_auditoria_staging.sql"
PRODUCTION_PATH = SCRIPT_DIRECTORY / "20261228_m16_auditoria_production.sql"
APPEND_ONLY_MESSAGE = "M16 auditoría inmutable: sólo INSERT"
QUESTION_ID = "00000000-0000-4000-8000-000000000001"
RESPONSE_ID = "00000000-0000-4000-8000-000000000002"
REJECTED_ID = "00000000-0000-4000-8000-000000000003"
CONSULTATION_ID = "00000000-0000-4000-8000-000000000100"
OTHER_CONSULTATION_ID = "00000000-0000-4000-8000-000000000101"

EXPECTED_COLUMNS = [
    {"name": "id", "type": "uuid", "nullable": False, "default": None, "primaryKey": True},
    {"name": "consulta_id", "type": "uuid", "nullable": False, "default": None},
    {"name": "actor_id", "type": "integer", "nullable": False, "default": None},
    {"name": "fecha", "type": "timestamp with time zone", "nullable": False, "default": "now()"},
    {"name": "pregunta", "type": "text", "nullable": False, "default": None},
    {"name": "respuesta", "type": "text", "nullable": True, "default": None},
    {"name": "estado", "type": "text", "nullable": False, "default": None},
    {"name": "modo", "type": "text", "nullable": False, "default": None},
    {"name": "fuentes", "type": "jsonb", "nullable": False, "default": "'[]'::jsonb"},
]
EXPECTED_CHECKS = [
    "actor_id > 0",
    "length(pregunta) <= 1000",
    "length(respuesta) <= 16000",
    "estado IN ('PREGUNTA','RESPUESTA','ERROR')",
    "modo IN ('consultas','ia')",
    "jsonb_typeof(fuentes) = 'array'",
]
EXPECTED_INDEXES = [
    {"name": "m16_preguntas_auditoria_pkey", "unique": True, "primary": True,
     "keys": ["id"], "predicate": None},
    {"name": "m16_audit_pregunta_unica", "unique": True, "primary": False,
     "keys": ["consulta_id"], "predicate": "estado = 'PREGUNTA'"},
    {"name": "m16_audit_resultado_unico", "unique": True, "primary": False,
     "keys": ["consulta_id"], "predicate": "estado IN ('RESPUESTA','ERROR')"},
    {"name": "m16_audit_actor_fecha", "unique": False, "primary": False,
     "keys": ["actor_id ASC", "fecha DESC"], "predicate": "estado = 'PREGUNTA'"},
]
EXPECTED_FUNCTION = {
    "name": "public.m16_audit_append_only()", "returns": "trigger", "language": "plpgsql",
    "securityDefiner": False, "body": "BEGIN RAISE EXCEPTION '" + APPEND_ONLY_MESSAGE + "'; END",
    "mustNeverReturnOrMutateInsteadOfRaising": True,
}
EXPECTED_TRIGGERS = [
    {"name": "m16_audit_no_update_delete", "when": "BEFORE", "events": ["UPDATE", "DELETE"],
     "forEach": "ROW", "function": "public.m16_audit_append_only()", "enabledRequired": True},
    {"name": "m16_audit_no_truncate", "when": "BEFORE", "events": ["TRUNCATE"],
     "forEach": "STATEMENT", "function": "public.m16_audit_append_only()", "enabledRequired": True},
]
# pg_get_expr representa IN como = ANY y añade paréntesis/casts text.
CATALOG_CHECKS = {
    "m16_preguntas_auditoria_actor_id_check": ("actor_id > 0", [3]),
    "m16_preguntas_auditoria_pregunta_check": ("length(pregunta) <= 1000", [5]),
    "m16_preguntas_auditoria_respuesta_check": ("length(respuesta) <= 16000", [6]),
    "m16_preguntas_auditoria_estado_check":
        ("estado = ANY (ARRAY['PREGUNTA'::text, 'RESPUESTA'::text, 'ERROR'::text])", [7]),
    "m16_preguntas_auditoria_modo_check":
        ("modo = ANY (ARRAY['consultas'::text, 'ia'::text])", [8]),
    "m16_preguntas_auditoria_fuentes_check": ("jsonb_typeof(fuentes) = 'array'::text", [9]),
}
CATALOG_PREDICATES = {
    "estado = 'PREGUNTA'": "estado = 'PREGUNTA'::text",
    "estado IN ('RESPUESTA','ERROR')": "estado = ANY (ARRAY['RESPUESTA'::text, 'ERROR'::text])",
}


def canonical_expression(expression):
    """Sólo normaliza la representación de estas expresiones fijas, no SQL arbitrario."""
    return re.sub(r"\s+", "", expression.replace("::text", "").replace("(", "").replace(")", ""))


class AuditTest:
    def __init__(self, receipt):
        self.receipt = receipt
        self.checks = 0
        self.guards = []
        self.migration_applications = 0
        self.socket_directory = None
        self.psql = None

    def summary(self, status, failure=None):
        result = {
            "status": status,
            "localSyntheticOnly": True,
            "noProductionCompatibilityClaim": True,
            "executionTarget": "local-unix-socket",
            "checksPassed": self.checks,
            "guardsPassed": len(self.guards),
            "guardResults": self.guards,
            "positiveMigrationApplications": self.migration_applications,
        }
        if status == "passed":
            result["committedSyntheticRows"] = 2
            result["schemaCheckConstraints"] = 6
        if failure is not None:
            result["failedCheck"] = failure
        return result

    def emit(self, status, failure=None):
        payload = json.dumps(self.summary(status, failure), ensure_ascii=True, sort_keys=True) + "\n"
        if self.receipt is not None:
            # Nunca sobrescribe un contrato, una migración ni un recibo previo.
            with self.receipt.open("x", encoding="utf-8") as output:
                output.write(payload)
        print(payload, end="", file=sys.stdout if status == "passed" else sys.stderr)

    def fail(self, label):
        self.emit("failed", label)
        raise SystemExit(1)

    def check(self, condition, label):
        if not condition:
            self.fail(label)
        self.checks += 1

    def keys(self, value, required, label):
        self.check(isinstance(value, dict), label + ":object")
        self.check(set(value) == set(required), label + ":exact-keys")

    def run(self, database, sql, readonly=False):
        self.check(database in (DATABASE, WRONG_DATABASE), "connection:database-allowlist")
        # Entorno construido desde cero: ningún PGHOST/PGSERVICE/DSN/PGOPTIONS,
        # credencial o variable PostgreSQL heredada puede intervenir.
        environment = {
            "PATH": os.environ.get("PATH", os.defpath),
            "LANG": "C", "LC_ALL": "C", "PGCONNECT_TIMEOUT": "5",
            "PGAPPNAME": "m16-audit-local-synthetic-qa", "PGPASSFILE": os.devnull,
        }
        if readonly:
            environment["PGOPTIONS"] = "-c default_transaction_read_only=on"
        command = [
            self.psql, "-X", "-w", "-q", "-A", "-t",
            "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=verbose", "-v", "SHOW_CONTEXT=never",
            "-h", str(self.socket_directory), "-p", PORT, "-U", USER, "-d", database, "-f", "-",
        ]
        try:
            return subprocess.run(
                command, input=sql, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                encoding="utf-8", errors="strict", env=environment,
                cwd=str(self.socket_directory), timeout=30, check=False, shell=False,
            )
        except subprocess.TimeoutExpired:
            # No se imprime la excepción: contiene el comando y puede contener SQL.
            self.fail("psql:timeout")

    def decode(self, result, label):
        try:
            return json.loads(result.stdout)
        except json.JSONDecodeError:
            self.fail(label + ":single-json-result-required")

    def query(self, sql, label, database=DATABASE):
        result = self.run(database, sql)
        self.check(result.returncode == 0, label + ":psql-success")
        return self.decode(result, label)

    def rejected(self, result, state, label, message=None):
        self.check(result.returncode == 3, label + ":psql-on-error-stop-exit-3")
        states = re.findall(r"\bERROR:\s+([0-9A-Z]{5}):", result.stderr)
        self.check(states == [state], label + ":exact-sqlstate-" + state)
        if message is not None:
            self.check(message in result.stderr, label + ":expected-error-marker")

    def count_rows(self, expected, label):
        actual = self.query(
            "SELECT json_build_object('rows', count(*)) FROM " + TABLE + ";", label,
        )
        self.check(actual == {"rows": expected}, label + ":exact-row-count")

    def reject_statement(self, statement, state, label, marker):
        # Aun si el INSERT/UPDATE/DELETE/TRUNCATE pasara por regresión, no COMMIT.
        result = self.run(DATABASE, "BEGIN;\n" + statement + "\nROLLBACK;\n")
        self.count_rows(2, label + ":conserved")
        self.rejected(result, state, label, marker)


def read_contract(test):
    with CONTRACT_PATH.open(encoding="utf-8") as source:
        try:
            contract = json.load(source)
        except json.JSONDecodeError:
            test.fail("contract:valid-json-required")
    test.keys(contract, {
        "table", "columns", "checks", "indexes", "function", "triggers", "publicPrivileges", "runtimeNeeds",
    }, "contract")
    test.check(contract["table"] == TABLE, "contract:table")
    test.check(isinstance(contract["publicPrivileges"], str) and bool(contract["publicPrivileges"].strip()),
               "contract:publicPrivileges")
    for key, expected in (
        ("columns", EXPECTED_COLUMNS), ("checks", EXPECTED_CHECKS),
        ("indexes", EXPECTED_INDEXES), ("function", EXPECTED_FUNCTION),
        ("triggers", EXPECTED_TRIGGERS),
    ):
        # Igualdad completa: una clave ausente, extra o alterada no se tolera.
        test.check(contract[key] == expected, "contract:exact-" + key)
    runtime = contract["runtimeNeeds"]
    test.keys(runtime, {
        "nativeEnvironment", "verifiedDatabase", "verifiedCurrentUser", "effectiveTablePrivilegesNeeded",
        "sequenceOrExtensionNeeded", "businessSources", "writes", "rate", "failure", "limitations",
    }, "contract:runtimeNeeds")
    test.check(runtime["verifiedDatabase"] == DATABASE, "contract:database")
    test.check(runtime["verifiedCurrentUser"] == USER, "contract:user")
    test.check(runtime["effectiveTablePrivilegesNeeded"] == ["SELECT", "INSERT"], "contract:privileges")
    test.check(runtime["sequenceOrExtensionNeeded"] is False, "contract:no-sequence-or-extension")
    for key in ("nativeEnvironment", "businessSources", "writes", "rate", "failure", "limitations"):
        test.check(isinstance(runtime[key], str) and bool(runtime[key].strip()), "contract:runtime:" + key)
    return contract


def review_migrations(test):
    stage = STAGE_PATH.read_text(encoding="utf-8")
    production = PRODUCTION_PATH.read_text(encoding="utf-8")

    def without_comments(text):
        # Los comentarios de estos dos archivos son líneas completas.
        return "\n".join(line for line in text.splitlines() if not line.lstrip().startswith("--")).strip()

    stage_guard = (
        "BEGIN;\nDO $m16$ BEGIN\n"
        "  IF current_database() <> 'io_staging_finanzas' OR current_user <> 'io_staging_finanzas' THEN\n"
        "    RAISE EXCEPTION 'M16 exige base y usuario io_staging_finanzas';\n"
        "  END IF;\nEND $m16$;\n"
    )
    production_guard = (
        "BEGIN;\nDO $m16$ BEGIN\n"
        "  IF current_database() <> 'railway' OR current_user <> 'postgres' THEN\n"
        "    RAISE EXCEPTION 'M16 Production exige base railway y usuario postgres';\n"
        "  END IF;\nEND $m16$;\n"
    )
    stage_code = without_comments(stage)
    production_code = without_comments(production)
    test.check(stage_code.startswith(stage_guard), "migration:exact-stage-guard")
    test.check(production_code.startswith(production_guard), "migration:exact-production-guard")
    stage_ddl = stage_code[len(stage_guard):]
    production_ddl = production_code[len(production_guard):]
    test.check(stage_ddl == production_ddl, "migration:identical-DDL-after-guards")
    test.check(production_ddl.startswith("CREATE TABLE IF NOT EXISTS " + TABLE + " ("), "migration:table-start")
    test.check(production_ddl.endswith("REVOKE ALL ON " + TABLE + " FROM PUBLIC;\nCOMMIT;"), "migration:transaction-end")
    return stage, production


def fixture_identity(test, database):
    actual = test.query("""
SELECT json_build_object(
  'database', current_database(), 'user', current_user, 'sessionUser', session_user,
  'serverAddress', inet_server_addr()::text, 'port', current_setting('port'),
  'readOnly', current_setting('transaction_read_only'),
  'replicationRole', current_setting('session_replication_role'),
  'target', to_regclass('public.m16_preguntas_auditoria')::text,
  'userRelations', (SELECT count(*) FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
      AND c.relkind IN ('r', 'p', 'v', 'm', 'S', 'f'))
);
""", "fixture:" + database, database)
    test.check(actual == {
        "database": database, "user": USER, "sessionUser": USER, "serverAddress": None,
        "port": PORT, "readOnly": "off", "replicationRole": "origin", "target": None, "userRelations": 0,
    }, "fixture:" + database + ":empty-local-identity")


def absent_table(test, database, label):
    actual = test.query(
        "SELECT json_build_object('table', to_regclass('" + TABLE + "')::text);", label, database,
    )
    test.check(actual == {"table": None}, label + ":no-table")


def verify_schema(test, contract):
    columns = test.query("""
SELECT coalesce(json_agg(json_build_object(
  'name', a.attname, 'type', format_type(a.atttypid, a.atttypmod),
  'nullable', NOT a.attnotnull, 'default', pg_get_expr(d.adbin, d.adrelid),
  'primaryKey', EXISTS (SELECT 1 FROM pg_catalog.pg_constraint c
    WHERE c.conrelid = a.attrelid AND c.contype = 'p' AND c.conkey = ARRAY[a.attnum])
) ORDER BY a.attnum), '[]'::json)
FROM pg_catalog.pg_attribute a
LEFT JOIN pg_catalog.pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
WHERE a.attrelid = 'public.m16_preguntas_auditoria'::regclass AND a.attnum > 0 AND NOT a.attisdropped;
""", "schema:columns")
    expected_columns = [dict(column, primaryKey=(column["name"] == "id")) for column in contract["columns"]]
    test.check(columns == expected_columns, "schema:exact-nine-columns-types-nullability-defaults-PK")

    constraints = test.query("""
SELECT coalesce(json_agg(json_build_object(
  'name', c.conname, 'type', c.contype, 'expression', pg_get_expr(c.conbin, c.conrelid),
  'definition', pg_get_constraintdef(c.oid, true), 'keys', c.conkey,
  'validated', c.convalidated, 'deferrable', c.condeferrable, 'deferred', c.condeferred,
  'noInherit', c.connoinherit
) ORDER BY c.conname), '[]'::json)
FROM pg_catalog.pg_constraint c WHERE c.conrelid = 'public.m16_preguntas_auditoria'::regclass;
""", "schema:constraints")
    test.check(isinstance(constraints, list) and len(constraints) == 7, "schema:exact-seven-constraints")
    expected_names = set(CATALOG_CHECKS) | {"m16_preguntas_auditoria_pkey"}
    test.check({row["name"] for row in constraints} == expected_names, "schema:exact-constraint-names")
    for row in constraints:
        name = row["name"]
        test.keys(row, {"name", "type", "expression", "definition", "keys", "validated", "deferrable", "deferred", "noInherit"}, "schema:constraint:" + name)
        test.check(row["validated"] is True and row["deferrable"] is False and row["deferred"] is False,
                   "schema:constraint:" + name + ":valid-immediate")
        if name == "m16_preguntas_auditoria_pkey":
            test.check(row["type"] == "p" and row["keys"] == [1] and row["expression"] is None,
                       "schema:PK:id-only")
            test.check(canonical_expression(row["definition"]) == "PRIMARYKEYid", "schema:PK:definition")
        else:
            expression, keys = CATALOG_CHECKS[name]
            test.check(row["type"] == "c" and row["keys"] == keys and row["noInherit"] is False,
                       "schema:check:" + name + ":metadata")
            test.check(isinstance(row["expression"], str) and
                       canonical_expression(row["expression"]) == canonical_expression(expression),
                       "schema:check:" + name + ":exact-expression")

    indexes = test.query("""
SELECT coalesce(json_agg(json_build_object(
  'name', c.relname, 'unique', i.indisunique, 'primary', i.indisprimary,
  'valid', i.indisvalid, 'ready', i.indisready, 'live', i.indislive,
  'immediate', i.indimmediate, 'exclusion', i.indisexclusion, 'method', am.amname,
  'keyCount', i.indnkeyatts, 'attributeCount', i.indnatts,
  'expression', pg_get_expr(i.indexprs, i.indrelid), 'predicate', pg_get_expr(i.indpred, i.indrelid),
  'keys', (SELECT json_agg(json_build_object(
      'name', a.attname, 'option', i.indoption[k - 1],
      'opclass', op.opcname, 'opclassSchema', ns.nspname, 'collation', i.indcollation[k - 1]::integer
    ) ORDER BY k) FROM generate_series(1, i.indnkeyatts) AS key_number(k)
    LEFT JOIN pg_catalog.pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = i.indkey[k - 1]
    LEFT JOIN pg_catalog.pg_opclass op ON op.oid = i.indclass[k - 1]
    LEFT JOIN pg_catalog.pg_namespace ns ON ns.oid = op.opcnamespace)
) ORDER BY c.relname), '[]'::json)
FROM pg_catalog.pg_index i JOIN pg_catalog.pg_class c ON c.oid = i.indexrelid
JOIN pg_catalog.pg_am am ON am.oid = c.relam
WHERE i.indrelid = 'public.m16_preguntas_auditoria'::regclass;
""", "schema:indexes")
    test.check(isinstance(indexes, list) and len(indexes) == 4, "schema:PK-plus-exact-three-indexes")
    test.check({row["name"] for row in indexes} == {row["name"] for row in contract["indexes"]}, "schema:exact-index-names")
    indexed = {row["name"]: row for row in indexes}
    opclasses = {"id": "uuid_ops", "consulta_id": "uuid_ops", "actor_id": "int4_ops", "fecha": "timestamptz_ops"}
    for specification in contract["indexes"]:
        expected_keys = []
        for key in specification["keys"]:
            name = key.split()[0]
            expected_keys.append({
                "name": name, "option": 3 if key.endswith(" DESC") else 0,
                "opclass": opclasses[name], "opclassSchema": "pg_catalog", "collation": 0,
            })
        predicate = specification["predicate"]
        expected_predicate = None if predicate is None else canonical_expression(CATALOG_PREDICATES[predicate])
        actual = dict(indexed[specification["name"]])
        if actual["predicate"] is not None:
            actual["predicate"] = canonical_expression(actual["predicate"])
        test.check(actual == {
            "name": specification["name"], "unique": specification["unique"], "primary": specification["primary"],
            "valid": True, "ready": True, "live": True, "immediate": True, "exclusion": False,
            "method": "btree", "keyCount": len(expected_keys), "attributeCount": len(expected_keys),
            "expression": None, "predicate": expected_predicate, "keys": expected_keys,
        }, "schema:index:" + specification["name"] + ":exact-definition")

    functions = test.query("""
SELECT coalesce(json_agg(json_build_object(
  'name', n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')',
  'returns', pg_get_function_result(p.oid), 'language', l.lanname, 'securityDefiner', p.prosecdef,
  'body', btrim(p.prosrc, E' \\t\\r\\n'), 'owner', pg_get_userbyid(p.proowner),
  'kind', p.prokind, 'setReturning', p.proretset, 'config', p.proconfig
) ORDER BY p.oid), '[]'::json)
FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
JOIN pg_catalog.pg_language l ON l.oid = p.prolang
WHERE n.nspname = 'public' AND p.proname = 'm16_audit_append_only';
""", "schema:function")
    function = contract["function"]
    test.check(functions == [{
        "name": function["name"], "returns": function["returns"], "language": function["language"],
        "securityDefiner": False, "body": function["body"], "owner": USER,
        "kind": "f", "setReturning": False, "config": None,
    }], "schema:exact-raising-function-security-invoker")

    triggers = test.query("""
SELECT coalesce(json_agg(json_build_object(
  'name', t.tgname, 'enabled', t.tgenabled, 'mask', t.tgtype, 'internal', t.tgisinternal,
  'function', n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')',
  'constraint', t.tgconstraint::integer, 'argumentCount', t.tgnargs, 'columns', t.tgattr::text,
  'condition', pg_get_expr(t.tgqual, t.tgrelid), 'oldTable', t.tgoldtable, 'newTable', t.tgnewtable
) ORDER BY t.tgname), '[]'::json)
FROM pg_catalog.pg_trigger t JOIN pg_catalog.pg_proc p ON p.oid = t.tgfoid
JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
WHERE t.tgrelid = 'public.m16_preguntas_auditoria'::regclass;
""", "schema:triggers")
    expected_triggers = []
    # pg_trigger: ROW=1, BEFORE=2, INSERT=4, DELETE=8, UPDATE=16, TRUNCATE=32.
    for trigger in contract["triggers"]:
        mask = 2 + (1 if trigger["forEach"] == "ROW" else 0)
        mask += sum({"UPDATE": 16, "DELETE": 8, "TRUNCATE": 32}[event] for event in trigger["events"])
        expected_triggers.append({
            "name": trigger["name"], "enabled": "O", "mask": mask, "internal": False,
            "function": trigger["function"], "constraint": 0, "argumentCount": 0,
            "columns": "", "condition": None, "oldTable": None, "newTable": None,
        })
    test.check(triggers == sorted(expected_triggers, key=lambda row: row["name"]), "schema:exact-two-enabled-O-trigger-event-masks")

    privileges = test.query("""
SELECT json_build_object(
  'owner', pg_get_userbyid(c.relowner), 'kind', c.relkind, 'persistence', c.relpersistence,
  'rowSecurity', c.relrowsecurity, 'forceRowSecurity', c.relforcerowsecurity,
  'publicTablePrivileges', (SELECT count(*) FROM aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) acl WHERE acl.grantee = 0),
  'publicColumnPrivileges', (SELECT count(*) FROM pg_catalog.pg_attribute a
    CROSS JOIN LATERAL aclexplode(a.attacl) acl
    WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped AND acl.grantee = 0),
  'user', current_user, 'select', has_table_privilege(current_user, c.oid, 'SELECT'),
  'insert', has_table_privilege(current_user, c.oid, 'INSERT')
) FROM pg_catalog.pg_class c WHERE c.oid = 'public.m16_preguntas_auditoria'::regclass;
""", "schema:ownership-and-privileges")
    test.check(privileges == {
        "owner": USER, "kind": "r", "persistence": "p", "rowSecurity": False, "forceRowSecurity": False,
        "publicTablePrivileges": 0, "publicColumnPrivileges": 0, "user": USER, "select": True, "insert": True,
    }, "schema:postgres-owner-PUBLIC-no-privileges-effective-select-insert")


def literal(value):
    # Sólo constantes de fixtures; nunca datos de usuario ni valores del ambiente.
    return "'" + value.replace("'", "''") + "'"


def synthetic_insert(overrides=None):
    values = {
        "id": literal(REJECTED_ID) + "::uuid", "consulta_id": literal(OTHER_CONSULTATION_ID) + "::uuid",
        "actor_id": "1616", "pregunta": "'M16 local synthetic fixture'", "respuesta": "NULL",
        "estado": "'PREGUNTA'", "modo": "'consultas'", "fuentes": "'[]'::jsonb",
    }
    if overrides is not None:
        values.update(overrides)
    return "INSERT INTO " + TABLE + " (" + ", ".join(values) + ") VALUES (" + ", ".join(values.values()) + ");"


def fixture_metadata_sql():
    return """
SELECT json_build_object(
  'database', current_database(), 'user', current_user, 'sessionUser', session_user,
  'serverAddress', inet_server_addr()::text, 'port', current_setting('port'),
  'defaultReadOnly', current_setting('default_transaction_read_only'),
  'transactionReadOnly', current_setting('transaction_read_only'),
  'rows', (SELECT coalesce(json_agg(json_build_object(
    'id', id::text, 'consultaId', consulta_id::text, 'actorId', actor_id,
    'estado', estado, 'modo', modo, 'questionLength', length(pregunta),
    'responseLength', length(respuesta), 'datePresent', fecha IS NOT NULL, 'sources', fuentes
  ) ORDER BY id), '[]'::json) FROM public.m16_preguntas_auditoria)
);
"""


def expected_fixture_rows():
    return [
        {"id": QUESTION_ID, "consultaId": CONSULTATION_ID, "actorId": 1616,
         "estado": "PREGUNTA", "modo": "consultas", "questionLength": 1000,
         "responseLength": None, "datePresent": True, "sources": []},
        {"id": RESPONSE_ID, "consultaId": CONSULTATION_ID, "actorId": 1616,
         "estado": "RESPUESTA", "modo": "ia", "questionLength": 1000,
         "responseLength": 16000, "datePresent": True, "sources": [{"fixture": "synthetic"}]},
    ]


def exercise_rows(test):
    test.count_rows(0, "fixtures:initially-empty")
    # Primera fila: omite respuesta, fecha y fuentes para comprobar sus defaults.
    first = "INSERT INTO " + TABLE + " (id, consulta_id, actor_id, pregunta, estado, modo) VALUES (" + ", ".join([
        literal(QUESTION_ID) + "::uuid", literal(CONSULTATION_ID) + "::uuid", "1616",
        "repeat('q', 1000)", "'PREGUNTA'", "'consultas'",
    ]) + ");"
    result = test.run(DATABASE, first)
    test.check(result.returncode == 0, "fixtures:question-insert-as-postgres")
    test.count_rows(1, "fixtures:one-question")
    second = synthetic_insert({
        "id": literal(RESPONSE_ID) + "::uuid", "consulta_id": literal(CONSULTATION_ID) + "::uuid",
        "pregunta": "repeat('q', 1000)", "respuesta": "repeat('r', 16000)",
        "estado": "'RESPUESTA'", "modo": "'ia'", "fuentes": "'[{\"fixture\":\"synthetic\"}]'::jsonb",
    })
    result = test.run(DATABASE, second)
    test.check(result.returncode == 0, "fixtures:response-insert-same-consulta-id")
    test.count_rows(2, "fixtures:exactly-two-committed")
    metadata = test.query(fixture_metadata_sql(), "fixtures:metadata")
    test.check(metadata == {
        "database": DATABASE, "user": USER, "sessionUser": USER, "serverAddress": None, "port": PORT,
        "defaultReadOnly": "off", "transactionReadOnly": "off", "rows": expected_fixture_rows(),
    }, "fixtures:exact-metadata-boundaries-defaults-and-same-consulta-id")

    tests = [
        ("duplicate-question", {"consulta_id": literal(CONSULTATION_ID) + "::uuid"}, "23505", "m16_audit_pregunta_unica"),
        ("duplicate-response", {"consulta_id": literal(CONSULTATION_ID) + "::uuid", "estado": "'RESPUESTA'"}, "23505", "m16_audit_resultado_unico"),
        ("additional-error-result", {"consulta_id": literal(CONSULTATION_ID) + "::uuid", "estado": "'ERROR'"}, "23505", "m16_audit_resultado_unico"),
        ("duplicate-primary-key", {"id": literal(QUESTION_ID) + "::uuid"}, "23505", "m16_preguntas_auditoria_pkey"),
        ("actor-zero", {"actor_id": "0"}, "23514", "m16_preguntas_auditoria_actor_id_check"),
        ("actor-negative", {"actor_id": "-1"}, "23514", "m16_preguntas_auditoria_actor_id_check"),
        ("question-1001", {"pregunta": "repeat('q', 1001)"}, "23514", "m16_preguntas_auditoria_pregunta_check"),
        ("response-16001", {"respuesta": "repeat('r', 16001)"}, "23514", "m16_preguntas_auditoria_respuesta_check"),
        ("invalid-state", {"estado": "'INVALIDO'"}, "23514", "m16_preguntas_auditoria_estado_check"),
        ("invalid-mode", {"modo": "'INVALIDO'"}, "23514", "m16_preguntas_auditoria_modo_check"),
        ("sources-object", {"fuentes": "'{}'::jsonb"}, "23514", "m16_preguntas_auditoria_fuentes_check"),
        ("sources-scalar", {"fuentes": "'1'::jsonb"}, "23514", "m16_preguntas_auditoria_fuentes_check"),
        ("sources-json-null", {"fuentes": "'null'::jsonb"}, "23514", "m16_preguntas_auditoria_fuentes_check"),
    ]
    for column in ("id", "consulta_id", "actor_id", "fecha", "pregunta", "estado", "modo", "fuentes"):
        tests.append(("null-" + column, {column: "NULL"}, "23502", '"' + column + '"'))
    for label, overrides, state, marker in tests:
        test.reject_statement(synthetic_insert(overrides), state, "reject:" + label, marker)

    for label, statement in (
        ("update", "UPDATE " + TABLE + " SET pregunta = pregunta WHERE id = " + literal(QUESTION_ID) + "::uuid;"),
        ("delete", "DELETE FROM " + TABLE + " WHERE id = " + literal(RESPONSE_ID) + "::uuid;"),
        ("truncate", "TRUNCATE TABLE " + TABLE + ";"),
    ):
        test.reject_statement(statement, "P0001", "append-only:" + label, APPEND_ONLY_MESSAGE)

    # Nuevo proceso/conexión, RO desde el arranque y transacción explícita RO.
    # La lectura y el intento WRITE pertenecen a la misma conexión nueva.
    result = test.run(
        DATABASE, "BEGIN READ ONLY;\n" + fixture_metadata_sql() + "\n" + synthetic_insert() + "\nROLLBACK;\n",
        readonly=True,
    )
    test.count_rows(2, "readonly:write-does-not-change-count")
    test.rejected(result, "25006", "readonly:insert-rejected")
    test.check(test.decode(result, "readonly:read-result") == {
        "database": DATABASE, "user": USER, "sessionUser": USER, "serverAddress": None, "port": PORT,
        "defaultReadOnly": "on", "transactionReadOnly": "on", "rows": expected_fixture_rows(),
    }, "readonly:new-connection-sees-only-two-exact-synthetic-rows")


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("socket_directory", help="Directorio socket existente /tmp/m16-audit-qa-..., puerto fijo 55417")
    parser.add_argument("receipt", nargs="?", help="Ruta opcional de un recibo JSON NUEVO (no se sobrescribe)")
    arguments = parser.parse_args()
    raw_socket = arguments.socket_directory
    socket_path = PurePosixPath(raw_socket)
    root_component = socket_path.parts[2] if len(socket_path.parts) >= 3 else ""
    if (os.name != "posix" or not raw_socket.startswith(SOCKET_PREFIX)
            or not socket_path.is_absolute() or str(socket_path) != raw_socket
            or ".." in socket_path.parts or len(socket_path.parts) < 3
            or root_component == "m16-audit-qa-"):
        parser.error("Se exige un directorio POSIX bajo /tmp/m16-audit-qa-<sufijo>, sin DSN ni TCP")
    directory = Path(raw_socket)
    if not directory.is_dir() or directory.resolve() != directory:
        parser.error("El directorio socket debe existir y no usar enlaces simbólicos")
    socket_file = directory / (".s.PGSQL." + PORT)
    if not socket_file.exists() or not stat.S_ISSOCK(socket_file.lstat().st_mode):
        parser.error("Falta el socket Unix local del puerto fijo 55417")
    receipt = None
    if arguments.receipt is not None:
        receipt = Path(arguments.receipt).absolute()
        if (receipt.suffix != ".json" or receipt.exists() or receipt.is_symlink()
                or not receipt.parent.is_dir()):
            parser.error("El recibo debe ser un archivo .json nuevo en un directorio existente")
    test = AuditTest(receipt)
    test.socket_directory = directory
    test.psql = shutil.which("psql")
    test.check(test.psql is not None, "prerequisite:psql-installed")
    contract = read_contract(test)
    stage_sql, production_sql = review_migrations(test)

    for database in (DATABASE, WRONG_DATABASE):
        fixture_identity(test, database)

    # Archivos completos, sin extraer o sustituir su guardia ni envolver el DDL.
    result = test.run(WRONG_DATABASE, production_sql)
    absent_table(test, WRONG_DATABASE, "guard:production-wrong-db")
    test.rejected(result, "P0001", "guard:production-wrong-db", "M16 Production exige base railway y usuario postgres")
    test.guards.append({"migration": "production", "database": WRONG_DATABASE, "outcome": "rejected-no-table"})

    result = test.run(DATABASE, stage_sql)
    absent_table(test, DATABASE, "guard:stage-in-railway")
    test.rejected(result, "P0001", "guard:stage-in-railway", "M16 exige base y usuario io_staging_finanzas")
    test.guards.append({"migration": "stage", "database": DATABASE, "outcome": "rejected-no-table"})

    # El postgres superusuario del fixture puede asumir el rol built-in sin
    # CREATE ROLE, GRANT ni modificar la fuente literal de la migración.
    result = test.run(DATABASE, "SET ROLE pg_read_all_data;\n" + production_sql)
    absent_table(test, DATABASE, "guard:production-wrong-current-user")
    test.rejected(result, "P0001", "guard:production-wrong-current-user",
                  "M16 Production exige base railway y usuario postgres")
    test.guards.append({
        "migration": "production", "database": DATABASE, "currentUser": "pg_read_all_data",
        "outcome": "rejected-no-table",
    })

    result = test.run(DATABASE, production_sql)
    test.check(result.returncode == 0, "guard:production-local-positive-complete-migration")
    test.migration_applications += 1
    test.guards.append({"migration": "production", "database": DATABASE, "outcome": "accepted-once"})

    verify_schema(test, contract)
    exercise_rows(test)
    absent_table(test, WRONG_DATABASE, "final:wrong-database-stays-without-table")
    test.count_rows(2, "final:exactly-two-synthetic-rows")
    test.check(test.migration_applications == 1 and len(test.guards) == 4, "final:one-positive-three-negative-guards")
    test.emit("passed")


if __name__ == "__main__":
    main()
