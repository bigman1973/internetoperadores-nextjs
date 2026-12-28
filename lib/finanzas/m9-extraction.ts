/** Datos documentales no confiables: este módulo solo reconoce texto, nunca instrucciones. */
export type M9Extracted = {
  proveedor: string | null;
  nif: string | null;
  numero: string | null;
  fecha: string | null;
  base: number | null;
  iva: number | null;
  total: number | null;
  vencimiento: string | null;
  moneda: string | null;
  lineas: Array<{ descripcion: string; importe: number | null }>;
  incidencias: string[];
};

export const M9_MAX_TEXT_LENGTH = 200_000;
export const M9_MAX_PAGES = 50;
const MAX_LINE_LENGTH = 4_096;
const MAX_LINES = 10_000;
const MAX_AMOUNT_CENTS = 99_999_999_999;

type Role = "unknown" | "issuer" | "recipient";
type Row = { text: string; raw: string; page: number; role: Role };
type Field = "numero" | "fecha" | "vencimiento" | "base" | "iva" | "total";
type Candidate<T> = { value: T | null; row: number };

export function emptyM9Extracted(incidencia?: string): M9Extracted {
  return {
    proveedor: null, nif: null, numero: null, fecha: null, base: null,
    iva: null, total: null, vencimiento: null, moneda: null, lineas: [],
    incidencias: incidencia ? [incidencia] : [],
  };
}

function fold(value: string): string {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}
function clean(value: string): string {
  return value.normalize("NFC").replace(/[\u0000-\u0008\u000b\u000e-\u001f\u007f]/g, " ")
    .replace(/[\s\u00a0\u202f]+/g, " ").trim();
}
function note(result: M9Extracted, message: string): void {
  if (!result.incidencias.includes(message)) result.incidencias.push(message);
}

