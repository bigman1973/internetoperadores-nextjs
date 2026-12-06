/** Servicio interno, sin endpoint, sesión sintética, override de ALS ni Prisma inyectable.
 * Importa el singleton real instrumentado. No ejecutar desde navegador.
 * La autorización del llamador es la autorización existente de Víctor: no es una
 * capability HTTP. El padre acredita la fuente con lecturas RO, fuera del servicio.
 */
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { acquireIspOrigenFenceTx, runWithIspSourceWriteTx } from '@/lib/isp-origen-server';
import { assertMayoristaOwner } from '@/lib/rentabilidad/mayorista';
import {
  IDENTITY_REPAIR_SCHEMA, INST140_TARGET, FACTURA_REPAIR_SELECT, EMITIDA_REPAIR_SELECT,
  planIdentityRepair, validateAccreditedSource, assertRepairAfter, assertRepairCas,
  repairAuditId, repairFail, repairHash, stateHash, contentHash, canonicalRepairValue,
  type AccreditedIdentitySource, type IdentityRepairTarget, type RepairState,
} from './isp-identity-repair-core';

const ACTION = 'ISP_IDENTIDAD_REPARACION_CONTROLADA';
const SOURCE_TYPE = 'isp_factura_identidad';
export type IdentityRepairReceipt = Readonly<{
  status: 'APPLIED' | 'REPLAYED' | 'UNCHANGED'; auditId: string | null;
  beforeHash: string; afterHash: string; writes: number;
}>;
function assertOwner(actorId: number, write: boolean): void {
  if (typeof window !== 'undefined' || actorId !== 3) repairFail('IDENTITY_REPAIR_OWNER_REQUIRED');
  assertMayoristaOwner(actorId);
  // Keep existing deployment-wide guards. Never set/unset env or session settings.
  if (write && (process.env.IO_PRODUCTION_READ_ONLY === '1' || process.env.FINANCE_DEPLOYMENT_READ_ONLY === '1')) repairFail('RENTABILIDAD_READ_ONLY');
}
async function lockLiveOwner(tx: Prisma.TransactionClient, actorId: number): Promise<void> {
  const rows = await tx.$queryRaw<Array<{ id: number }>>(Prisma.sql`
    SELECT id FROM usuarios_admin WHERE id=${actorId} AND activo=true AND rol::text='SUPER_ADMIN' LIMIT 1 FOR SHARE
  `);
  if (rows.length !== 1 || rows[0].id !== 3) repairFail('IDENTITY_REPAIR_OWNER_REQUIRED');
}
async function readPair(tx: Prisma.TransactionClient, target: IdentityRepairTarget, lock: boolean): Promise<RepairState> {
  if (lock) {
    // Tagged bound SQL only for locks. No raw DML, FK writes or session changes.
    const f = await tx.$queryRaw<Array<{ id: number }>>(Prisma.sql`SELECT id FROM facturas WHERE id=${target.facturaId} LIMIT 1 FOR UPDATE`);
    const fi = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`SELECT id FROM facturas_emitidas WHERE id=${target.facturaEmitidaId} LIMIT 1 FOR UPDATE`);
    if (f.length !== 1 || fi.length !== 1) repairFail('IDENTITY_REPAIR_PAIR_NOT_FOUND');
  }
  const factura = await tx.factura.findUnique({ where: { id: target.facturaId }, select: FACTURA_REPAIR_SELECT });
  const emitida = await tx.facturaEmitida.findUnique({ where: { id: target.facturaEmitidaId }, select: EMITIDA_REPAIR_SELECT });
  if (!factura || !emitida) repairFail('IDENTITY_REPAIR_PAIR_NOT_FOUND');
  const collisions = await tx.facturaEmitida.findMany({
    where: { OR: [{ idExterno: String(target.ispGestionId) }, { facturaISPId: target.facturaId }] },
    select: { id: true }, take: 3,
  });
  if (collisions.length !== 1 || collisions[0].id !== target.facturaEmitidaId) repairFail('IDENTITY_REPAIR_COLLISION');
  return { factura, emitida };
}
function auditMatches(data: any, auditId: string, expectedHash: string, sourceHash: string, current: RepairState, target: IdentityRepairTarget, motivo: string): boolean {
  return data?.schema === IDENTITY_REPAIR_SCHEMA && data?.auditId === auditId
    && data?.motivo === motivo && data?.actorId === 3
    && data?.sourceHash === sourceHash && data?.beforeHash === expectedHash
    && repairHash(data?.target) === repairHash(target)
    && data?.afterHash === stateHash(current)
    && data?.afterContentHash === contentHash(current)
    && data?.noAcreditaCobro === true;
}
/** RO prepare: returns only hashes/IDs, never fetches ISP or mutates a persisted row.
 * Use precisely this source/evidence again for apply; a new source read means a
 * new preparation. Readonly stays database-enforced inside this callback.
 */
