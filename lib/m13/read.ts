import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { assertIdentity, type M13Access } from './access';
import { M13Error } from './contract';
import { proposeGroups, summarize, previousMonth } from './core';
import { observedAlerts } from './alerts';
import type { Group, Company, Invoice, Service, BilledService, Margin, Workspace, GroupDetail } from './types';
type Tx = Prisma.TransactionClient;
export function moneyCents(value: unknown): number | null {
  if (value == null) return null;
  const s = String(value).trim();
  if (!/^-?\d+(\.\d{1,2})?$/.test(s)) return null;
  const negative = s.startsWith('-'); const [whole, decimal = ''] = s.replace(/^-/, '').split('.');
  const cents = Number(whole) * 100 + Number(decimal.padEnd(2, '0'));
  return Number.isSafeInteger(cents) ? (negative ? -cents : cents) : null;
}
function projectedMoney(value: unknown): number | null { if (typeof value !== 'number' || !Number.isFinite(value)) return null; return moneyCents(value.toFixed(2)); }
function obj(value: unknown): Record<string, any> { return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, any> : {}; }
function text(value: unknown): string | null { return typeof value === 'string' && value.trim() ? value.trim() : null; }
export function firstText(...values: unknown[]): string | null { return values.map(text).find(value => value !== null) ?? null; }
export function snapshotPending(p: Record<string, unknown>): boolean { return p.pending !== false || typeof p.estimatedCost !== 'number' || !Number.isFinite(p.estimatedCost) || p.estimatedCost !== 0 || p.estimatedCostUnallocated === true; }
export function serviceKey(value: string): string {
  const normalized = value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  return /\bgoogle workspace\b|\bg suite\b|\bgsuite\b/.test(normalized) || normalized === 'google' ? 'google-workspace' : normalized;
}
/** Explicit complete pagination: a cap is an error, never an apparently complete total. */
async function pages<T>(reader: (skip: number) => Promise<T[]>, maximum = 25000): Promise<T[]> { const result: T[] = []; for (let skip = 0; skip < maximum; skip += 500) { const rows = await reader(skip); result.push(...rows); if (rows.length < 500) return result; } throw new M13Error(503, 'M13_CENSUS_LIMIT', 'Hay demasiados datos para completar la lectura. No se muestran sumas parciales.'); }
export async function readWorkspaceTx(tx: Tx, access: M13Access): Promise<Workspace> {
  const companies: Company[] = (await pages(skip => tx.clienteWeb.findMany({ skip, take: 500, orderBy: { id: 'asc' }, select: { id: true, nombre: true, nif: true, cif: true, email: true, codigo: true, ispGestionId: true, clienteIdIsp: true } }))).map(c => ({ id: c.id, name: c.nombre, nif: c.nif || c.cif, email: c.email, code: c.codigo, ispId: c.ispGestionId, contractClientId: c.clienteIdIsp }));
  const ready = await tx.$queryRaw<{ ready: boolean }[]>`SELECT to_regclass('public.m13_grupos') IS NOT NULL AND to_regclass('public.m13_grupo_empresas') IS NOT NULL AND to_regclass('public.m13_grupos_auditoria') IS NOT NULL AND to_regclass('public.m13_propuestas_descartadas') IS NOT NULL AS ready LIMIT 1`;
  if (!ready[0]?.ready) return { groups: [], companies, proposals: [], canManage: false, canConfirm: false, canExport: false, schemaReady: false, warnings: ['Falta preparar las tablas de grupos en esta base de datos. No se ha modificado ninguna empresa.'] };
  const raw = await pages(skip => tx.$queryRaw<{ id: string; name: string; notes: string; version: number }[]>`SELECT id::text, nombre AS name, notas AS notes, version FROM public.m13_grupos ORDER BY nombre, id LIMIT 500 OFFSET ${skip}`);
  const memberships = await pages(skip => tx.$queryRaw<{ companyId: number; groupId: string }[]>`SELECT cliente_id AS "companyId", grupo_id::text AS "groupId" FROM public.m13_grupo_empresas ORDER BY cliente_id LIMIT 500 OFFSET ${skip}`);
  const byCompany = new Map(memberships.map(m => [m.companyId, m.groupId]));
  for (const c of companies) c.groupId = byCompany.get(c.id) ?? null;
  const groups: Group[] = raw.map(g => ({ ...g, companyIds: memberships.filter(m => m.groupId === g.id).map(m => m.companyId) }));
  const dismissed = new Set((await pages(skip => tx.$queryRaw<{ key: string }[]>`SELECT propuesta_key AS key FROM public.m13_propuestas_descartadas ORDER BY propuesta_key LIMIT 500 OFFSET ${skip}`)).map(r => r.key));
  const proposals = access.canConfirm ? proposeGroups(companies, groups).filter(p => !dismissed.has(p.key)) : [];
  return { groups, companies, proposals, canManage: access.canManage, canConfirm: access.canConfirm, canExport: access.canExport, schemaReady: true, warnings: ['Los grupos solo organizan el panel. No cambian clientes, servicios ni facturas en ISP.'] };
}
export async function readWorkspace(access: M13Access): Promise<Workspace> { return prisma.$transaction(async tx => { await assertIdentity(tx); return readWorkspaceTx(tx, access); }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 30000 }); }
function unambiguousMap(companies: Company[], keys: (c: Company) => (string | null)[]): Map<string, number> { const map = new Map<string, number>(); const conflicts = new Set<string>(); for (const c of companies) for (const key of keys(c).filter(Boolean)) { if (map.has(key!) && map.get(key!) !== c.id) conflicts.add(key!); else map.set(key!, c.id); } for (const key of conflicts) map.delete(key); return map; }
export async function readDetail(id: string, month: string, access: M13Access): Promise<GroupDetail> {
  return prisma.$transaction(async tx => {
    await assertIdentity(tx); const workspace = await readWorkspaceTx(tx, access);
    if (!workspace.schemaReady) throw new M13Error(503, 'M13_SCHEMA_REQUIRED', 'Falta preparar las tablas de grupos en esta base de datos.');
    const group = workspace.groups.find(g => g.id === id); if (!group) throw new M13Error(404, 'M13_NOT_FOUND', 'No se ha encontrado el grupo.');
    const companies = workspace.companies.filter(c => group.companyIds.includes(c.id));
    if (companies.length !== group.companyIds.length) throw new M13Error(409, 'M13_MEMBERS_MISSING', 'Falta una empresa del grupo. Revisa sus miembros antes de sumar.');
    const warnings: string[] = ['Facturación neta sin IVA. Cobrado y deuda con IVA, según el saldo importado de cada factura; no equivalen a movimientos bancarios del mes. La deuda es el saldo actual de facturas emitidas hasta el mes elegido, no una foto histórica del saldo.'];
    const numeric = unambiguousMap(workspace.companies, c => [c.ispId && /^\d+$/.test(c.ispId) ? String(Number(c.ispId)) : null]);
    const ispIds = companies.map(c => c.ispId && /^\d+$/.test(c.ispId) ? Number(c.ispId) : null).filter((n): n is number => n !== null && Number.isSafeInteger(n));
    if (companies.some(c => !c.ispId || !/^\d+$/.test(c.ispId) || numeric.get(String(Number(c.ispId))) !== c.id)) throw new M13Error(409, 'M13_INVOICE_IDENTITY', 'No se puede identificar de forma única la facturación de todas las empresas. No se muestran sumas incompletas.');
    const end = new Date(`${month}-01T00:00:00.000Z`); end.setUTCMonth(end.getUTCMonth() + 1);
    const invoiceRows = await pages(skip => tx.factura.findMany({ where: { idCliente: { in: ispIds }, fecha: { lt: end } }, skip, take: 500, orderBy: { id: 'asc' }, select: { id: true, idCliente: true, fecha: true, base: true, total: true, totalPendiente: true } }), 100000);
    const invoices: Invoice[] = invoiceRows.map(f => {
      const net = moneyCents(f.base), gross = moneyCents(f.total); if (net === null || gross === null) throw new M13Error(409, 'M13_MONEY_INVALID', 'Una factura tiene importes no válidos. No se muestran sumas incompletas.');
      return { id: String(f.id), companyId: numeric.get(String(f.idCliente))!, date: f.fecha.toISOString().slice(0, 10), netCents: net, grossCents: gross, pendingCents: moneyCents(f.totalPendiente) };
    });
    const contractMap = unambiguousMap(workspace.companies, c => [c.contractClientId || c.ispId]);
    const contractClientIds = companies.map(c => c.contractClientId || c.ispId).filter((v): v is string => Boolean(v));
    const contracts = await pages(skip => tx.contratoServicio.findMany({ where: { clienteId: { in: contractClientIds } }, skip, take: 500, orderBy: { id: 'asc' }, select: { id: true, ispGestionContratoId: true, clienteId: true, titulo: true, tarifa: true, precio: true, fechaInicio: true, fechaBaja: true, activo: true } }));
    if (companies.some(c => contractMap.get(c.contractClientId || c.ispId || '') !== c.id)) throw new M13Error(409, 'M13_CONTRACT_IDENTITY', 'Los contratos no se pueden atribuir de forma única a una empresa.');
    const services: Service[] = contracts.map(c => ({ id: String(c.id), companyId: contractMap.get(c.clienteId)!, key: serviceKey(c.tarifa || c.titulo), label: c.titulo || c.tarifa, start: c.fechaInicio?.toISOString().slice(0, 10) ?? null, end: c.fechaBaja?.toISOString().slice(0, 10) ?? null, active: c.activo, quantity: null, priceCents: moneyCents(c.precio) }));
    const clientCodeMap = unambiguousMap(workspace.companies, c => [c.code]);
    const prev = previousMonth(month); const billed: BilledService[] = []; let invalidLines = false;
    const tables = await tx.$queryRaw<{ lines: boolean; snapshots: boolean }[]>`SELECT to_regclass('public.rentabilidad_lineas') IS NOT NULL AS lines, to_regclass('public.rentabilidad_snapshots') IS NOT NULL AS snapshots LIMIT 1`;
    if (tables[0]?.lines) {
      const lines = await pages(skip => tx.rentabilidadLinea.findMany({ where: { mesServicio: { in: [prev, month] } }, skip, take: 500, orderBy: { id: 'asc' }, select: { id: true, mesServicio: true, payload: true, importeBaseDecimal: true, facturaISPId: true } }), 100000);
      const invoiceCompany = new Map(invoices.map(f => [Number(f.id), f.companyId]));
      for (const line of lines) {
        const p = obj(line.payload); const code = firstText(p.clientCode, p.codigoCliente);
        const fromCode = code ? clientCodeMap.get(code) : undefined; const fromFk = line.facturaISPId ? invoiceCompany.get(line.facturaISPId) : undefined;
        if (fromCode && fromFk && fromCode !== fromFk) { invalidLines = true; warnings.push('Hay una línea con identidad de cliente conflictiva; los avisos son parciales.'); continue; }
        const companyId = fromFk ?? fromCode; if (!companyId) { invalidLines = true; warnings.push('Hay líneas sin identidad de empresa verificable; la detección es incompleta.'); continue; } if (!group.companyIds.includes(companyId)) continue;
        const label = firstText(p.tariff, p.tarifa, p.concept, p.concepto, p.product) ?? '';
        if (!label) { invalidLines = true; warnings.push('Hay líneas sin concepto de servicio; no se pueden comparar todos los servicios.'); continue; }
        const quantity = p.quantity ?? p.cantidad ?? p.unidades; const price = p.unitPrice ?? p.precioUnitario ?? p.precio_unitario;
        billed.push({ id: line.id, companyId, key: serviceKey(label), label, month: line.mesServicio, quantity: typeof quantity === 'string' || typeof quantity === 'number' ? String(quantity) : null, priceCents: moneyCents(price), netCents: moneyCents(line.importeBaseDecimal) });
      }
    } else warnings.push('No hay detalle local de líneas de rentabilidad. Los avisos de traslado y cambios son incompletos.');
    const margins: Margin[] = []; let sourceAt: string | null = null;
    if (access.canMargin && tables[0]?.snapshots) {
      const snapshots = await tx.rentabilidadSnapshot.findMany({ where: { month, kind: 'PROYECCION' }, take: 1, orderBy: [{ version: 'desc' }, { createdAt: 'desc' }], select: { payload: true, createdAt: true } });
      const snapshot = snapshots[0]; sourceAt = snapshot?.createdAt.toISOString() ?? null;
      const payload = obj(snapshot?.payload);
      for (const row of Array.isArray(payload.clients) ? payload.clients : []) { const p = obj(row); const companyId = clientCodeMap.get(firstText(p.clientCode, p.codigoCliente) ?? ''); if (companyId && group.companyIds.includes(companyId)) margins.push({ companyId, month, marginCents: projectedMoney(p.margin), pending: snapshotPending(p) }); }
      if (!snapshot) warnings.push('No hay una foto de rentabilidad preparada para este mes. El margen se muestra sin datos.');
    } else warnings.push(access.canMargin ? 'No hay datos de margen disponibles.' : 'El margen está oculto porque no tienes permiso para Rentabilidad.');
    if (services.some(s => s.start === null)) warnings.push('Algunos contratos no tienen fecha de alta: sus avisos requieren revisión.');
    warnings.push('Las coincidencias de servicio son avisos para revisar, no prueban que sea el mismo tenant o contrato. Las unidades no se inventan cuando no están en la fuente.');
    warnings.push('Las líneas importadas no acreditan por sí solas que se haya recibido todo el mes de ISP. Una línea ausente aparece como revisión de facturación, no como servicio definitivamente no facturado.');
    const result = summarize(companies, invoices, services, margins, month);
    return { group, companies, ...result, alerts: observedAlerts(companies, services, billed, month, { available: tables[0]?.lines === true, invalid: invalidLines }), services, warnings: [...new Set(warnings)], month, previousMonth: prev, sourceAt };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 60000 });
}