/** Importe literal, en céntimos seguros; un separador único con 3 decimales es ambiguo. */
function money(raw: string): number | null {
  let text = clean(raw).replace(/\u2212/g, "-");
  text = text.replace(/\b(?:EUR|USD|GBP|CHF|CAD|AUD|JPY|euros?)\b/gi, "")
    .replace(/[€$£¥]/g, "").trim();
  let sign = 1;
  if (text.startsWith("(") && text.endsWith(")")) {
    sign = -1;
    text = text.slice(1, -1).trim();
  } else if (text.startsWith("-") || text.startsWith("+")) {
    sign = text[0] === "-" ? -1 : 1;
    text = text.slice(1).trim();
  }
  if (!text || text.length > 32 || !/^[0-9., ']+$/.test(text)) return null;
  // Espacios/apóstrofes únicamente como agrupación de miles consistente.
  if (/[ ']/.test(text)) {
    const separator = text.includes("'") ? "'" : " ";
    if (separator === "'" && text.includes(" ")) return null;
    const pieces = text.split(separator);
    if (!/^[0-9]{1,3}$/.test(pieces[0]) || pieces.length < 2) return null;
    if (!pieces.slice(1, -1).every((part) => /^[0-9]{3}$/.test(part))) return null;
    if (!/^[0-9]{3}(?:[.,][0-9]{1,2})?$/.test(pieces[pieces.length - 1])) return null;
    text = pieces.join("");
  }
  const dots = (text.match(/\./g) || []).length;
  const commas = (text.match(/,/g) || []).length;
  let integer = text;
  let decimal = "";
  if (dots && commas) {
    const decimalSeparator = text.lastIndexOf(".") > text.lastIndexOf(",") ? "." : ",";
    const thousands = decimalSeparator === "." ? "," : ".";
    const split = text.split(decimalSeparator);
    if (split.length !== 2 || !/^[0-9]{1,2}$/.test(split[1])) return null;
    const groups = split[0].split(thousands);
    if (!/^[0-9]{1,3}$/.test(groups[0]) || !groups.slice(1).every((part) => /^[0-9]{3}$/.test(part))) return null;
    integer = groups.join("");
    decimal = split[1];
  } else if (dots || commas) {
    const groups = text.split(dots ? "." : ",");
    if (groups.length === 2) {
      if (!/^[0-9]+$/.test(groups[0]) || !/^[0-9]{1,2}$/.test(groups[1])) return null;
      [integer, decimal] = groups;
    } else {
      if (!/^[0-9]{1,3}$/.test(groups[0]) || !groups.slice(1).every((part) => /^[0-9]{3}$/.test(part))) return null;
      integer = groups.join("");
    }
  }
  if (!/^[0-9]+$/.test(integer)) return null;
  const cents = Number(integer) * 100 + Number(decimal.padEnd(2, "0") || "0");
  if (!Number.isSafeInteger(cents) || cents > MAX_AMOUNT_CENTS) return null;
  return cents === 0 ? 0 : sign * cents / 100;
}

function exactDate(raw: string, english: boolean): string | null {
  const text = fold(clean(raw));
  let day: number, month: number, year: number;
  let match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (match) {
    [, year, month, day] = match.map(Number);
  } else {
    match = /^(\d{1,2})([/.-])(\d{1,2})\2(\d{4})$/.exec(text);
    if (match) {
      day = Number(match[1]); month = Number(match[3]); year = Number(match[4]);
      // No elegir entre MM/DD y DD/MM en etiquetas inglesas sin evidencia.
      if (english) {
        if (day <= 12 && month <= 12 && day !== month) return null;
        if (month > 12 && day <= 12) [day, month] = [month, day];
      }
    } else {
      const months: Record<string, number> = {
        enero: 1, january: 1, jan: 1, febrero: 2, february: 2, feb: 2,
        marzo: 3, march: 3, mar: 3, abril: 4, april: 4, apr: 4,
        mayo: 5, may: 5, junio: 6, june: 6, jun: 6, julio: 7, july: 7, jul: 7,
        agosto: 8, august: 8, aug: 8, septiembre: 9, september: 9, sep: 9,
        octubre: 10, october: 10, oct: 10, noviembre: 11, november: 11, nov: 11,
        diciembre: 12, december: 12, dec: 12,
      };
      match = /^(\d{1,2}) (?:de )?([a-z]{3,10}) (?:de )?(\d{4})$/.exec(text);
      const reversed = /^([a-z]{3,10}) (\d{1,2}),? (\d{4})$/.exec(text);
      if (!match && !reversed) return null;
      day = Number(match ? match[1] : reversed![2]);
      month = months[match ? match[2] : reversed![1]];
      year = Number(match ? match[3] : reversed![3]);
    }
  }
  if (!Number.isInteger(year) || year < 1 || year > 9999 || !Number.isInteger(month) || month < 1 || month > 12 || day < 1) return null;
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (day > days[month - 1]) return null;
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

const TAX_ID = /^(?:ES)?(?:[ABCDEFGHJNPQRSUVW]\d{7}[0-9A-J]|\d{8}[A-Z]|[XYZ]\d{7}[A-Z])$/;
function taxId(raw: string): string | null {
  const value = clean(raw).toUpperCase().replace(/[ .-]/g, "");
  if (TAX_ID.test(value)) return value;
  // Identificadores extranjeros solo bajo una etiqueta fiscal, no números libres.
  if (/^(?:IE\d{7}[A-Z]{1,2}|IE\d[A-Z]\d{5}[A-Z]|GB\d{9}(?:\d{3})?|DE\d{9}|FR[A-Z0-9]{2}\d{9}|IT\d{11}|NL\d{9}B\d{2}|PT\d{9}|BE\d{10})$/.test(value)) return value;
  return null;
}
function invoiceNumber(raw: string): string | null {
  const value = clean(raw);
  if (value.length > 80 || !/^[A-Za-z0-9][A-Za-z0-9_./-]*$/.test(value) || !/\d/.test(value)) return null;
  // No borrar los separadores de una factura G-2026-0042: cambiaría su identidad.
  if ((/^[A-Za-z0-9]+$/.test(value) && taxId(value)) || /^\d{1,4}[/.-]\d{1,2}[/.-]\d{1,4}$/.test(value)) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  return value;
}

const ISSUER = /^(?:proveedor|emisor|datos (?:del )?(?:proveedor|emisor)|supplier|seller|from|issued by|emitido por|facturado por)(?:\s*[:|]\s*|\s*$)/;
const RECIPIENT = /^(?:destinatario|receptor|comprador|cliente|datos (?:del )?(?:cliente|destinatario|receptor)|facturar a|facturado a|bill to|billed to|sold to|customer|recipient)(?:\s*[:|]\s*|\s*$)/;
function company(raw: string): string | null {
  const value = clean(raw);
  if (value.length < 3 || value.length > 200 || !/[A-Za-zÀ-ÿ]/.test(value)) return null;
  if (/[\uFFFD\uFFFC]/.test(value) || /^\[?(?:ilegible|unreadable|unknown|desconocido|no consta|sin datos|n\/?[ad])\]?$/i.test(value)) return null;
  if (/^(?:factura|invoice|nif|cif|vat|fecha|date|total|base|iva|direccion|address|numero|n[uú]m)[\s:.]/i.test(value)) return null;
  if (taxId(value) || /[€|\t]/.test(value)) return null;
  return value;
}
function legalCompany(value: string): boolean {
  return /(?:\b(?:s\.?\s*l\.?\s*u?\.?|s\.?\s*a\.?\s*u?\.?|limited|ltd\.?|inc\.?|llc|gmbh))$/i.test(value)
    || /^(?:Google(?: Ireland| Cloud| Commerce| Cloud EMEA)?|Acens(?: Technologies)?)$/i.test(value);
}

// Expresiones ancladas y de tamaño acotado. Nunca se construyen regex desde el documento.
const LABELS: Array<{ field: Field; regex: RegExp }> = [
  { field: "numero", regex: /^(?:(?:numero|num\.?|n[º°o.]|no\.?) (?:de )?factura|factura (?:numero|num\.?|n[º°o.]|no\.?)|invoice (?:number|no\.?|#)|numero de documento)\s*[:#|]?\s*/ },
  { field: "numero", regex: /^(?:factura|invoice)\s*[:#|]\s*/ },
  { field: "vencimiento", regex: /^(?:fecha (?:de )?vencimiento|vencimiento|due date|payment due)\b\s*[:|]?\s*/ },
  { field: "fecha", regex: /^(?:fecha (?:de )?(?:factura|emision|expedicion)|invoice date|issue date|fecha|date)\b\s*[:|]?\s*/ },
  { field: "base", regex: /^(?:base imponible|base neta|subtotal|sub-total|taxable (?:base|amount)|net amount|total (?:sin iva|excl\.? (?:vat|tax)))\b\s*[:|]?\s*/ },
  { field: "iva", regex: /^(?:total (?:iva|vat|impuestos)|importe (?:del )?iva|cuota (?:de )?iva|iva|vat|tax amount)\b\s*(?:\(?\d{1,2}(?:[.,]\d{1,2})?\s*%\)?\s*)?[:|]?\s*/ },
  { field: "total", regex: /^(?:total (?:de (?:la )?)?factura|importe total|total a pagar|total amount|amount due|grand total|total)\b\s*[:|]?\s*/ },
];
const FISCAL_LABEL = /^(?:(?:nif|cif)(?:\s*\/\s*(?:nif|cif))?|vat (?:number|no\.?|id)|vat(?=\s*[:|])|tax (?:id|number)|numero (?:de )?identificacion fiscal)\b(?: (?:del? )?(?:emisor|proveedor|cliente|receptor|destinatario))?\s*[:|]?\s*/;

function resolve<T>(result: M9Extracted, name: string, values: Candidate<T>[]): T | null {
  if (!values.length) return null;
  const distinct = [...new Set(values.map((candidate) => candidate.value))];
  if (distinct.includes(null) || distinct.length !== 1) {
    note(result, `${name}: campo ilegible o ambiguo; revisión manual.`);
    return null;
  }
  return distinct[0];
}

/** Extracción literal, sin completar fechas, IVA, moneda, identidad ni líneas ausentes. */
export function parseM9InvoiceText(text: string): M9Extracted {
  const result = emptyM9Extracted();
  if (typeof text !== "string") return emptyM9Extracted("Texto documental no válido; revisión manual.");
  if (text.length > M9_MAX_TEXT_LENGTH) return emptyM9Extracted("Texto excede el límite de 200000 caracteres; revisión manual.");
  if (!clean(text)) return emptyM9Extracted("Documento sin texto extraíble (posible factura escaneada); revisión manual: OCR local no disponible. No se usan servicios externos.");
  const firstBoundary = text.indexOf("\f");
  const pages = (text.match(/\f/g) || []).length + (firstBoundary < 0 || clean(text.slice(0, firstBoundary)) ? 1 : 0);
  if (pages > M9_MAX_PAGES) return emptyM9Extracted("Documento excede el límite de 50 páginas; revisión manual.");
  const rawLines = text.replace(/\r\n?/g, "\n").replace(/\f/g, "\n\f\n").split("\n");
  if (rawLines.length > MAX_LINES || rawLines.some((line) => line.length > MAX_LINE_LENGTH)) {
    return emptyM9Extracted("Texto excede el límite de líneas o longitud por línea; revisión manual.");
  }
  const rows: Row[] = [];
  let role: Role = "unknown";
  let page = 0;
  for (const raw of rawLines) {
    if (raw === "\f") { page++; continue; }
    const value = clean(raw);
    if (!value) continue;
    const lower = fold(value);
    if (RECIPIENT.test(lower)) role = "recipient";
    else if (ISSUER.test(lower)) role = "issuer";
    rows.push({ text: value, raw, page, role });
  }
  const next = (index: number): string => {
    const a = rows[index], b = rows[index + 1];
    if (!b || a.page !== b.page || a.role !== b.role) return "";
    const lower = fold(b.text);
    if (LABELS.some((label) => label.regex.test(lower)) || FISCAL_LABEL.test(lower) || ISSUER.test(lower) || RECIPIENT.test(lower)) return "";
    return b.text;
  };
  const fields: Record<Field, Candidate<string | number>[]> = {
    numero: [], fecha: [], vencimiento: [], base: [], iva: [], total: [],
  };
  const issuerNames: Candidate<string>[] = [];
  const headerNames: Candidate<string>[] = [];
  const fiscal: Array<Candidate<string> & { role: Role }> = [];
  const ivaTotals: Candidate<number>[] = [];
  const retention: Candidate<number>[] = [];
  const rates = new Set<string>();
  let included = false;
  let retentionMentioned = false;
  let table: { description: number; amount: number; columns: number; page: number } | null = null;

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const lower = fold(row.text);
    const issuerMatch = ISSUER.exec(lower);
    const recipientMatch = RECIPIENT.exec(lower);
    if (issuerMatch) {
      issuerNames.push({ value: company(row.text.slice(issuerMatch[0].length) || next(i)), row: i });
    } else if (row.role === "issuer" && legalCompany(row.text)) {
      issuerNames.push({ value: company(row.text), row: i });
    } else if (row.role === "unknown" && i < 30 && legalCompany(row.text)) {
      headerNames.push({ value: company(row.text), row: i });
    }
    const fiscalMatch = FISCAL_LABEL.exec(lower);
    if (fiscalMatch) {
      let fiscalRole = row.role;
      if (/\b(?:cliente|receptor|destinatario)\b/.test(fiscalMatch[0])) fiscalRole = "recipient";
      else if (/\b(?:emisor|proveedor)\b/.test(fiscalMatch[0])) fiscalRole = "issuer";
      fiscal.push({ value: taxId(row.text.slice(fiscalMatch[0].length) || next(i)), row: i, role: fiscalRole });
    } else if (row.role !== "recipient" && taxId(row.text)) {
      fiscal.push({ value: taxId(row.text), row: i, role: row.role });
    }
    if (/\b(?:iva|vat|impuestos?|tax)\b.{0,24}\b(?:incluido[sa]?|included)\b/.test(lower)) included = true;
    const rate = /\b(?:iva|vat)\s*\(?(\d{1,2}(?:[.,]\d{1,2})?)\s*%/.exec(lower);
    if (rate) rates.add(rate[1].replace(",", "."));
    if (/\b(?:retencion|irpf|withholding)\b/.test(lower)) {
      retentionMentioned = true;
      const label = /^(?:retencion(?:es)?(?: irpf)?|irpf|withholding(?: tax)?)\s*(?:\(?\d{1,2}(?:[.,]\d{1,2})?\s*%\)?\s*)?[:|]?\s*/.exec(lower);
      if (label) retention.push({ value: money(row.text.slice(label[0].length) || next(i)), row: i });
    }
    let labelled = false;
    for (const label of LABELS) {
      if (fiscalMatch || issuerMatch || recipientMatch) break;
      const match = label.regex.exec(lower);
      if (!match) continue;
      labelled = true;
      const rawValue = row.text.slice(match[0].length) || next(i);
      let value: string | number | null;
      if (label.field === "numero") value = invoiceNumber(rawValue);
      else if (label.field === "fecha" || label.field === "vencimiento") value = exactDate(rawValue, /\b(?:date|due)\b/.test(match[0]));
      else value = money(rawValue);
      // «IVA incluido» y una tasa sin cuota no son un importe IVA explícito.
      if (label.field === "iva" && /^(?:incluido[sa]?|included)\b/.test(fold(rawValue))) break;
      fields[label.field].push({ value, row: i });
      if (label.field === "iva" && /^(?:total|importe|cuota|tax amount)\b/.test(match[0])) ivaTotals.push({ value: value as number | null, row: i });
      break;
    }
    const cells = row.raw.trim().split(/\t+|\|| {2,}/).map(clean).filter(Boolean);
    const headings = cells.map(fold);
    const description = headings.findIndex((cell) => /^(?:descripcion|concepto|detalle|description|item)$/.test(cell));
    const amount = headings.findIndex((cell) => /^(?:importe|total|amount|line total)$/.test(cell));
    if (description >= 0 && amount >= 0 && description !== amount) {
      table = { description, amount, columns: cells.length, page: row.page };
      continue;
    }
    if (table && table.page !== row.page) table = null;
    if (labelled || fiscalMatch || issuerMatch || recipientMatch) { table = null; continue; }
    if (table && cells.length === table.columns) {
      const descriptionText = cells[table.description];
      if (company(descriptionText) && !/^(?:subtotal|total|iva|vat|retencion|base)\b/i.test(descriptionText)) {
        const value = money(cells[table.amount]);
        result.lineas.push({ descripcion: descriptionText, importe: value });
        if (value === null) note(result, "Línea de tabla con importe ilegible o ambiguo; revisión manual.");
      }
    } else if (table) {
      // No inventar filas ni unir descripciones de varias líneas sin estructura clara.
      note(result, "Fila de tabla no reconocida; revisión manual de líneas.");
    } else if (cells.length >= 3 && cells.length <= 5 && company(cells[0])) {
      const quantity = cells[1];
      const value = money(cells[cells.length - 1]);
      if (/^-?\d{1,6}(?:[.,]\d{1,2})?$/.test(quantity) && value !== null) {
        result.lineas.push({ descripcion: cells[0], importe: value });
      }
    }
  }

  const names = issuerNames.length ? issuerNames : headerNames;
  result.proveedor = resolve(result, "Proveedor emisor", names);
  const issuerFiscal = fiscal.filter((candidate) => candidate.role === "issuer");
  const unknownFiscal = fiscal.filter((candidate) => candidate.role === "unknown");
  // Un CIF del receptor nunca es alternativa al CIF ausente del proveedor.
  const selectedFiscal = issuerFiscal.length ? issuerFiscal : unknownFiscal;
  if (selectedFiscal.length && (issuerFiscal.length || result.proveedor)) {
    result.nif = resolve(result, "NIF/CIF del emisor", selectedFiscal);
  } else if (unknownFiscal.length) {
    note(result, "NIF/CIF sin atribución inequívoca al emisor; revisión manual.");
  }
  if (fiscal.some((candidate) => candidate.role === "recipient") && !selectedFiscal.length) {
    note(result, "Solo se identifica NIF/CIF del destinatario; falta identificación fiscal del emisor.");
  }
  result.numero = resolve(result, "Número de factura", fields.numero) as string | null;
  result.fecha = resolve(result, "Fecha de factura", fields.fecha) as string | null;
  result.vencimiento = resolve(result, "Vencimiento", fields.vencimiento) as string | null;
  result.base = resolve(result, "Base imponible", fields.base) as number | null;
  result.iva = resolve(result, "IVA", ivaTotals.length ? ivaTotals : fields.iva) as number | null;
  result.total = resolve(result, "Total", fields.total) as number | null;
  if (rates.size > 1 && !ivaTotals.length) {
    // Dos cuotas iguales de tipos distintos no equivalen a una única cuota total.
    result.iva = null;
    note(result, "Varios tipos de IVA sin importe IVA total explícito; revisión manual.");
  }

  const currencies = new Set<string>();
  if (/€|\b(?:EUR|euros?)\b/i.test(text)) currencies.add("EUR");
  for (const code of ["USD", "GBP", "CHF", "CAD", "AUD", "JPY"]) {
    // Búsqueda literal con fronteras; códigos definidos por el programa, nunca por el PDF.
    if (rows.some((row) => row.text.split(/[^A-Za-z]+/).includes(code))) currencies.add(code);
  }
  if (text.includes("£")) currencies.add("GBP");
  if (currencies.size === 1 && (!text.includes("$") || currencies.has("USD") || currencies.has("CAD") || currencies.has("AUD"))) {
    result.moneda = [...currencies][0];
  } else if (currencies.size > 1 || text.includes("$") || text.includes("¥")) {
    note(result, "Moneda ambigua o símbolos sin código inequívoco; revisión manual.");
  }
  const cents = (value: number) => Math.round(value * 100);
  let clearCalculation = false;
  if (result.base !== null && result.iva !== null && result.total !== null) {
    let deduction = 0;
    let readableRetention = !retentionMentioned;
    if (retentionMentioned && retention.length) {
      const amount = resolve(result, "Retención", retention);
      if (amount !== null) { deduction = Math.abs(cents(amount)); readableRetention = true; }
    }
    if (readableRetention) {
      clearCalculation = cents(result.base) + cents(result.iva) - deduction === cents(result.total);
      if (!clearCalculation) note(result, "Descuadre: base + IVA menos retenciones no coincide con el total (céntimos); revisión manual.");
    }
  }
  if (ivaTotals.length) {
    const components = fields.iva.filter((candidate) => !ivaTotals.some((summary) => summary.row === candidate.row));
    if (components.length) {
      const componentCents = components.reduce((sum, candidate) => sum + (typeof candidate.value === "number" ? cents(candidate.value) : 0), 0);
      if (components.some((candidate) => candidate.value === null) || result.iva === null || componentCents !== cents(result.iva)) {
        clearCalculation = false;
        note(result, "Cuotas de IVA no verificables frente al IVA total; revisión manual.");
      }
    }
  }
  if (included && !clearCalculation) note(result, "Impuestos incluidos sin desglose y cálculo claros; revisión manual, no se infiere IVA ni base.");
  if (rates.size > 1 && !clearCalculation) note(result, "Varios tipos de IVA sin cálculo inequívoco; revisión manual.");
  if (retentionMentioned && !clearCalculation) note(result, "Retenciones sin cálculo inequívoco; revisión manual.");
  for (const field of ["proveedor", "nif", "numero", "fecha", "base", "iva", "total", "moneda"] as const) {
    if (result[field] === null) note(result, `${field}: no identificado de forma inequívoca; revisión manual.`);
  }
  return result;
}