export async function prepareIspIdentityRepair(input: {
  actorId: number; target: IdentityRepairTarget; source: AccreditedIdentitySource;
}): Promise<{ expectedHash: string; sourceHash: string; expectedAfterContentHash: string; changed: boolean }> {
  assertOwner(input.actorId, false);
  const source = canonicalRepairValue(input.source) as AccreditedIdentitySource;
  const target = Object.freeze({ ...input.target });
  return prisma.$transaction(async tx => {
    await tx.$executeRaw`SET TRANSACTION READ ONLY`;
    const actor = await tx.usuarioAdmin.findUnique({ where: { id: input.actorId }, select: { id: true, activo: true, rol: true } });
    if (actor?.id !== 3 || actor.activo !== true || actor.rol !== 'SUPER_ADMIN') repairFail('IDENTITY_REPAIR_OWNER_REQUIRED');
    const plan = planIdentityRepair(target, source, await readPair(tx, target, false));
    return { expectedHash: plan.beforeHash, sourceHash: plan.sourceHash, expectedAfterContentHash: plan.expectedAfterContentHash, changed: plan.changed };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, maxWait: 15000, timeout: 30000 });
}
/** Reusable controlled repair of exactly one explicitly authorised pair.
 * No exported FromTransaction entry: errors cannot be swallowed and then committed
 * by a caller. P2034/serialization failures are propagated; do NOT auto-reprepare.
 * Replaying the same successful input returns its receipt with zero writes.
 */
