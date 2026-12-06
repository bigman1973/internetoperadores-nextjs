import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
import { buildBusinessBlocks, type BusinessBlocksInput } from '../lib/rentabilidad/bloques';
import { zoomInvoiceMonthCosts } from '../lib/rentabilidad/meeting-reader';
import { recoverNativeMirrorProjects, MEETING_POLICY } from '../lib/rentabilidad/meeting-policy';

/** Finite offline calculation. Reads only explicit JSON extracts, never env, credentials, a DB or a writer.
 * Usage: tsx scripts/meeting-production-expectation.ts accepted-input.json verified-sources.json output.json */
export function meetingExpectedInput(captured: any, sources: any): BusinessBlocksInput {
  const input: BusinessBlocksInput = structuredClone(captured.input);
  assert.equal(captured.baselineMonthlyExact, true, 'Accepted baseline comparison required');
  assert.equal(captured.sourceWrites, 0); assert.equal(sources.sourceWrites, 0);
  assert.ok(Array.isArray(sources.westelco) && Array.isArray(sources.draxton));
  const rows = input.sales.map(s => {
    const proof = sources.draxton.find((r: any) => r.native_id === s.nativeId);
    return { ...s, native_id: s.nativeId!, isp_gestion_id: proof?.isp_gestion_id ?? s.ispId,
      issued_id: s.issuedId, number: s.number, series: s.series, date: s.date, base: s.base, total: s.total,
      client_name: s.clientName, nif: proof?.nif, identity_conflict: s.identityConflict, project_id: s.projectId };
  });
  const mirrors = sources.draxton.filter((s: any) => ['52371','53140'].includes(String(s.isp_gestion_id))).map((s: any) => ({ issued_id: s.issued_id, isp_id: s.id_externo,
    number: s.mirror_number, series: s.mirror_series, date: s.mirror_date, base: s.mirror_base, total: s.mirror_total,
    client_name: s.mirror_name, nif: s.mirror_nif, native_fk: s.native_fk, project_id: s.project_id }));
  input.sales = recoverNativeMirrorProjects(rows, mirrors).map(s => ({ ...s, ispId: s.isp_gestion_id == null ? null : Number(s.isp_gestion_id),
    issuedId: s.issued_id, projectId: s.project_id, projectEvidence: s.projectEvidence || !!s.project_id, identityConflict: s.identity_conflict }));
  input.zoomInvoiceCostsByMonth = zoomInvoiceMonthCosts(sources.westelco, input.report.period.slice(0,4));
  return input;
}
export function meetingExpectation(captured: any, sources: any) {
  const input = meetingExpectedInput(captured, sources);
  const result = buildBusinessBlocks({ ...input, report: { ...input.report, period: '2026-12' } });
  const rows = result.months.map(p => ({ month: p.month, periodState: p.periodState ?? null,
    draxton: p.blocks.find(b => b.id === 'DRAXTON_RECURRENTE'), installations: p.blocks.find(b => b.id === 'INSTALACIONES_PROYECTOS'),
    total: p.total, zoomInvoiceCost: input.zoomInvoiceCostsByMonth?.[p.month!] }));
  return { policy: MEETING_POLICY, engine: result.engine, sourceWrites: 0, cacheWrites: 0, basis: 'EXACT_ACCEPTED_PRODUCTION_INPUT_PLUS_VERIFIED_RO_NATIVE_SOURCES', rows, ytd: result.ytd, documents: result.documents };
}
if (process.argv[1]?.endsWith('meeting-production-expectation.ts')) {
  const [captured, sources, output] = process.argv.slice(2);
  if (!captured || !sources || !output) throw Error('EXPLICIT_INPUT_SOURCES_OUTPUT_REQUIRED');
  const result = meetingExpectation(JSON.parse(readFileSync(resolve(captured),'utf8')), JSON.parse(readFileSync(resolve(sources),'utf8')));
  writeFileSync(resolve(output), JSON.stringify(result,null,2)+'\n', { mode: 0o600 });
  console.log(JSON.stringify({ engine: result.engine, output: resolve(output), sourceWrites: 0, cacheWrites: 0, rows: result.rows.map(r => ({ month:r.month, afterPersonal:r.total.afterPersonal, draxtonMargin:r.draxton?.margin, zoomCost:r.zoomInvoiceCost?.cost })), ytd: result.ytd.total },null,2));
}
