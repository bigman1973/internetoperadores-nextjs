import 'server-only';
import { assertMayoristaRuntime } from './mayorista-store';
import { assertMayoristaOwner } from './mayorista';
import { RentabilidadError } from './types';
import { projectIspMaterialLines } from '../area1/isp-material-lines';
import { materialTargetIdentityMatches } from '../area1/isp-material-probe';

type Projection = ReturnType<typeof projectIspMaterialLines>;
export type InstallationMaterialIspErrorCode = 'ISP_READ_FAILED' | 'ISP_RESPONSE_INVALID' | 'ISP_IDENTITY_MISMATCH' | 'ISP_LINES_INVALID';
export type InstallationMaterialIspInvoice = Readonly<{
  saleId: string; number: string; date: string; baseCents: number;
  status: 'READ' | 'ERROR'; detailState: Projection['detailState'] | null;
  lines: Projection['lines']; costStatus: 'PENDING'; costCents: null;
  errorCode: InstallationMaterialIspErrorCode | null;
}>;
export type InstallationMaterialIspDTO = Readonly<{
  schema: 'instalaciones-material-isp-20261205-v1';
  scope: Readonly<{ year: 2026; limit: 15; series: 'INST'; noMayorista: true; readOnly: true; concurrency: 2; retries: 0 }>;
  status: 'COMPLETE' | 'PARTIAL' | 'FAILED'; costStatus: 'PENDING'; costCents: null;
  invoices: readonly InstallationMaterialIspInvoice[];
  counters: Readonly<{ expected: 15; attempted: 15; succeeded: number; failed: number; lines: number; pendingCost: 15 }>;
}>;

// Mirror of the CLOSED transport target order, not a selector supplied by the UI.
// Only number + identity digest; no upstream clients, PII, dates/bases or new IDs.
// Fail closed BEFORE network if the native pilot changes. The client separately
// authenticates every returned header against this same accredited identity.
const TARGETS = Object.freeze([
  ['INST26/105', 'c66283ac22ea12cb83ebb45e222262fdec82b256bef6f587d10eaed2d7fb1afb'],
  ['INST26/40', 'eb03af69cb40d3c0af259500890bc5a81ca073ec500817d27bab81b4f8249d70'],
  ['INST26/25', 'bcf050a167296c6b28c2eeda1739fe097e42de35adff6f922dd3119c22331193'],
  ['INST26/114', 'bafdbe51e42ed55af2d4b9ea3d4a078ad7ab640665da3d3cc8988ec5915f5660'],
  ['INST26/94', 'd99d34448df1b3bc476ae214933a075648b76c8b1235a2edc1c7209d749d57e9'],
  ['INST26/128', 'bda39e1f19a362eb8a162e0944789b383049179ca162a48ff398ed2a871db407'],
  ['INST26/43', 'd40b6f4bbb831f52f041dc026b5f65d008d4d5a2fe5689b3b0106fc436af5581'],
  ['INST26/127', 'bb026d19f87de5eacfbd0268634b2bf4687cfeb6933bce4f4a6bdc2bee8548e8'],
  ['INST26/53', '44a37dce369df2c7ecebb3d6c959353d706bd3085e886307fd5f199da0f18dd6'],
  ['INST26/126', '978295229e1c1a43dad976e163c4883b26ed132b355bffa0f75d8b4d70f87304'],
  ['INST26/123', '72a530a95e93339bcb136912222580d052fb2e0196c34527dc2f3440586fcc20'],
  ['INST26/129', '5c8167cf1ffc609ec04bdd5f86cd090717fdbc7ea009ca42542613ebb279c8f9'],
  ['INST26/41', '07f32ae65287810423dc476394cf47ea8a537fff6352e550bcd4e02cfaa2b95e'],
  ['INST26/1', 'a4beefa0237a56b8957fc8ee00f28eacf1cce7560f79014656ea361406cc6157'],
  ['INST26/62', '93535e51185f3014dd715bec8052f960b48925f4fdd5cc4ed44b5aa584c04ad9'],
] as const);
function assertAccess(actorId: number) {
  assertMayoristaRuntime(); assertMayoristaOwner(actorId);
  // This bounded integration is authorized for native SUPER_ADMIN 3 only.
  if (actorId !== 3) throw new RentabilidadError('MAYORISTA_OWNER_REQUIRED', 403);
}
function censusConflict(): never { throw new RentabilidadError('INSTALLATION_MATERIAL_ISP_CENSUS_CHANGED', 409); }
function baseText(cents: number): string {
  const value = BigInt(cents);
  return `${value / BigInt(100)}.${(value % BigInt(100)).toString().padStart(2, '0')}`;
}
function matchesBase(text: string, cents: number): boolean {
  // Exact millionths, not rounding or a tax/line/cost interpretation.
  if (!/^-?(?:0|[1-9]\d{0,11})(?:[.,]\d{1,6})?$/.test(text)) return false;
  const [whole, fraction = ''] = text.replace(/^-/, '').split(/[.,]/);
  const units = (BigInt(whole) * BigInt(1_000_000) + BigInt(fraction.padEnd(6, '0'))) * BigInt(text.startsWith('-') ? -1 : 1);
  return units === BigInt(cents) * BigInt(10_000);
}
/** Explicit GET view ONLY. Never called from report/SSR/summary/global source.
 * getInstallationMaterialPilot closes its existing RO transaction (and repeats
 * the live active SUPER_ADMIN check) before the client is even imported.
 * No cache, writes, exports, sessions, retries, alternate client or fallback.
 */
