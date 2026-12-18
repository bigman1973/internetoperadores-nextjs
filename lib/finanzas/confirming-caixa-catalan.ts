import type { ConfirmingParseResult, BBVACesionPositionalText } from './confirming-parser';

type Item = BBVACesionPositionalText;
type Input = { fileName?: string; sourceHash?: string; pages?: readonly (readonly Item[])[] };
type Cell = Item & { end: number };
type Band = { y: number; items: Item[] };
const TOLERANCE = 2.5;
const compact = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/\s+/g, '');
const label = (s: string) => compact(s).replace(/[{}]/g, '');
const only = <T>(xs: readonly T[]): T | undefined => xs.length === 1 ? xs[0] : undefined;
const near = (a: number, b: number) => Math.abs(a - b) <= TOLERANCE;

/** This guard also reserves damaged Catalan tables: they must not fall through
 * to the historical Spanish parser and publish a partial result. No filename,
 * IBAN prefix or bank alias is classification evidence. */
export function isCaixaCatalanLiquidationContent(text: string, pages: readonly (readonly Item[])[] = []): boolean {
  const evidence = [text, pages.flat().map(i => i.text).join(' ')].map(compact);
  return evidence.some(s => s.includes('LIQUIDACIODECREDITSCEDITS')
    || ['ORDENANT', 'COMPTEBANCARI', 'DADESCOMISSIO'].every(marker => s.includes(marker)));
}

function bands(page: readonly Item[]): Band[] {
  const result: Band[] = [];
  for (const item of [...page].sort((a, b) => b.y - a.y || a.x - b.x)) {
    const last = result[result.length - 1];
    if (last && near(last.y, item.y)) last.items.push(item);
    else result.push({ y: item.y, items: [item] });
  }
  return result;
}

/** Join only adjacent fragments of the same physical cell. Overlapping tokens
 * remain separate and therefore cannot manufacture one unambiguous amount. */
function cells(items: readonly Item[]): Cell[] {
  const result: Cell[] = [];
  for (const i of [...items].sort((a, b) => a.x - b.x)) {
    const previous = result[result.length - 1];
    const gap = previous ? i.x - previous.end : Infinity;
    if (previous && gap >= -0.05 && gap <= 4) {
      previous.text += i.text;
      previous.end = i.x + i.width;
      previous.width = previous.end - previous.x;
    } else result.push({ ...i, end: i.x + i.width });
  }
  return result;
}

function cents(s: string): number | undefined {
  if (!/^(?:\d+|\d{1,3}(?:\.\d{3})+),\d{2}$/.test(s)) return undefined;
  const value = Number(s.replace(/\./g, '').replace(',', ''));
  return Number.isSafeInteger(value) && value >= 0 && value <= 2_147_483_647 ? value : undefined;
}

