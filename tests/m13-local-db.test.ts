import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Client } from 'pg';
import { prisma } from '../lib/prisma';
import { executeCommand } from '../lib/m13/write';
import { readWorkspace, readDetail } from '../lib/m13/read';
import { parseCommand } from '../lib/m13/contract';
const enabled = process.env.M13_LOCAL_DB_TESTS === '1';
// This test never accepts an external database, never inserts an admin/user and never sends email/ISP requests.
test('M13 transacciones reales en base LOCAL: CRUD, auditoría, versión, propuestas y lectura financiera', { skip: !enabled }, async () => {
  const url = new URL(process.env.DATABASE_URL ?? '');
  assert.equal(url.hostname, 'localhost'); assert.equal(url.port, '55413'); assert.equal(url.searchParams.get('host'), '/home/ubuntu/m13-qa/socket'); assert.equal(url.password, '');
  assert.equal(process.env.FINANCE_STAGING_SANDBOX, '1'); assert.notEqual(process.env.VERCEL_ENV, 'production');
  assert.equal(process.env.AREA4_OWNER_USER_ID, '3', 'El ensayo local requiere propietario sintético explícito; no cambia usuarios ni políticas.');
  const sql = new Client({ host: '/home/ubuntu/m13-qa/socket', port: 55413, user: 'io_staging_finanzas', database: 'io_staging_finanzas' });
  await sql.connect(); const identity = await sql.query('SELECT current_database() AS db, current_user AS usr LIMIT 1'); assert.equal(identity.rows[0].db, 'io_staging_finanzas'); assert.equal(identity.rows[0].usr, 'io_staging_finanzas');
  const ids = [404201, 404202, 404203]; const access = { actorId: 3, canManage: true, canConfirm: true, canExport: true, canMargin: true };
  const original = prisma.$transaction.bind(prisma); let active = true;
  // Only the identity READ is synthetic. All M13 SQL/locks/versions/audit execute on the local PostgreSQL transaction.
  // No user row is created or changed, and production code has no injection parameter.
  (prisma as any).$transaction = (callback: any, options: any) => original(async tx => callback(new Proxy(tx, {
    get(target, key) {
      if (key === '$queryRaw') return (strings: any, ...values: any[]) => {
        const statement = Array.isArray(strings) ? strings.join('?') : strings?.sql ?? '';
        if (/SELECT id, activo, rol::text, roles FROM usuarios_admin/.test(statement)) return Promise.resolve([{ id: 3, activo: active, rol: 'SUPER_ADMIN', roles: [] }]);
        return (target.$queryRaw as any)(strings, ...values);
      };
      const value = (target as any)[key]; return typeof value === 'function' ? value.bind(target) : value;
    },
  })), options);
  const created: string[] = []; const dismissedKeys: string[] = [];
  try {
    for (const [i, id] of ids.entries()) await sql.query(`INSERT INTO clientes_web(id,email,password_hash,isp_gestion_id,nombre,cliente_id_isp,codigo,nif,updated_at) VALUES($1,$2,'',$3,$4,$5,$6,$7,now())`, [id, `m13-${id}@qa.invalid`, String(id), ['Picber QA', 'Vall Companys QA', 'Santber 2020 QA'][i], `QA-${id}`, `CODE-${id}`, 'B12345678']);
    await sql.query(`INSERT INTO facturas(id,isp_gestion_id,serie_factura,numero_documento,fecha,id_cliente,codigo_cliente,nombre_completo,base,total_impuesto,total,situacion,total_pendiente,ejercicio,updated_at) VALUES(404201,404201,'QA','1','2026-11-10',404201,'CODE-404201','QA',50,10.5,60.5,'PENDIENTE',10.5,2026,now()),(404202,404202,'QA','2','2026-12-10',404201,'CODE-404201','QA',100,21,121,'PENDIENTE',21,2026,now())`);
    await sql.query(`INSERT INTO contratos_servicio(id,isp_gestion_contrato_id,cliente_id,titulo,tarifa,precio,fecha_inicio,fecha_baja,activo,updated_at) VALUES(404201,404201,'QA-404201','Google Workspace','Google Workspace',5,'2026-01-01','2026-11-30',false,now()),(404202,404202,'QA-404202','Google Workspace','Google Workspace',6,'2026-12-01',NULL,true,now())`);
    await sql.query(`INSERT INTO rentabilidad_lineas(id,dedupe_key,codigo_contrato_isp,fecha_fuente,mes_servicio,importe_base_centimos,importe_base_decimal,source_hash,payload,actor_id,factura_isp_id) VALUES('m13-qa-line','m13-qa-line','QA-GOOGLE','2026-11-10','2026-11',5000,'50','synthetic',$1,3,404201)`, [JSON.stringify({ clientCode: 'CODE-404201', tariff: '', tarifa: 'Google Workspace', quantity: '10', unitPrice: '5' })]);
    // A contract-client identifier is not a commercial client code; the extra row must be ignored.
    const snapshotClients = ids.map((id, i) => ({ clientCode: `CODE-${id}`, margin: i === 0 ? -1.25 : i + 1.25, pending: false, estimatedCost: i === 0 ? -1 : 0 }));
    snapshotClients.push({ clientCode: 'QA-404201', margin: 99, pending: false, estimatedCost: 0 });
    await sql.query(`INSERT INTO rentabilidad_snapshots(id,month,kind,version,source_hash,payload,actor_id) VALUES('m13-qa-snapshot','2026-12','PROYECCION',1,'synthetic',$1,3)`, [JSON.stringify({ clients: snapshotClients })]);
    const proposal = (await readWorkspace(access)).proposals.find(p => p.companyIds.includes(ids[0])); assert.ok(proposal); assert.equal(proposal.companyIds.length, 3);
    await executeCommand(parseCommand({ action: 'confirm', proposalKey: proposal.key, name: 'Grupo Picber QA', notes: 'Solo prueba local' }), access);
    let workspace = await readWorkspace(access); const group = workspace.groups.find(g => g.name === 'Grupo Picber QA')!; assert.ok(group); created.push(group.id); assert.equal(group.version, 1); assert.equal(group.companyIds.length, 3);
    const detail = await readDetail(group.id, '2026-12', access); assert.equal(detail.total.billedNetCents, 10000); assert.equal(detail.total.collectedCents, 10000); assert.equal(detail.total.debtCents, 3150); assert.equal(detail.total.activeContracts, 1); assert.equal(detail.total.marginCents, 425); assert.equal(detail.total.marginPending, true);
    assert.deepEqual(detail.summaries.map(s => [s.companyId, s.marginCents, s.marginPending]), [[ids[0], -125, true], [ids[1], 225, false], [ids[2], 325, false]]);
    assert.ok(detail.alerts.some(a => a.type === 'UNVERIFIED' && a.fromCompanyId === ids[0] && a.toCompanyId === ids[1] && a.severity === 'warning'));
    assert.ok(detail.alerts.some(a => a.type === 'UNVERIFIED' && a.fromCompanyId === ids[1] && a.toCompanyId === null && a.severity === 'warning'));
    assert.ok(!detail.alerts.some(a => a.type === 'TRANSFER' || a.type === 'NOT_BILLED'));
    assert.ok(!detail.warnings.some(w => /sin concepto de servicio|identidad.*conflictiva/i.test(w)));
    const noMargin = await readDetail(group.id, '2026-12', { ...access, canMargin: false }); assert.equal(noMargin.total.marginCents, null);
    await executeCommand(parseCommand({ action: 'update', id: group.id, version: 1, name: 'Grupo QA actualizado', notes: 'v2', companyIds: ids }), access);
    await assert.rejects(executeCommand(parseCommand({ action: 'update', id: group.id, version: 1, name: 'Stale', notes: '', companyIds: ids }), access), /ha cambiado/);
    await assert.rejects(executeCommand(parseCommand({ action: 'create', name: 'Grupo duplicado', companyIds: ids.slice(0, 2) }), access), /otro grupo/);
    const audits = await sql.query('SELECT accion FROM m13_grupos_auditoria WHERE grupo_id=$1 ORDER BY created_at LIMIT 10', [group.id]); assert.deepEqual(audits.rows.map(r => r.accion), ['confirm', 'update']);
    active = false; await assert.rejects(executeCommand(parseCommand({ action: 'delete', id: group.id, version: 2 }), access), /acceso activo/); active = true;
    await executeCommand(parseCommand({ action: 'delete', id: group.id, version: 2 }), access); workspace = await readWorkspace(access); assert.ok(!workspace.groups.some(g => g.id === group.id));
    const reproposal = workspace.proposals.find(p => p.companyIds.includes(ids[0]))!;
    dismissedKeys.push(reproposal.key);
    await executeCommand(parseCommand({ action: 'dismiss', proposalKey: reproposal.key }), access); assert.ok(!(await readWorkspace(access)).proposals.some(p => p.key === reproposal.key));
    await assert.rejects(executeCommand(parseCommand({ action: 'confirm', proposalKey: reproposal.key, name: 'No autorizado' }), { ...access, actorId: 4 }), /Víctor/);
    await sql.query('DELETE FROM m13_propuestas_descartadas WHERE propuesta_key=$1', [reproposal.key]);
  } finally {
    (prisma as any).$transaction = original;
    await sql.query('DELETE FROM m13_grupos WHERE id=ANY($1::uuid[])', [created]);
    await sql.query("DELETE FROM m13_grupos_auditoria WHERE grupo_id=ANY($1::uuid[]) OR (grupo_id IS NULL AND accion='dismiss' AND propuesta_key=ANY($2::text[]))", [created, dismissedKeys]);
    await sql.query('DELETE FROM m13_propuestas_descartadas WHERE propuesta_key=ANY($1::text[])', [dismissedKeys]);
    await sql.query("DELETE FROM rentabilidad_snapshots WHERE id='m13-qa-snapshot'"); await sql.query("DELETE FROM rentabilidad_lineas WHERE id='m13-qa-line'");
    await sql.query('DELETE FROM contratos_servicio WHERE id=ANY($1::int[])', [ids]); await sql.query('DELETE FROM facturas WHERE id=ANY($1::int[])', [ids]); await sql.query('DELETE FROM clientes_web WHERE id=ANY($1::int[])', [ids]);
    await sql.end(); await prisma.$disconnect();
  }
});