export async function applyIspIdentityRepair(input: {
  actorId: number; target: IdentityRepairTarget; source: AccreditedIdentitySource; expectedHash: string; motivo: string;
}): Promise<IdentityRepairReceipt> {
  assertOwner(input.actorId, true);
  // Snapshot input before the first await: caller mutation cannot change approval.
  const source = canonicalRepairValue(input.source) as AccreditedIdentitySource;
  const target = Object.freeze({ ...input.target });
  const expectedHash = input.expectedHash;
  const motivo = input.motivo;
  if (typeof motivo !== 'string' || !motivo.trim() || motivo.length > 2000 || /[\u0000-\u001f\u007f]/.test(motivo)) repairFail('IDENTITY_REPAIR_REASON_REQUIRED');
  const accredited = validateAccreditedSource(source, target);
  const auditId = repairAuditId(expectedHash, accredited.sourceHash, target, motivo);
  return prisma.$transaction(async tx => {
    assertOwner(input.actorId, true);
    await acquireIspOrigenFenceTx(tx);
    await lockLiveOwner(tx, input.actorId);
    const before = await readPair(tx, target, true);
    const prior = await tx.rentabilidadAuditoria.findUnique({
      where: { id: auditId }, select: { id: true, usuarioId: true, accion: true, facturaEmitidaId: true, fuenteId: true, tipoFuente: true, datos: true },
    });
    const plan = planIdentityRepair(target, source, before);
    if (prior) {
      if (prior.usuarioId !== 3 || prior.accion !== ACTION || prior.facturaEmitidaId !== target.facturaEmitidaId
        || prior.fuenteId !== String(target.ispGestionId) || prior.tipoFuente !== SOURCE_TYPE
        || !auditMatches(prior.datos, auditId, expectedHash, plan.sourceHash, before, target, motivo) || plan.changed) repairFail('IDENTITY_REPAIR_REPLAY_CONFLICT');
      return { status: 'REPLAYED', auditId, beforeHash: expectedHash, afterHash: stateHash(before), writes: 0 };
    }
    assertRepairCas(expectedHash, before);
    if (!plan.changed) return { status: 'UNCHANGED', auditId: null, beforeHash: expectedHash, afterHash: expectedHash, writes: 0 };
    // Four customer identity fields follow ISP; invoice IDs/FKs remain untouched.
    // Never send amounts, dates, payment metadata, banks, links or remesa fields.
    if (plan.facturaChanged) await runWithIspSourceWriteTx('isp-facturas', tx, async writerTx => {
      await writerTx.factura.update({ where: { id: target.facturaId }, data: plan.facturaData });
    });
    // The real existing validator requires all 10 fiscal fields. Eight have been
    // checked against the locked preimage/source and are resent byte/value equal.
    // It re-reads Factura in this SAME tx after the update above.
    if (plan.emitidaChanged) await runWithIspSourceWriteTx('isp-facturas', tx, async writerTx => {
      await writerTx.facturaEmitida.update({ where: { id: target.facturaEmitidaId }, data: plan.emitidaData });
    }, { facturaISPId: target.facturaId, idExterno: String(target.ispGestionId) });
    const after = await readPair(tx, target, false);
    assertRepairAfter(plan, after);
    assertOwner(input.actorId, true);
    await lockLiveOwner(tx, input.actorId);
    const afterHash = stateHash(after);
    // One native rentabilidad audit for both representations, same exact tx.
    // Existing B7 history and event ledgers are NOT read, inserted, edited or deleted.
    await tx.rentabilidadAuditoria.create({ data: {
      id: auditId, usuarioId: 3, accion: ACTION, facturaEmitidaId: target.facturaEmitidaId,
      fuenteId: String(target.ispGestionId), tipoFuente: SOURCE_TYPE,
      datos: canonicalRepairValue({
        schema: IDENTITY_REPAIR_SCHEMA, auditId, actorId: 3, motivo, target,
        sourceHash: plan.sourceHash, sourceInvoiceHash: plan.sourceInvoiceHash, evidence: plan.evidence,
        sourceIdentity: plan.customer, beforeHash: expectedHash, afterHash,
        afterContentHash: contentHash(after), before, after,
        changedFields: {
          factura: Object.keys(plan.facturaData).filter(k => (before.factura as any)[k] !== (after.factura as any)[k]),
          emitida: ['cliente', 'cif'].filter(k => (before.emitida as any)[k] !== (after.emitida as any)[k]),
        },
        noAcreditaCobro: true, noDocumentIdsDatesAmountsPaymentBankOrB7Change: true,
      }) as Prisma.InputJsonObject,
    } });
    // Re-read after INSERT too: any trigger-induced source drift rolls all back.
    const verified = await readPair(tx, target, false);
    if (stateHash(verified) !== afterHash) repairFail('IDENTITY_REPAIR_POST_AUDIT_DRIFT');
    return { status: 'APPLIED', auditId, beforeHash: expectedHash, afterHash,
      writes: Number(plan.facturaChanged) + Number(plan.emitidaChanged) + 1 };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, maxWait: 15000, timeout: 60000 });
}
/** Exact convenience entry for the current authorisation. No wildcard/batch API. */
export async function applyInst140IdentityRepair(input: {
  actorId: number; source: AccreditedIdentitySource; expectedHash: string;
}): Promise<IdentityRepairReceipt> {
  return applyIspIdentityRepair({ ...input, target: INST140_TARGET, motivo: 'ISP manda' });
}
