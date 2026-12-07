/** Query cerrada del modo anual: nunca se combina con mes, contrato o recálculo. */
export function parsePublishedPeriodQuery(params: URLSearchParams, kind: 'page' | 'api' = 'page'): string {
  const allowed = kind === 'api' ? ['period', 'view'] : ['period'];
  if ([...params.keys()].some(key => !allowed.includes(key) || params.getAll(key).length !== 1)) throw Error('PUBLISHED_PERIOD_QUERY_INVALID');
  if (kind === 'api' && params.get('view') !== 'published-period') throw Error('PUBLISHED_PERIOD_QUERY_INVALID');
  const year = params.get('period');
  if (!year || !/^20\d{2}$/.test(year)) throw Error('PUBLISHED_PERIOD_QUERY_INVALID');
  return year;
}

export function publishedPeriodHref(year: string, hash = ''): string {
  if (!/^20\d{2}$/.test(year)) throw Error('PUBLISHED_PERIOD_QUERY_INVALID');
  const view = hash.replace(/^#/, '');
  return `/admin/rentabilidad?${new URLSearchParams({ period: year })}${['resumen', 'productos', 'clientes', 'draxton'].includes(view) ? `#${view}` : ''}`;
}