export async function getInstallationMaterialIsp(year: number, actorId: number): Promise<InstallationMaterialIspDTO> {
  assertAccess(actorId);
  if (year !== 2026) throw new RentabilidadError('INSTALLATION_MATERIAL_ISP_YEAR_INVALID');
  const { getInstallationMaterialPilot } = await import('./instalaciones-material-store');
  const pilot = await getInstallationMaterialPilot(2026, actorId);
  if (pilot.scope.year !== 2026 || pilot.scope.limit !== 15 || pilot.scope.series !== 'INST'
    || pilot.scope.noMayorista !== true || pilot.scope.readOnly !== true || pilot.pilot15.length !== 15) censusConflict();
  const sales = pilot.pilot15.map(row => row.sale);
  if (new Set(sales.map(s => s.saleId)).size !== 15 || new Set(sales.map(s => s.number)).size !== 15) censusConflict();
  const census = TARGETS.map(([number, digest]) => {
    const sale = sales.find(s => s.number === number);
    if (!sale || sale.identityConflict !== false || !Number.isSafeInteger(sale.nativeId) || sale.nativeId! <= 0
      || sale.saleId !== `factura:${sale.nativeId}` || !Number.isSafeInteger(sale.baseCents) || sale.baseCents <= 0
      || !materialTargetIdentityMatches({ factura: sale.number, fecha: sale.date, base_imponible: baseText(sale.baseCents) }, number, digest)) censusConflict();
    // Pick only documentary identity; never propagate the sale/client object.
    return { saleId: sale.saleId, number: sale.number, date: sale.date, baseCents: sale.baseCents };
  });
  assertAccess(actorId);
  const { createIspAdvancedClient } = await import('../area1/isp-advanced-client');
  const client = createIspAdvancedClient({ maxRetries: 0 });
  const invoices: InstallationMaterialIspInvoice[] = new Array(15);
  let cursor = 0;
  async function worker() {
    for (;;) {
      const index = cursor++;
      if (index >= census.length) return;
      const sale = census[index];
      let errorCode: InstallationMaterialIspErrorCode = 'ISP_READ_FAILED';
      try {
        const response = await client.readMaterialTarget({ objetivo: index + 1, variante: 'pagina-minima' });
        errorCode = 'ISP_RESPONSE_INVALID';
        if (response.operation !== 'facturas_avanzadas' || response.truncated !== false || response.attempts !== 1
          || response.returnedRecords !== 1 || response.receivedRecords !== 1 || !Array.isArray(response.records) || response.records.length !== 1) throw new Error('CLOSED_RESPONSE_REQUIRED');
        errorCode = 'ISP_LINES_INVALID';
        const projected = projectIspMaterialLines(response.records[0]);
        errorCode = 'ISP_IDENTITY_MISMATCH';
        if (projected.header.number !== sale.number || projected.header.date !== sale.date || !matchesBase(projected.header.baseText, sale.baseCents)) throw new Error('NATIVE_IDENTITY_REQUIRED');
        invoices[index] = { ...sale, status: 'READ', detailState: projected.detailState, lines: projected.lines,
          costStatus: 'PENDING', costCents: null, errorCode: null };
      } catch {
        // Never disclose upstream code/message/stack/evidence, raw row or PII.
        invoices[index] = { ...sale, status: 'ERROR', detailState: null, lines: [], costStatus: 'PENDING', costCents: null, errorCode };
      }
    }
  }
  // Exactly 15 closed reads for an accredited census, max 2 in flight. Even
  // partial failures are retained, without retries or suppressing other targets.
  await Promise.all([worker(), worker()]);
  const succeeded = invoices.filter(row => row.status === 'READ').length;
  return {
    schema: 'instalaciones-material-isp-20261205-v1',
    scope: { year: 2026, limit: 15, series: 'INST', noMayorista: true, readOnly: true, concurrency: 2, retries: 0 },
    status: succeeded === 15 ? 'COMPLETE' : succeeded === 0 ? 'FAILED' : 'PARTIAL', costStatus: 'PENDING', costCents: null,
    invoices, counters: { expected: 15, attempted: 15, succeeded, failed: 15 - succeeded,
      lines: invoices.reduce((sum, row) => sum + row.lines.length, 0), pendingCost: 15 },
  };
}
