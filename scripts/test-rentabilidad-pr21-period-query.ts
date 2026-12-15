import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parsePublishedPeriodQuery, publishedPeriodHref } from '../app/admin/rentabilidad/published-period-query';

test('PR21 año compartible estricto, sin mes/contrato ni parámetros ajenos', () => {
  assert.equal(parsePublishedPeriodQuery(new URLSearchParams('period=2026')), '2026');
  assert.equal(parsePublishedPeriodQuery(new URLSearchParams('view=published-period&period=2026'), 'api'), '2026');
  for (const query of ['period=', 'period=2026-11', 'period=2026&period=2026', 'period=2026&month=2026-11', 'period=2026&mode=real', 'period=2026&mode=contratado', 'period=2026&snapshot=x', 'period=2026&recalculate=1', 'period=2026&year=2026', 'period=1999']) assert.throws(() => parsePublishedPeriodQuery(new URLSearchParams(query)), /PUBLISHED_PERIOD_QUERY_INVALID/);
  for (const query of ['period=2026', 'period=2026&view=other', 'period=2026&view=published-period&view=published-period']) assert.throws(() => parsePublishedPeriodQuery(new URLSearchParams(query), 'api'));
});
test('PR21 conserva sólo pestañas anuales admitidas en el enlace', () => {
  assert.equal(publishedPeriodHref('2026', '#productos'), '/admin/rentabilidad?period=2026#productos');
  assert.equal(publishedPeriodHref('2026', 'clientes'), '/admin/rentabilidad?period=2026#clientes');
  assert.equal(publishedPeriodHref('2026', '#draxton'), '/admin/rentabilidad?period=2026#draxton');
  assert.equal(publishedPeriodHref('2026', '#imputaciones'), '/admin/rentabilidad?period=2026');
  assert.throws(() => publishedPeriodHref('2026<script>'));
});
test('PR21 selección anual resuelve antes del motor y del fallback mensual, con ACL vigente', () => {
  const page = readFileSync('app/admin/rentabilidad/page.tsx', 'utf8');
  assert(page.includes('readPublishedPeriodSummaryWithStatus(year)'));
  assert(page.indexOf('await requireRentabilidadPage()') < page.indexOf('readPublishedPeriodSummaryWithStatus(year)'));
  assert(page.indexOf('readPublishedPeriodSummaryWithStatus(year)') < page.indexOf('await getRentabilidadReport(month, mode)'));
  const branch = page.slice(page.indexOf('if (params.period !== undefined)'), page.indexOf('const costReview ='));
  assert(!/\b(?:getRentabilidadReport|prepare\w*Year|publish\w*Year|recalculate)\s*\(/.test(branch));
  assert.match(branch, /initialSummary=\{summary\}/);
  assert.match(branch, /publicationStatus=\{publicationStatus\}/);
  const api = readFileSync('app/api/admin/rentabilidad/route.ts', 'utf8');
  assert(api.indexOf('await requireRentabilidadAdmin()') < api.indexOf('readPublishedPeriod(year)'));
  assert(api.indexOf('readPublishedPeriod(year)') < api.indexOf('parseQuery(req)'));
  assert(api.includes("parsePublishedPeriodQuery(req.nextUrl.searchParams, 'api')"));
});