function civilDay(s: string, compactDate = false): string | undefined {
  const match = s.match(compactDate ? /^(\d{2})(\d{2})(\d{4})$/ : /^(\d{2})\.(\d{2})\.(\d{4})$/);
  if (!match) return undefined;
  const iso = `${match[3]}-${match[2]}-${match[1]}`;
  const date = new Date(`${iso}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === iso
    ? `${match[1]}/${match[2]}/${match[3]}` : undefined;
}

function writtenDay(s: string): string | undefined {
  const match = compact(s).match(/^(\d{1,2})DE([A-Z]+)DE(\d{4})$/);
  const months = ['GENER', 'FEBRER', 'MARC', 'ABRIL', 'MAIG', 'JUNY', 'JULIOL', 'AGOST', 'SETEMBRE', 'OCTUBRE', 'NOVEMBRE', 'DESEMBRE'];
  const month = match && months.indexOf(match[2]) + 1;
  return match && month ? civilDay(`${match[1].padStart(2, '0')}.${String(month).padStart(2, '0')}.${match[3]}`) : undefined;
}

function exactIban(s: string): string | undefined {
  const value = s.replace(/\s/g, '');
  if (!/^ES\d{22}$/.test(value)) return undefined;
  const rotated = value.slice(4) + '1428' + value.slice(2, 4);
  let remainder = 0;
  for (const digit of rotated) remainder = (remainder * 10 + Number(digit)) % 97;
  return remainder === 1 ? value : undefined;
}

/** Pure native-PDF parser, intentionally limited to the evidenced one-page
 * Catalan template. All four money columns are anchored by their headers' right
 * edges (including commission/interest subheaders), never by token order.
 * Row net is before IVA; final bank net is separately and explicitly labelled.
 * Returns null for other templates, NO_CLASIFICADO for a reserved but invalid
 * Catalan template. Invalid documents never expose partial authoritative lines. */
export function parseCaixaBankCatalanPDFText(text: string, input: Input = {}): ConfirmingParseResult | null {
  if (!isCaixaCatalanLiquidationContent(text, input.pages)) return null;
  const rejected = (): ConfirmingParseResult => ({ banco: 'CaixaBank', tipoDocumento: 'NO_CLASIFICADO',
    sourceHash: input.sourceHash, nombreOriginal: input.fileName, totalRemesa: null,
    cuadre: { estado: 'NO_VERIFICABLE' }, lineas: [] });
  const pages = input.pages;
  if (!pages || pages.length !== 1 || text.length > 1024 * 1024 || !pages[0].length || pages[0].length > 100_000
    || pages[0].some(i => typeof i.text !== 'string' || !i.text.trim()
      || ![i.x, i.y, i.width].every(Number.isFinite) || i.width < 0)) return rejected();
  const rows = bands(pages[0]);
  const rowCells = rows.map(r => ({ ...r, cells: cells(r.items) }));
  const raw = compact(text);
  const positional = compact(pages[0].map(i => i.text).join(' '));
  if (!raw.includes('LIQUIDACIODECREDITSCEDITS')
    || /BBVA|BANCOBILBAOVIZCAYAARGENTARIA|SANTANDER|SABADELL|BANKINTER|ABANCA|UNICAJA/.test(raw + positional)) return rejected();
  const titles = rowCells.filter(r => r.cells.some(c => label(c.text) === 'LIQUIDACIODECREDITSCEDITS'));
  // The real footer contains decorative underscores overlapping issuer tokens.
  const issuers = rows.flatMap(r => cells(r.items.filter(i => !/^[_{}]+$/.test(i.text.trim()))))
    .filter(c => compact(c.text) === 'CAIXABANK,S.A.');
  if (titles.length !== 1 || issuers.length !== 1 || (raw.match(/CAIXABANK,S\.A\./g) ?? []).length !== 1) return rejected();

  const upperNames = ['NUMERO', 'NUMEROFACTURA', 'DATA', 'IMPORTNOMINAL', 'DADESCOMISSIO', 'DADESINTERES', 'IMPORT'];
  const lowerNames = ['EFECTE', 'DATAFACTURA', 'VENCIMENT', 'DIES', 'TIPUS', 'IMPORT', 'TIPUS', 'IMPORT', 'NET'];
  const upper = only(rowCells.filter(r => r.cells.map(c => label(c.text)).join('|') === upperNames.join('|')));
  const lower = upper && only(rowCells.filter(r => near(r.y, upper.y - 9)
    && r.cells.map(c => label(c.text)).join('|') === lowerNames.join('|')));
  if (!upper || !lower) return rejected();
  const u = upper.cells, l = lower.cells;
  if (![0, 1, 2].every(i => near(u[i].x, l[i].x))
    || ![near(u[4].end, l[5].end), near(u[5].end, l[7].end), near(u[6].end, l[8].end)].every(Boolean)) return rejected();
  const all = rowCells.flatMap(r => r.cells);
  const dataLabel = only(all.filter(c => label(c.text) === 'DATALIQUIDACIO'));
  const netLabel = only(all.filter(c => label(c.text) === 'TOTALLIQUIDACIO' && dataLabel && near(c.y, dataLabel.y)));
  const accountLabel = only(all.filter(c => label(c.text) === 'COMPTEBANCARI'));
  const titularLabel = only(all.filter(c => label(c.text) === 'TITULAR'));
  const ordenantLabel = only(all.filter(c => label(c.text) === 'ORDENANT'));
  const currencyLabel = only(all.filter(c => label(c.text) === 'DIVISA'));
  if (!dataLabel || !netLabel || !accountLabel || !titularLabel || !ordenantLabel || !currencyLabel) return rejected();
  const valueUnder = (head: Cell, right: number) => only(all.filter(c => near(c.y, head.y - 18)
    && c.x >= head.x - TOLERANCE && c.end < right - TOLERANCE));
  const dateCell = valueUnder(dataLabel, netLabel.x);
  const fechaLiquidacion = dateCell && civilDay(dateCell.text, true);
  const accountCell = valueUnder(accountLabel, Infinity);
  const cuentaAbono = accountCell && exactIban(accountCell.text);
  const bankNetCell = only(all.filter(c => near(c.y, netLabel.y - 18)
    && c.x >= netLabel.x - TOLERANCE && near(c.end, u[6].end)));
  const finalNet = bankNetCell && cents(bankNetCell.text);
  const currency = valueUnder(currencyLabel, accountLabel.x);
  if (!fechaLiquidacion || !cuentaAbono || !raw.includes(cuentaAbono) || finalNet === undefined || finalNet <= 0
    || !currency || currency.text !== 'EUR' || all.filter(c => /^ES\d/i.test(c.text)).length !== 1) return rejected();
  // A second printed civil date is evidence, not decorative text. If declared,
  // it must be unique and agree in raw text and positional text with the label.
  const writtenRows = all.map(c => compact(c.text))
    .filter(s => /^\d{1,2}DE[A-Z]+DE\d{4}$/.test(s));
  const rawWritten = text.split(/\r?\n/).map(compact).filter(s => /^\d{1,2}DE[A-Z]+DE\d{4}$/.test(s));
  if ((writtenRows.length || rawWritten.length)
    && (writtenRows.length !== 1 || rawWritten.length !== 1
      || writtenDay(writtenRows[0]) !== fechaLiquidacion || writtenDay(rawWritten[0]) !== fechaLiquidacion)) return rejected();

  // The table total is in the third (venciment) column, not the invoice column.
  const totals = rowCells.filter(r => r.y < lower.y - TOLERANCE
    && r.cells.some(c => label(c.text) === 'TOTAL' && near(c.x, l[2].x)));
  const total = only(totals);
  if (!total || total.cells.length !== 5) return rejected();
  const moneyEnds = [u[3].end, l[5].end, l[7].end, u[6].end];
  const money = (cs: readonly Cell[]): (number | undefined)[] => moneyEnds.map(end => {
    const cell = only(cs.filter(c => near(c.end, end)));
    return cell && cents(cell.text);
  });
  const summary = money(total.cells);
  if (summary.some(v => v === undefined) || summary[0]! <= 0 || summary[3]! <= 0) return rejected();
  const ivaRows = rowCells.filter(r => r.y < total.y && r.cells.some(c => compact(c.text).includes('I.V.A.')));
  const ivaRow = only(ivaRows);
  const ivaCell = ivaRow && only(ivaRow.cells.filter(c => near(c.end, u[6].end)));
  const iva = ivaCell && cents(ivaCell.text);
  const ivaText = ivaRow && compact(ivaRow.cells.filter(c => c !== ivaCell).map(c => c.text).join(' '));
  const closing = only(rowCells.filter(r => r.y < total.y && r.cells.some(c => label(c.text) === 'TOTALLIQUIDACIO')));
  const closingCell = closing && only(closing.cells.filter(c => near(c.end, u[6].end)));
  const closingNet = closingCell && cents(closingCell.text);
  if (!ivaRow || iva === undefined || !ivaText || !/^\d+%I\.V\.A\.\(SOBRECOMISSIONS\)$/.test(ivaText)
    || !closing || closing.cells.length !== 2 || closingNet !== finalNet
    || !near(ivaRow.y, total.y - 18) || !near(closing.y, ivaRow.y - 27)) return rejected();

  const tableRows = rowCells.filter(r => r.y < lower.y - TOLERANCE && r.y > total.y + TOLERANCE);
  const mainRows = tableRows.filter(r => r.cells.some(c => near(c.x, l[0].x)));
  if (!mainRows.length || mainRows.length > 10_000 || tableRows.length !== mainRows.length * 2) return rejected();
  const lineas: ConfirmingParseResult['lineas'] = [];
  const seen = new Set<string>();
  const consumed = new Set<number>();
  const sums = [0, 0, 0, 0];
  for (const r of mainRows) {
    const cs = r.cells;
    const cellAt = (x: number) => only(cs.filter(c => near(c.x, x)));
    const effect = cellAt(l[0].x), invoice = cellAt(l[1].x), due = cellAt(l[2].x);
    const days = only(cs.filter(c => near(c.end, l[3].end)));
    const commissionType = only(cs.filter(c => near(c.end, l[4].end)));
    const interestType = only(cs.filter(c => near(c.end, l[6].end)));
    const numFactura = invoice?.text.toUpperCase();
    const fechaVencimiento = due && civilDay(due.text);
    const values = money(cs);
    const emissionRow = only(tableRows.filter(other => near(other.y, r.y - 9)));
    const emission = emissionRow && emissionRow.cells.length === 1 && near(emissionRow.cells[0].x, l[1].x)
      ? civilDay(emissionRow.cells[0].text) : undefined;
    if (cs.length !== 10 || !effect || !/^\d{11}$/.test(effect.text) || !numFactura || !/^DRAX\d{2}\/\d{1,12}$/.test(numFactura)
      || seen.has(numFactura) || !fechaVencimiento || !days || !/^\d+$/.test(days.text)
      || !commissionType || !/^(?:MIN|\d+,\d{3}%)$/.test(commissionType.text)
      || !interestType || !/^\d+,\d{3}%$/.test(interestType.text)
      || !emission || values.some(v => v === undefined) || values[0]! <= 0 || values[3]! <= 0
      || values[0]! - values[1]! - values[2]! !== values[3]!) return rejected();
    seen.add(numFactura);
    consumed.add(r.y); consumed.add(emissionRow!.y);
    values.forEach((v, i) => { sums[i] += v!; });
    lineas.push({ numFactura, importe: values[0]! / 100, comision: values[1]! / 100,
      intereses: values[2]! / 100, importeNeto: values[3]! / 100,
      fechaFactura: emission.replace(/\//g, '-'), fechaVencimiento: fechaVencimiento.replace(/\//g, '-'),
      procedencia: 'COORDENADAS_PDF' });
  }
  // Reject unknown continuation IDs, stray cells, duplicated rows and truncation.
  if (tableRows.some(r => !consumed.has(r.y)) || sums.some((v, i) => !Number.isSafeInteger(v) || v !== summary[i])
    || summary[0]! - summary[1]! - summary[2]! - iva !== finalNet
    || summary[3]! - iva !== finalNet
    || rows.some(r => (r.y >= lower.y - TOLERANCE || r.y <= total.y + TOLERANCE)
      && r.items.some(i => /DRAX\s*\d/i.test(i.text)))) return rejected();
  return { banco: 'CaixaBank', tipoDocumento: 'LIQUIDACION', sourceHash: input.sourceHash,
    nombreOriginal: input.fileName, fechaDocumento: fechaLiquidacion, fechaLiquidacion, cuentaAbono,
    totalRemesa: summary[0]! / 100, totalComisiones: summary[1]! / 100, totalIntereses: summary[2]! / 100,
    totalIvaComision: iva / 100, totalNeto: finalNet / 100, netoBancario: finalNet / 100,
    // totalDeducir and totalGastosFinancieros deliberately absent: no such label.
    detalleFacturasPdfCompleto: true,
    procedencia: { documento: 'CAIXABANK_PDF', resumen: 'TABLA_PDF', lineas: 'COORDENADAS_PDF',
      netoBancario: 'ETIQUETA_PDF', ivaComision: 'ETIQUETA_PDF' },
    cuadre: { estado: 'CUADRA', diferenciaCentimos: 0, diferenciaNominalLineasCentimos: 0,
      diferenciaInteresesLineasCentimos: 0, diferenciaComisionesLineasCentimos: 0 }, lineas };
}
