import { z } from 'zod';
import { sourceHash, moneyToCents, RentabilidadError } from './types';
import { assertPublicAnalyticalPayload } from './production-publication-read';
import type { PublicBusinessMonthlyCost } from './bloques-public-costs';

export const PRODUCTION_BLOCKS_YEAR_SCHEMA = 'io-business-blocks-public-year-20261205-v1' as const;
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const amount = z.number().finite().refine(n => Number.isSafeInteger(Math.round(n * 100))).nullable();
const month = z.string().regex(/^2026-(0[1-9]|1[0-2])$/);
const sourceSchema = z.object({ sourceId: z.union([z.string().min(1).max(160), z.number().int().safe()]), amount, status: z.literal('REAL') }).strict();
const productSchema = z.object({
  product: z.string().min(1).max(120), rawIncome: amount, rawCost: amount, rawEstimatedCost: amount,
  pending: z.boolean(), pendingCost: z.boolean(), costPending: z.boolean(), status: z.string().max(80),
  knownIncome: amount, knownCost: amount, hasCost: z.boolean(), incomeOneOff: amount,
  sources: z.array(sourceSchema).max(10000),
}).strict();
const costSchema = z.object({ cost: amount, knownCost: z.number().finite(), complete: z.boolean(),
  includesInternetDraxton: z.literal(false), includesCommercialCommission: z.literal(true), includesSharedPersonalPool: z.literal(false),
  state: z.enum(['ESTIMADO', 'PENDIENTE']), sourceHash: hash,
}).strict().superRefine((value, ctx) => {
  if (value.complete !== (value.cost !== null) || value.state !== (value.complete ? 'ESTIMADO' : 'PENDIENTE') || value.cost !== null && value.cost < 0 || value.knownCost < 0 || value.cost !== null && value.knownCost > value.cost)
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'PUBLIC_COST_COVERAGE_INVALID' });
});
const projectReferenceSchema = z.object({ key: z.literal('draxton:billing:20261202:noviembre'), enabled: z.boolean(),
  schema: z.literal('draxton-billing-supplement-20261202-v1'),
  projects: z.array(z.object({ invoiceNumber: z.string().max(100), date: z.string().regex(/^2026-\d{2}-\d{2}$/), base: z.number().finite() }).strict()).max(100),
}).strict();
const sourceMetadataSchema = z.object({ environment: z.literal('PRODUCTION'), database: z.literal('railway'),
  snapshotId: z.string().uuid(), snapshotMonth: month, snapshotVersion: z.number().int().positive(), sourceHash: hash,
}).strict();
const schema = z.object({ schema: z.literal(PRODUCTION_BLOCKS_YEAR_SCHEMA), year: z.literal(2026), preparedAt: z.string().datetime({ offset: true }),
  source: sourceMetadataSchema,
  monthly: z.array(z.object({ month, products: z.array(productSchema).max(200) }).strict()).length(12),
  monthlyCosts: z.record(costSchema), projectReferences: z.array(projectReferenceSchema).max(1),
  scopeContracts: z.array(z.object({ contractCode: z.string().min(1).max(160), product: z.string().max(120), description: z.string().max(2000), tariff: z.string().max(2000) }).strict()).max(100000),
  fingerprint: hash,
}).strict();
export type ProductionBlocksPublicYear = z.infer<typeof schema>;

/** Public carrier only. No arbitrary record is trusted merely because the outer envelope accepts it. */
export function validateProductionBlocksPublicYear(raw: unknown): ProductionBlocksPublicYear {
  assertPublicAnalyticalPayload(raw);
  const value = schema.parse(raw);
  const expected = Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, '0')}`);
  if (JSON.stringify(value.monthly.map(m => m.month)) !== JSON.stringify(expected) || JSON.stringify(Object.keys(value.monthlyCosts).sort()) !== JSON.stringify(expected))
    throw new RentabilidadError('RENTABILIDAD_PUBLIC_YEAR_COVERAGE_REQUIRED', 409);
  for (const item of value.monthly) if (new Set(item.products.map(p => p.product)).size !== item.products.length)
    throw new RentabilidadError('RENTABILIDAD_PUBLIC_YEAR_DUPLICATE_PRODUCT', 409);
  if (new Set(value.scopeContracts.map(c => c.contractCode)).size !== value.scopeContracts.length)
    throw new RentabilidadError('RENTABILIDAD_PUBLIC_YEAR_DUPLICATE_CONTRACT', 409);
  const { fingerprint, ...semantic } = value;
  if (sourceHash(semantic) !== fingerprint) throw new RentabilidadError('RENTABILIDAD_PUBLIC_YEAR_HASH_MISMATCH', 409);
  return value;
}
const numeric = (v: unknown): number | null => typeof v === 'number' && Number.isFinite(v) ? v : null;
const rawValue = (row: any, name: string) => Object.prototype.hasOwnProperty.call(row, `raw${name[0].toUpperCase()}${name.slice(1)}`) ? row[`raw${name[0].toUpperCase()}${name.slice(1)}`] : row[name];

/** Pure allowlist projection. Caller owns private SA/RO preparation; the graph itself is never persisted. */
export function buildProductionBlocksPublicYear(report: any, monthlyCosts: Record<string, PublicBusinessMonthlyCost>, source: ProductionBlocksPublicYear['source'], preparedAt: string): ProductionBlocksPublicYear {
  const monthly = (report.monthly ?? []).map((m: any) => ({ month: m.month,
    products: (m.products ?? []).map((p: any) => ({ product: String(p.product), rawIncome: numeric(rawValue(p, 'income')), rawCost: numeric(rawValue(p, 'cost')),
      rawEstimatedCost: numeric(rawValue(p, 'estimatedCost')), pending: p.pending === true, pendingCost: p.pendingCost === true, costPending: p.costPending === true,
      status: typeof p.status === 'string' ? p.status : 'PENDIENTE', knownIncome: numeric(p.knownIncome), knownCost: numeric(p.knownCost), hasCost: p.hasCost === true, incomeOneOff: numeric(p.incomeOneOff),
      sources: (p.sources ?? []).filter((s: any) => s.status === 'REAL' && s.sourceId != null).map((s: any) => ({ sourceId: s.sourceId, amount: numeric(s.amount), status: s.status })),
    })),
  }));
  const refs = (report.references ?? []).filter((r: any) => r.key === 'draxton:billing:20261202:noviembre' && r.schema === 'draxton-billing-supplement-20261202-v1');
  const projectReferences = refs.map((r: any) => ({ key: r.key, enabled: r.enabled === true, schema: r.schema,
    projects: (r.projects ?? []).map((p: any) => {
      const cents = moneyToCents(String(p.base));
      if (!Number.isSafeInteger(Number(cents))) throw new RentabilidadError('RENTABILIDAD_PUBLIC_YEAR_AMOUNT_INVALID', 409);
      return { invoiceNumber: p.invoiceNumber, date: p.date, base: Number(cents) / 100 };
    }),
  }));
  const scopeContracts = (report.contracts ?? []).map((c: any) => ({ contractCode: String(c.contractCode), product: String(c.product ?? ''), description: String(c.description ?? ''), tariff: String(c.tariff ?? '') }));
  const semantic = { schema: PRODUCTION_BLOCKS_YEAR_SCHEMA, year: 2026 as const, preparedAt, source, monthly, monthlyCosts, projectReferences, scopeContracts };
  return validateProductionBlocksPublicYear({ ...semantic, fingerprint: sourceHash(semantic) });
}
