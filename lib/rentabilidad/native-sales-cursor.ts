/** Default Stage pagination for the native invoice census only (bloques-reader).
 * The caller STILL owns URL proof, runtime DB/user/RO identity and RepeatableRead tx.
 * Other censuses retain their existing pagination; no query/guard/source pin is removed.
 * No SQL or side effects at import, no customer/document data stored outside caller memory. */
export async function readNativeSalesCursorPages<T extends { native_id: number }>(
  query: (sql: string, args: unknown[]) => Promise<T[]>,
  baseSql: string,
  args: [string, string],
  assertSelect: (sql: string) => void,
  maxRows = 100000,
): Promise<T[]> {
  if (!/^SELECT f\.id AS native_id\b/.test(baseSql.trim()) || !/\sORDER BY f\.id\s*$/.test(baseSql)
    || !/WHERE f\.fecha >= \$1::date AND f\.fecha < \$2::date/.test(baseSql)
    || /\bLIMIT\b|\bOFFSET\b|\$3|;/.test(baseSql) || args.length !== 2
    || !args.every(a => /^20\d{2}-\d{2}-\d{2}$/.test(a))
    || !Number.isSafeInteger(maxRows) || maxRows < 1 || maxRows > 100000) throw Error('NATIVE_CURSOR_QUERY_INVALID');
  const sql = baseSql.replace(/\sORDER BY f\.id\s*$/, ' AND f.id > $3::integer ORDER BY f.id LIMIT 500');
  assertSelect(sql);
  const firstSql = `${baseSql} LIMIT 500`; assertSelect(firstSql);
  const rows: T[] = []; let cursor: number | undefined;
  for (;;) {
    const page = await query(cursor === undefined ? firstSql : sql, cursor === undefined ? args : [...args, cursor]);
    if (page.length > 500 || rows.length + page.length > maxRows) throw Error('NATIVE_CURSOR_CENSUS_INCOMPLETE');
    for (const row of page) {
      if (!Number.isSafeInteger(row.native_id) || (cursor !== undefined && row.native_id <= cursor) || row.native_id > 2147483647 || row.native_id < -2147483648) throw Error('NATIVE_CURSOR_IDENTITY_INVALID');
      cursor = row.native_id; rows.push(row);
    }
    if (page.length < 500) return rows;
  }
}
