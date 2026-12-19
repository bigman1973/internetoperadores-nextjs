/**
 * Parser documental nativo de confirming (BBVA PDF + CaixaBank PDF/XLS).
 * 
 * Extrae líneas de factura + gastos financieros de los documentos de confirming
 * para revisión documental. No vincula ni acredita cobros automáticamente.
 * 
 * Formatos soportados:
 * - BBVA: PDFs "Liquidació de bestretes" (DEA_Confirming BBVA_*.pdf, DPC_Confirming BBVA_*.pdf)
 * - CaixaBank: XLS con columnas de facturas (ConfirmingCaixa*.xls)
 * - CaixaBank: PDF con resumen y, sólo si existe, tabla física explícita de facturas.
 * Los nombres se conservan como metadatos; no prueban banco ni formato.
 * La compatibilidad con nuevos originales no se presume desde fixtures sintéticas.
 */

import { parseAuthorizedCaixaSummary, type CaixaSummary } from './confirming-caixa-summary';
import { isCaixaCatalanLiquidationContent, parseCaixaBankCatalanPDFText } from './confirming-caixa-catalan';
import { createHash } from 'node:crypto';
import pdfParse from 'pdf-parse';
import * as XLSX from 'xlsx';

export type ConfirmingTipoDocumento = 'AVISO_CESION' | 'LIQUIDACION' | 'DETALLE_FACTURAS' | 'NO_CLASIFICADO';
export type ConfirmingOrigenDocumento = 'BBVA_PDF' | 'CAIXABANK_PDF' | 'CAIXABANK_XLS';
export type ConfirmingEstadoCuadre = 'CUADRA' | 'DESCUADRE' | 'NO_VERIFICABLE' | 'NO_APLICA';

/**
 * Indica de qué soporte se obtuvo cada bloque. Los importes de una liquidación
 * nunca se completan como diferencia residual: sólo se publican si constan en
 * el soporte indicado.
 */
export interface ConfirmingProcedencia {
  documento: ConfirmingOrigenDocumento;
  resumen: 'ETIQUETAS_PDF' | 'TABLA_XLS' | 'TABLA_PDF' | 'NO_APLICA';
  lineas: 'COORDENADAS_PDF' | 'TABLA_XLS' | 'TABLA_PDF' | 'NO_APLICA';
  netoBancario: 'ETIQUETA_PDF' | 'NO_DISPONIBLE';
  ivaComision: 'ETIQUETA_PDF' | 'NO_DISPONIBLE';
  netoXlsSinIva?: 'TABLA_XLS_SIN_IVA_EXPLICITO';
}

export interface ConfirmingCuadre {
  estado: ConfirmingEstadoCuadre;
  /** nominal - intereses - comisión - IVA comisión - neto bancario, en céntimos. */
  diferenciaCentimos?: number;
  /** importe a deducir - (intereses + comisión + IVA comisión), en céntimos. */
  diferenciaDeducirCentimos?: number;
  /** Sólo se informa cuando las líneas PDF pueden contrastarse contra el resumen. */
  diferenciaNominalLineasCentimos?: number;
  diferenciaInteresesLineasCentimos?: number;
  diferenciaComisionesLineasCentimos?: number;
}

export interface ConfirmingLineaParsed {
  numFactura: string;       // Ej: "DRAX26/1"
  importe: number | null;   // Importe bruto de la factura
  importeNeto?: number;     // Importe neto (tras descuentos financieros)
  comision?: number;        // Comisión cobrada por el banco
  intereses?: number;       // Intereses cobrados por el banco
  tipoInteres?: number;     // Tipo de interés aplicado (ej: 2.483)
  gastosFinancieros?: number; // Total gastos = comisión + intereses
  fechaFactura?: string;    // DD-MM-YYYY
  fechaPago?: string;       // DD-MM-YYYY (vencimiento/pagament)
  fechaVencimiento?: string; // Fecha vencimiento para CaixaBank
  procedencia?: 'COORDENADAS_PDF' | 'TABLA_XLS' | 'TABLA_PDF';
}

export interface ConfirmingParseResult {
  banco: 'BBVA' | 'CaixaBank';
  /** Distingue un aviso de cesión de una liquidación que sí declara un abono. */
  tipoDocumento?: ConfirmingTipoDocumento;
  procedencia?: ConfirmingProcedencia;
  /** SHA-256 del binario de entrada; no contiene datos de clientes ni importes. */
  sourceHash?: string;
  /** Nombre recibido, sin renombrar para inducir el parser. */
  nombreOriginal?: string;
  /** Tabla PDF inequívoca; suma nominal exacta contra el resumen explícito. No es elegibilidad C11. */
  detalleFacturasPdfCompleto?: true;
  /** Resumen original autorizado: NO declara una lista de facturas. */
  resumenCaixa?: CaixaSummary;
  /** Referencia de operación/liquidación declarada, nunca contrato, fecha ni nombre. */
  documentReference?: string;
  sociedad?: string;        // DPC (Draxton Powertrain & Chassis) o DEA (Draxton Europe & Asia)
  cliente?: string;         // Nombre del cliente
  contrato?: string;        // Número de contrato BBVA
  fechaDocumento?: string;  // Fecha del documento
  /** Fecha de liquidación declarada en el soporte, si existe. */
  fechaLiquidacion?: string;
  /** Cuenta de abono declarada en el soporte, si existe. */
  cuentaAbono?: string;
  totalRemesa: number | null;      // Total nominal de la remesa
  totalNeto?: number;       // Total neto (tras intereses/comisiones)
  /** Neto que declara el PDF bancario; no se calcula a partir de otras columnas. */
  netoBancario?: number;
  /** Neto de detalle XLS cuando el XLS no declara IVA; no equivale al neto bancario PDF. */
  totalNetoXlsSinIva?: number;
  totalComisiones?: number; // Total comisiones del documento
  /** IVA sobre comisión que aparece explícitamente en el soporte. */
  totalIvaComision?: number;
  totalIntereses?: number;  // Total intereses del documento
  /** Total de deducciones declarado en el PDF; no es una diferencia calculada. */
  totalDeducir?: number;
  totalGastosFinancieros?: number; // Total gastos financieros (comisiones + intereses + IVA)
  cuadre?: ConfirmingCuadre;
  tae?: number;             // TAE del documento
  lineas: ConfirmingLineaParsed[];
  rawText?: string;         // Texto crudo para debug
}

/**
 * Item textual con posición PDF. Se limita deliberadamente a lo necesario para
 * asociar una fila de factura con una cabecera de columna documental.
 */
export interface BBVACesionPositionalText {
  text: string;
  x: number;
  y: number;
  width: number;
}

type PdfTextItem = {
  str?: unknown;
  transform?: unknown;
  width?: unknown;
}

type PdfPageData = {
  getTextContent: (options: {
    normalizeWhitespace: boolean;
    disableCombineTextItems: boolean;
  }) => Promise<{ items: PdfTextItem[] }>;
}

const BBVA_CESION_ROW_TOLERANCE = 2.5;

function normalizarEtiquetaPDF(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizarFacturaBBVACesion(value: string): string | null {
  const cell = value.trim();
  // Valida toda la celda, no una subcadena: conserva todos los dígitos y
  // ceros iniciales. La serie ausente permanece ausente; nunca se infiere 26.
  if (!/^DRAX(?:\s*\d{2})?\s*\/\s*\d+$/i.test(cell)) return null;
  return cell.replace(/\s+/g, '').toUpperCase();
}

function importeDesdeTokenPDF(value: string): number | null {
  if (!/^\d{1,3}(?:\.\d{3})*,\d{2}$/.test(value)) return null;
  const parsed = parseImporteEspanol(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

/**
 * Reconoce exclusivamente el aviso BBVA de cesión de créditos. En ese formato
 * la única magnitud económica por factura que puede extraerse es el nominal de
 * la columna explícita IMPORTE/(EUR). No contiene liquidación, intereses ni
 * comisión por línea, por lo que esos campos permanecen ausentes.
 */
export function extractBBVACesionNominalLines(pages: readonly (readonly BBVACesionPositionalText[])[]): ConfirmingLineaParsed[] {
  const documentText = normalizarEtiquetaPDF(pages.flat().map((item) => item.text).join(' '));
  if (!/CESION\s+DE\s+CREDITOS/.test(documentText)) return [];

  const lineas: ConfirmingLineaParsed[] = [];
  for (const page of pages) {
    const amountHeader = page.find((item) => normalizarEtiquetaPDF(item.text).includes('IMPORTE'));
    // PDF.js puede dividir la cabecera en dos items ("NUM." y "FACTURA").
    // Se recompone únicamente dentro de la misma banda y, por tanto, no se usa
    // texto de filas ni de páginas diferentes como prueba de estructura.
    const headerBands = new Map<number, BBVACesionPositionalText[]>();
    for (const item of page) {
      const band = Math.round(item.y / BBVA_CESION_ROW_TOLERANCE);
      const items = headerBands.get(band) ?? [];
      items.push(item);
      headerBands.set(band, items);
    }
    const hasInvoiceHeader = [...headerBands.values()].some((items) =>
      /NUM\.?\s*FACTURA/.test(normalizarEtiquetaPDF(
        [...items].sort((left, right) => left.x - right.x).map((item) => item.text).join(' '),
      )),
    );
    if (!amountHeader || !hasInvoiceHeader) continue;

    // Los importes se alinean a la derecha dentro de la columna cuyo encabezado
    // empieza en amountHeader.x. El margen derecho admite dicha alineación, pero
    // nunca atraviesa la columna siguiente de fecha de pago.
    const amountMinX = amountHeader.x - 4;
    const amountMaxX = amountHeader.x + amountHeader.width + 40;
    for (const invoiceItem of page) {
      const numFactura = normalizarFacturaBBVACesion(invoiceItem.text);
      if (!numFactura) continue;
      const amounts = page.flatMap((item) => {
        if (Math.abs(item.y - invoiceItem.y) > BBVA_CESION_ROW_TOLERANCE) return [];
        const centerX = item.x + item.width / 2;
        if (centerX < amountMinX || centerX > amountMaxX) return [];
        const importe = importeDesdeTokenPDF(item.text.trim());
        return importe === null ? [] : [importe];
      });
      // Una fila sólo es inequívoca si tiene exactamente un importe dentro de la
      // columna nominal. Totales y otros tokens quedan fuera por la coordenada y.
      if (amounts.length !== 1) continue;

      const fechaFactura = page
        .filter((item) => Math.abs(item.y - invoiceItem.y) <= BBVA_CESION_ROW_TOLERANCE)
        .filter((item) => item.x > invoiceItem.x + invoiceItem.width && item.x < amountHeader.x)
        .map((item) => item.text.trim())
        .find((item) => /^\d{2}[\/-]\d{2}[\/-]\d{4}$/.test(item));

      lineas.push({
        numFactura,
        importe: amounts[0],
        fechaFactura: fechaFactura?.replace(/\//g, '-'),
      });
    }
  }
  return lineas;
}

/** Native extraction shared by classification and parsing; never OCR/LLM. */
export type ConfirmingPdfExtraction = Readonly<{
  text: string;
  pages: readonly (readonly BBVACesionPositionalText[])[];
  numpages: number;
}>;

export class ConfirmingContentLimitError extends Error {}

export async function extractConfirmingPdf(buffer: Buffer): Promise<ConfirmingPdfExtraction> {
  const pages: BBVACesionPositionalText[][] = [];
  let textSize = 0;
  let limit = false;
  let failed = false;
  // pdf-parse 1.1/PDF.js may otherwise parse a pooled Buffer's entire slab.
  const bytes = new Uint8Array(buffer) as unknown as Buffer;
  const pdf = await pdfParse(bytes, {
    max: 81,
    pagerender: async (pageData: PdfPageData): Promise<string> => {
      try {
        const content = await pageData.getTextContent({ normalizeWhitespace: false, disableCombineTextItems: false });
        const items: BBVACesionPositionalText[] = [];
        let text = '', lastY: number | undefined;
        for (const item of content.items) {
          const str = typeof item.str === 'string' ? item.str : '';
          const transform = Array.isArray(item.transform) ? item.transform : [];
          const x = transform[4], y = transform[5], width = item.width;
          textSize += str.length;
          if (textSize > 1024 * 1024 || content.items.length > 100_000) {
            limit = true;
            throw new ConfirmingContentLimitError('PDF fuera de límites.');
          }
          text += lastY === undefined || lastY === y ? str : `\n${str}`;
          lastY = typeof y === 'number' ? y : undefined;
          if (str.trim() && typeof x === 'number' && typeof y === 'number' && typeof width === 'number') {
            items.push({ text: str.trim(), x, y, width });
          }
        }
        pages.push(items);
        return text;
      } catch (error) {
        failed = true;
        throw error; // pdf-parse swallows pagerender errors; checked after extraction.
      }
    },
  });
  if (limit || pdf.numpages > 80 || pdf.text.length > 1024 * 1024) throw new ConfirmingContentLimitError('PDF fuera de límites.');
  if (failed || pages.length !== pdf.numpages) throw new Error('PDF_TEXT_EXTRACTION_FAILED');
  return { text: pdf.text, pages, numpages: pdf.numpages };
}

export function readConfirmingWorkbook(buffer: Buffer): XLSX.WorkBook {
  const book = XLSX.read(buffer, { type: 'buffer', sheetRows: 10_002 });
  if (!book.SheetNames.length || book.SheetNames.length > 16) throw new ConfirmingContentLimitError('Número de hojas fuera de límites.');
  for (const name of book.SheetNames) {
    const sheet = book.Sheets[name];
    const ref = sheet['!fullref'] ?? sheet['!ref'];
    if (!ref) continue;
    const range = XLSX.utils.decode_range(ref);
    if (range.e.r > 10_000 || range.e.c > 127) throw new ConfirmingContentLimitError('Dimensiones de hoja fuera de límites.');
  }
  return book;
}

type BBVALiquidacionColumns = {
  headerY: number;
  facturaX: number;
  facturaEndX: number;
  comisionX: number;
  nominalX: number;
  tipoX: number;
  interesX: number;
};

type BBVALiquidacionResumen = {
  fechaLiquidacion?: string;
  cuentaAbono?: string;
  totalRemesa: number | null;
  totalComisiones?: number;
  totalIvaComision?: number;
  totalIntereses?: number;
  totalDeducir?: number;
  netoBancario?: number;
  tae?: number;
};

const BBVA_LIQUIDACION_ROW_TOLERANCE = 3;

function importeACentimos(importe: number): number {
  return Math.round(importe * 100);
}

function importeDesdeCentimos(centimos: number): number {
  return centimos / 100;
}

function sumaImportes(items: readonly ConfirmingLineaParsed[], key: 'importe' | 'comision' | 'intereses'): number {
  return importeDesdeCentimos(items.reduce((sum, item) => sum + importeACentimos(item[key] ?? 0), 0));
}

function extraerImporteEtiquetado(text: string, etiqueta: RegExp): number | undefined {
  const flat = text.replace(/\s+/g, ' ');
  const matches = [...flat.matchAll(new RegExp(etiqueta.source, `${etiqueta.flags.replace(/g/g, '')}g`))];
  // Multiple global declarations are not silently resolved by taking the first.
  if (matches.length !== 1) return undefined;
  const match = matches[0];
  const after = flat.slice(match.index! + match[0].indexOf(match[1]) + match[1].length);
  // A percentage, partial token or malformed cell is not a declared amount.
  if (/^(?:[\d.,]|\s*%)/.test(after)) return undefined;
  return explicitAmount(match[1]);
}

function extraerColumnasLiquidacionBBVA(page: readonly BBVACesionPositionalText[]): BBVALiquidacionColumns | null {
  const bands = new Map<number, BBVACesionPositionalText[]>();
  for (const item of page) {
    const band = Math.round(item.y / BBVA_LIQUIDACION_ROW_TOLERANCE);
    bands.set(band, [...(bands.get(band) ?? []), item]);
  }

  for (const items of bands.values()) {
    const sorted = [...items].sort((left, right) => left.x - right.x);
    const normalized = normalizarEtiquetaPDF(sorted.map((item) => item.text).join(' '));
    if (!/NUM\.?\s*FACTURA/.test(normalized) || !/COMISS/.test(normalized) || !/INTERES/.test(normalized) || !/IMPORT/.test(normalized)) continue;

    const factura = sorted.find((item) => /NUM\.?/.test(normalizarEtiquetaPDF(item.text)));
    const referencia = sorted.find((item) => /REFERENCIA/.test(normalizarEtiquetaPDF(item.text)));
    const comision = sorted.find((item) => /COMISS/.test(normalizarEtiquetaPDF(item.text)));
    const nominal = sorted.find((item) => /INTERES/.test(normalizarEtiquetaPDF(item.text)));
    const tipo = sorted.find((item) => /TIPUS/.test(normalizarEtiquetaPDF(item.text)));
    const interes = sorted.find((item) => normalizarEtiquetaPDF(item.text) === 'IMPORT');
    if (!factura || !referencia || !comision || !nominal || !tipo || !interes) continue;

    return {
      headerY: factura.y,
      facturaX: factura.x,
      facturaEndX: referencia.x,
      comisionX: comision.x + comision.width / 2,
      // La cabecera "Interès" está a la derecha del valor nominal; se usa su
      // columna física como ancla, no su literal económico.
      nominalX: nominal.x + nominal.width / 2,
      tipoX: tipo.x + tipo.width / 2,
      // La cabecera "Import" corresponde físicamente al interés cobrado.
      interesX: interes.x + interes.width / 2,
    };
  }
  return null;
}

function importeDeColumna(row: readonly BBVACesionPositionalText[], columnX: number, tolerance = 52): number | null {
  const matches = row.flatMap((item) => {
    const importe = importeDesdeTokenPDF(item.text.trim());
    if (importe === null || Math.abs(item.x + item.width / 2 - columnX) > tolerance) return [];
    return [importe];
  });
  return matches.length === 1 ? matches[0] : null;
}

/**
 * Extrae el detalle de una liquidación BBVA con las coordenadas de las cabeceras.
 * La semántica se decide por la columna física: "Interès" ancla el nominal y
 * "Import" ancla el interés. No se acepta el orden textual de los tokens.
 */
export function extractBBVALiquidacionLines(pages: readonly (readonly BBVACesionPositionalText[])[]): ConfirmingLineaParsed[] {
  const lineas: ConfirmingLineaParsed[] = [];
  for (const page of pages) {
    const columns = extraerColumnasLiquidacionBBVA(page);
    if (!columns) continue;

    const seenRows = new Set<number>();
    for (const facturaItem of page.filter(item => item.x >= columns.facturaX - 2 && item.x < columns.facturaEndX)) {
      if (facturaItem.y >= columns.headerY - BBVA_LIQUIDACION_ROW_TOLERANCE || [...seenRows].some(y => Math.abs(y - facturaItem.y) <= BBVA_LIQUIDACION_ROW_TOLERANCE)) continue;
      const row = page.filter((item) => Math.abs(item.y - facturaItem.y) <= BBVA_LIQUIDACION_ROW_TOLERANCE);
      const facturaCell = row.filter(item => item.x >= columns.facturaX - 2 && item.x < columns.facturaEndX).sort((a, b) => a.x - b.x).map(item => item.text).join(' ');
      const numFactura = normalizarFacturaBBVACesion(facturaCell);
      if (!numFactura) continue;
      seenRows.add(facturaItem.y);
      const importe = importeDeColumna(row, columns.nominalX);
      const comision = importeDeColumna(row, columns.comisionX);
      const intereses = importeDeColumna(row, columns.interesX);
      if (importe === null || comision === null || intereses === null) continue;

      const tipoToken = row
        .filter((item) => Math.abs(item.x + item.width / 2 - columns.tipoX) <= 38)
        .map((item) => item.text.trim())
        .find((item) => /^\d+[.,]\d{3}$/.test(item));
      const fechaPago = row
        .filter((item) => item.x > columns.facturaX)
        .map((item) => item.text.trim())
        .find((item) => /^\d{2}[\/-]\d{2}[\/-]\d{4}$/.test(item));

      lineas.push({
        numFactura,
        importe,
        comision,
        intereses,
        tipoInteres: tipoToken ? parseFloat(tipoToken.replace(',', '.')) : undefined,
        gastosFinancieros: importeDesdeCentimos(importeACentimos(comision) + importeACentimos(intereses)),
        fechaPago: fechaPago?.replace(/\//g, '-'),
        procedencia: 'COORDENADAS_PDF',
      });
    }
  }
  return lineas;
}

function extraerResumenLiquidacionBBVA(text: string): BBVALiquidacionResumen {
  const fechaLiquidacion = text.match(/Data\s+de\s+liquidaci[oó]\s*(\d{2}\/\d{2}\/\d{4})/i)?.[1];
  const cuentaAbono = text.match(/Compte\s+d['’]abonament\s+de\s+bestreta\s*((?:[A-Z]{2}\s*\d[\s\d]*){1,})/i)?.[1]
    ?.replace(/\s+/g, '');
  const taeText = text.replace(/\s+/g, ' ').match(/TAE\s*([\d.,]+)\s*%/i)?.[1];

  return {
    fechaLiquidacion,
    cuentaAbono,
    totalRemesa: extraerImporteEtiquetado(text, /Import\s+nominal\s*([\d.,]+)\s*EUR/i) ?? null,
    totalComisiones: extraerImporteEtiquetado(text, /Import\s+comissi[oó]\s*([\d.,]+)\s*EUR/i),
    // Sólo acepta la línea fiscal explícita de comisión. No se calcula IVA por
    // porcentaje ni como residuo contra el neto.
    totalIvaComision: extraerImporteEtiquetado(text, /Impostos?\s+S\/\s*COM\s*\(\s*IVA[^)]*\)\s*([\d.,]+)\s*EUR/i),
    totalIntereses: extraerImporteEtiquetado(text, /Import\s+interessos\s*([\d.,]+)\s*EUR/i),
    totalDeducir: extraerImporteEtiquetado(text, /Import\s+a\s+deduir\s*([\d.,]+)\s*EUR/i),
    netoBancario: extraerImporteEtiquetado(text, /L[ií]quid\s+a\s+favor\s+seu\s*([\d.,]+)\s*EUR/i),
    tae: taeText ? parseFloat(taeText.replace(',', '.')) : undefined,
  };
}

function calcularCuadreLiquidacion(resumen: BBVALiquidacionResumen, lineas: readonly ConfirmingLineaParsed[], requiereDetalle = true): ConfirmingCuadre {
  const allGlobal = [resumen.totalRemesa, resumen.totalComisiones, resumen.totalIvaComision, resumen.totalIntereses, resumen.netoBancario]
    .every((value) => typeof value === 'number' && Number.isFinite(value));
  const diferenciaCentimos = allGlobal
    ? importeACentimos(resumen.totalRemesa!) - importeACentimos(resumen.totalIntereses!) - importeACentimos(resumen.totalComisiones!) - importeACentimos(resumen.totalIvaComision!) - importeACentimos(resumen.netoBancario!)
    : undefined;
  const diferenciaDeducirCentimos = resumen.totalDeducir !== undefined && resumen.totalIntereses !== undefined && resumen.totalComisiones !== undefined && resumen.totalIvaComision !== undefined
    ? importeACentimos(resumen.totalDeducir) - importeACentimos(resumen.totalIntereses) - importeACentimos(resumen.totalComisiones) - importeACentimos(resumen.totalIvaComision)
    : undefined;
  const diferenciaNominalLineasCentimos = lineas.length > 0 && lineas.every(line => line.importe !== null) && resumen.totalRemesa !== null && resumen.totalRemesa > 0
    ? importeACentimos(sumaImportes(lineas, 'importe')) - importeACentimos(resumen.totalRemesa!)
    : undefined;
  const diferenciaInteresesLineasCentimos = lineas.length > 0 && lineas.every(line => line.intereses !== undefined) && resumen.totalIntereses !== undefined
    ? importeACentimos(sumaImportes(lineas, 'intereses')) - importeACentimos(resumen.totalIntereses)
    : undefined;
  const diferenciaComisionesLineasCentimos = lineas.length > 0 && lineas.every(line => line.comision !== undefined) && resumen.totalComisiones !== undefined
    ? importeACentimos(sumaImportes(lineas, 'comision')) - importeACentimos(resumen.totalComisiones)
    : undefined;
  const diferencias = [diferenciaCentimos, diferenciaDeducirCentimos, diferenciaNominalLineasCentimos, diferenciaInteresesLineasCentimos, diferenciaComisionesLineasCentimos]
    .filter((value): value is number => value !== undefined);

  return {
    estado: diferencias.some((value) => value !== 0) ? 'DESCUADRE' : allGlobal && (!requiereDetalle || lineas.length > 0) ? 'CUADRA' : 'NO_VERIFICABLE',
    diferenciaCentimos,
    diferenciaDeducirCentimos,
    diferenciaNominalLineasCentimos,
    diferenciaInteresesLineasCentimos,
    diferenciaComisionesLineasCentimos,
  };
}

/**
 * Variante pura de la liquidación BBVA para la capa de lectura y sus fixtures.
 * `text` procede del PDF y `pages` de PDF.js; ningún campo económico se deriva
 * de un residuo ni se toma de un XLS asociado.
 */
export function parseBBVALiquidacionTextAndPositions(input: {
  text: string;
  pages: readonly (readonly BBVACesionPositionalText[])[];
  sourceHash?: string;
  sociedad?: string;
  cliente?: string;
  contrato?: string;
  fechaDocumento?: string;
}): ConfirmingParseResult {
  const resumen = extraerResumenLiquidacionBBVA(input.text);
  const lineas = extractBBVALiquidacionLines(input.pages);
  const cuadre = calcularCuadreLiquidacion(resumen, lineas);
  const fechaLiquidacion = resumen.fechaLiquidacion;

  return {
    banco: 'BBVA',
    tipoDocumento: 'LIQUIDACION',
    procedencia: {
      documento: 'BBVA_PDF',
      resumen: 'ETIQUETAS_PDF',
      lineas: lineas.length > 0 ? 'COORDENADAS_PDF' : 'NO_APLICA',
      netoBancario: resumen.netoBancario === undefined ? 'NO_DISPONIBLE' : 'ETIQUETA_PDF',
      ivaComision: resumen.totalIvaComision === undefined ? 'NO_DISPONIBLE' : 'ETIQUETA_PDF',
    },
    sourceHash: input.sourceHash,
    documentReference: explicitDocumentReference(input.text),
    sociedad: input.sociedad,
    cliente: input.cliente,
    contrato: input.contrato,
    fechaDocumento: input.fechaDocumento ?? fechaLiquidacion,
    fechaLiquidacion,
    cuentaAbono: resumen.cuentaAbono,
    totalRemesa: resumen.totalRemesa,
    totalNeto: resumen.netoBancario,
    netoBancario: resumen.netoBancario,
    totalComisiones: resumen.totalComisiones,
    totalIvaComision: resumen.totalIvaComision,
    totalIntereses: resumen.totalIntereses,
    totalDeducir: resumen.totalDeducir,
    totalGastosFinancieros: resumen.totalDeducir,
    cuadre,
    tae: resumen.tae,
    lineas,
    rawText: input.text.substring(0, 500),
  };
}

/**
 * Heurística histórica de inventario (NO acredita banco ni tipo documental).
 * parseConfirmingFile y el lector manual no usan esta función para despachar.
 */
export function detectarTipoConfirming(fileName: string): 'bbva_pdf' | 'caixa_xls' | 'caixa_pdf' | 'unknown' {
  const name = fileName.toLowerCase();
  
  // BBVA: DEA_Confirming BBVA_*.pdf, DPC_Confirming BBVA_*.pdf, DPC_ConfirmingBBVA_*.pdf
  if (name.includes('confirmingbbva') && name.endsWith('.pdf')) return 'bbva_pdf';
  if (name.includes('confirming bbva') && name.endsWith('.pdf')) return 'bbva_pdf';
  if (name.includes('confirming_bbva') && name.endsWith('.pdf')) return 'bbva_pdf';
  if (name.includes('cesi') && name.endsWith('.pdf')) return 'bbva_pdf';
  if ((name.startsWith('dpc_') || name.startsWith('dea_') || name.startsWith('dpc ') || name.startsWith('dea ')) && name.endsWith('.pdf') && !name.includes('caixa')) return 'bbva_pdf';
  
  // CaixaBank XLS
  if (name.includes('caixa') && (name.endsWith('.xls') || name.endsWith('.xlsx'))) return 'caixa_xls';
  
  // CaixaBank PDF
  if (name.includes('caixa') && name.endsWith('.pdf')) return 'caixa_pdf';
  
  // Fallback: si tiene "cesion" o "credito" en el nombre es BBVA
  if ((name.includes('cesion') || name.includes('credito') || name.includes('crédito')) && name.endsWith('.pdf')) return 'bbva_pdf';
  
  return 'unknown';
}

/**
 * Parsea un PDF de Confirming BBVA.
 * 
 * Distingue dos formatos documentales incompatibles:
 * - "Cesión de créditos": tabla nominal de facturas. No liquida ni declara
 *   intereses/comisiones por línea; se extrae únicamente IMPORTE/(EUR) mediante
 *   cabecera y coordenadas.
 * - "Liquidació de bestretes": declara un resumen financiero y una tabla. El
 *   resumen se lee por etiqueta y la tabla por coordenadas de las cabeceras.
 *
 * Estructura de la liquidación:
 * - Página 1: Datos generales (Import nominal, comissió, interessos, TAE, Líquid a favor)
 * - Página 2: Tabla de facturas con columnas:
 *   Núm. factura | Referència | Data de pagament | Comissió | Interès(=importe) | Tipus | Import(=intereses)
 * 
 * IMPORTANTE: En la tabla de facturas:
 * - Columna "Interès" = IMPORTE NOMINAL de la factura (no son intereses)
 * - Columna "Import" = INTERESES cobrados por el banco
 * - Columna "Comissió" = Comisión cobrada por el banco
 * - Columna "Tipus" = Tipo de interés (ej: 2.483)
 */
export async function parseBBVACesionCreditos(buffer: Buffer, fileName?: string, extracted?: ConfirmingPdfExtraction): Promise<ConfirmingParseResult> {
  const pdf = extracted ?? await extractConfirmingPdf(buffer);
  const text = pdf.text;
  const sourceHash = createHash('sha256').update(buffer).digest('hex');
  // El nombre original se conserva como metadato, nunca como evidencia.
  const normalized = normalizarEtiquetaPDF(text);
  const dpc = /POWERTRAIN|CHASSIS/.test(normalized), dea = /EUROPE|ASIA/.test(normalized);
  const sociedad = dpc === dea ? undefined : dpc ? 'DPC' : 'DEA';

  // Extraer cliente
  let cliente: string | undefined;
  const clienteMatch = text.match(/Client\s*(.+)/i);
  if (clienteMatch) {
    cliente = clienteMatch[1].replace(/^\s+/, '').trim();
    cliente = cliente.replace(/[A-Z]\d{8}.*$/, '').trim();
  }
  if (!cliente) {
    const clienteMatch2 = text.match(/A CARGO DE:\s*([\s\S]+?)(?:\n|QUE SE CEDEN)/);
    if (clienteMatch2) {
      cliente = clienteMatch2[1].replace(/\n/g, ' ').trim();
    }
  }
  
  // Extraer contrato
  let contrato: string | undefined;
  const contratoMatch = text.match(/contracte\s+([\d\s]+)/i) || text.match(/CONTRATO:\s*([\d\s\-]+)/);
  if (contratoMatch) {
    contrato = contratoMatch[1].trim();
  }
  
  const fechaDocumento = text.match(/(?:Data de liquidaci[oó]|Fecha (?:del documento|de liquidaci[oó]n))\s*:?\s*(\d{2}\/\d{2}\/\d{4})/i)?.[1];
  const positionedPages = pdf.pages;
  const cesionLineas = extractBBVACesionNominalLines(positionedPages);
  // Algunas fuentes fragmentan palabras en caracteres separados. El título
  // compacto sigue siendo documental, no una clasificación por nombre.
  const tituloCompacto = normalizarEtiquetaPDF(text).replace(/\s/g, '');
  const cesionSinLiquidacion = /CESIONDECREDITOS|CESSIODECREDITS|CESIODECREDITS/.test(tituloCompacto)
    && !/LIQUIDACIO[N]?DEBESTRETES|LIQUIDACIONDEANTICIPOS/.test(tituloCompacto);
  if (cesionLineas.length > 0 || cesionSinLiquidacion) {
    return {
      banco: 'BBVA',
      tipoDocumento: 'AVISO_CESION',
      procedencia: {
        documento: 'BBVA_PDF',
        resumen: 'NO_APLICA',
        lineas: cesionLineas.length ? 'COORDENADAS_PDF' : 'NO_APLICA',
        netoBancario: 'NO_DISPONIBLE',
        ivaComision: 'NO_DISPONIBLE',
      },
      sourceHash,
      nombreOriginal: fileName,
      documentReference: explicitDocumentReference(text),
      sociedad,
      cliente,
      contrato,
      fechaDocumento,
      totalRemesa: cesionLineas.length ? sumaImportes(cesionLineas, 'importe') : null,
      cuadre: { estado: 'NO_APLICA' },
      lineas: cesionLineas,
      rawText: text.substring(0, 500),
    };
  }
  return { ...parseBBVALiquidacionTextAndPositions({
    text,
    pages: positionedPages,
    sourceHash,
    sociedad,
    cliente,
    contrato,
    fechaDocumento,
  }), nombreOriginal: fileName };
}

/**
 * Parsea un XLS de CaixaBank con detalle de facturas
 * 
 * Columnas: Núm. factura | Fecha factura | Fecha vencimiento | Importe factura | Importe neto
 * El neto XLS es un dato de detalle distinto al abono bancario PDF. Como no
 * declara el IVA de comisión ni desglosa conceptos, no se transforman sus
 * diferencias en intereses, comisión, IVA o gastos financieros.
 */
type CaixaSheetTable = { sheetName: string; headerRow: number; columns: Map<string, number>; rows: unknown[][] };
const XLS_HEADER_SCAN_ROWS = 64;

function classifyCaixaColumn(value: unknown): string | null {
  const label = normalizarEtiquetaPDF(String(value ?? '')).replace(/[º°]/g, '');
  if (/^(?:N[UÚ]M\.?|NUMERO|N\.?)\s*(?:DE\s+)?FACTURA$/.test(label)) return 'factura';
  if (/^(?:IMPORTE (?:DE (?:LA )?)?FACTURA|IMPORTE NOMINAL|NOMINAL)$/.test(label)) return 'importe';
  if (/^IMPORTE NETO$/.test(label)) return 'neto';
  if (/^(?:FECHA|DATA)(?: DE)? FACTURA$/.test(label)) return 'fechaFactura';
  if (/^(?:FECHA|DATA)(?: DE)? VENCIMIENTO$/.test(label)) return 'fechaVencimiento';
  return null;
}

function findCaixaTables(book: XLSX.WorkBook): CaixaSheetTable[] {
  const candidates: CaixaSheetTable[] = [];
  for (const sheetName of book.SheetNames) {
    const rows = XLSX.utils.sheet_to_json<unknown[]>(book.Sheets[sheetName], { header: 1, defval: '', blankrows: true, range: 0 });
    for (let r = 0; r < Math.min(rows.length, XLS_HEADER_SCAN_ROWS); r++) {
      const columns = new Map<string, number>();
      let duplicate = false;
      rows[r].forEach((value, c) => {
        const key = classifyCaixaColumn(value);
        if (key) { if (columns.has(key)) duplicate = true; columns.set(key, c); }
      });
      if (columns.has('factura') && columns.has('importe')) {
        if (duplicate) throw new Error('CONFIRMING_TABLE_AMBIGUOUS');
        candidates.push({ sheetName, headerRow: r, columns, rows });
      }
    }
  }
  return candidates;
}

/** Strict numeric cell parser: absence, malformed cells and percentages stay absent. */
function explicitAmount(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) && value >= 0 && Number.isSafeInteger(Math.round(value * 100)) && Math.abs(value * 100 - Math.round(value * 100)) < 0.000001 ? value : undefined;
  const token = String(value ?? '').trim().replace(/\s*(?:EUR|€)$/, '').trim();
  if (!/^(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d{2})?$/.test(token)) return undefined;
  const result = Number(token.replace(/\./g, '').replace(',', '.'));
  return explicitAmount(result);
}

function exactInvoice(value: unknown): string | null {
  const token = String(value ?? '').replace(/\s+/g, '').toUpperCase();
  return /^DRAX\d{2}\/\d{1,12}$/.test(token) ? token : null;
}

export function parseCaixaBankXLS(buffer: Buffer, fileName?: string, workbook?: XLSX.WorkBook): ConfirmingParseResult {
  const book = workbook ?? readConfirmingWorkbook(buffer);
  const candidates = findCaixaTables(book);
  if (candidates.length !== 1) throw new Error('CONFIRMING_TABLE_UNKNOWN_OR_AMBIGUOUS');
  const { rows, headerRow, columns } = candidates[0];
  const lineas: ConfirmingLineaParsed[] = [];
  const seen = new Set<string>();
  for (const row of rows.slice(headerRow + 1)) {
    const cell = (key: string) => columns.has(key) ? row[columns.get(key)!] : undefined;
    const invoiceCell = String(cell('factura') ?? '').trim();
    if (!invoiceCell || /^(?:TOTAL|TOTALES)(?:\s|$)/i.test(invoiceCell)) continue;
    const numFactura = exactInvoice(invoiceCell);
    if (!numFactura || seen.has(numFactura)) throw new Error('CONFIRMING_INVOICE_AMBIGUOUS');
    seen.add(numFactura);
    lineas.push({ numFactura, importe: explicitAmount(cell('importe')) ?? null,
      importeNeto: explicitAmount(cell('neto')),
      fechaFactura: cell('fechaFactura') ? parseFechaExcel(cell('fechaFactura')) : undefined,
      fechaVencimiento: cell('fechaVencimiento') ? parseFechaExcel(cell('fechaVencimiento')) : undefined,
      procedencia: 'TABLA_XLS' });
  }
  if (!lineas.length) throw new Error('CONFIRMING_TABLE_EMPTY');
  const complete = lineas.every(line => line.importe !== null);
  const completeNet = lineas.every(line => line.importeNeto !== undefined);
  const totalNeto = completeNet ? importeDesdeCentimos(lineas.reduce((sum, line) => sum + importeACentimos(line.importeNeto!), 0)) : undefined;
  return {
    banco: 'CaixaBank', tipoDocumento: 'DETALLE_FACTURAS',
    procedencia: { documento: 'CAIXABANK_XLS', resumen: 'TABLA_XLS', lineas: 'TABLA_XLS',
      netoBancario: 'NO_DISPONIBLE', ivaComision: 'NO_DISPONIBLE',
      ...(completeNet ? { netoXlsSinIva: 'TABLA_XLS_SIN_IVA_EXPLICITO' as const } : {}) },
    sourceHash: createHash('sha256').update(buffer).digest('hex'), nombreOriginal: fileName,
    documentReference: explicitDocumentReference(rows.slice(0, headerRow).map(row => row.map(value => String(value ?? '')).join(' ')).join('\n')),
    totalRemesa: complete ? sumaImportes(lineas, 'importe') : null,
    totalNeto, totalNetoXlsSinIva: totalNeto, cuadre: { estado: 'NO_VERIFICABLE' }, lineas,
  };
}

/**
 * Parsea un PDF de CaixaBank (datos generales del anticipo)
 * Puede contener resumen y/o detalle; sólo una tabla física explícita
 * permite publicar líneas PDF. Sin originales no se presume ningún formato.
 */
function fechaLiquidacionCaixa(text: string): string | undefined {
  const flat = text.replace(/\s+/g, ' ');
  const labelled = flat.match(/(?:Fecha|Data)\s+(?:de\s+)?liquidaci[oó]n?\s*:?\s*(\d{1,2}(?:[\/-]\d{1,2}[\/-]\d{2,4}|\s+[a-záéíóú]{3,10}\.?\s+\d{2,4}))/i)?.[1];
  if (!labelled) return undefined;
  const numeric = labelled.match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{2}|\d{4})$/);
  const written = labelled.match(/^(\d{1,2})\s+([a-záéíóú]{3,10})\.?\s+(\d{2}|\d{4})$/i);
  const months: Record<string, number> = { ene: 1, enero: 1, gen: 1, gener: 1, feb: 2, febrero: 2, febrer: 2, mar: 3, marzo: 3, marc: 3, abr: 4, abril: 4, apr: 4, may: 5, mayo: 5, maig: 5, jun: 6, junio: 6, juny: 6, jul: 7, julio: 7, juliol: 7, ago: 8, agosto: 8, agost: 8, sep: 9, sept: 9, set: 9, septiembre: 9, setembre: 9, oct: 10, octubre: 10, nov: 11, noviembre: 11, novembre: 11, dic: 12, diciembre: 12, des: 12, desembre: 12 };
  const day = Number(numeric?.[1] ?? written?.[1]);
  const month = numeric ? Number(numeric[2]) : months[(written?.[2] ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()];
  const rawYear = numeric?.[3] ?? written?.[3];
  if (!rawYear || !month || !day) return undefined;
  const year = Number(rawYear) + (rawYear.length === 2 ? 2000 : 0);
  const iso = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const parsed = new Date(`${iso}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === iso ? `${String(day).padStart(2, '0')}/${String(month).padStart(2, '0')}/${year}` : undefined;
}

type CaixaPdfTable = { lineas: ConfirmingLineaParsed[]; present: boolean; valid: boolean };

/** Accepts only a physical invoice table with explicit invoice and nominal columns.
 * No paragraphs, totals, Outlook invoice mentions or order-of-text heuristics. */
function extractCaixaPdfTable(pages: readonly (readonly BBVACesionPositionalText[])[]): CaixaPdfTable {
  const lineas: ConfirmingLineaParsed[] = [];
  const seen = new Set<string>();
  let present = false, valid = true;
  for (const page of pages) {
    const bands: BBVACesionPositionalText[][] = [];
    for (const item of [...page].sort((a, b) => b.y - a.y || a.x - b.x)) {
      const last = bands[bands.length - 1];
      const band = last && Math.abs(last[0].y - item.y) <= 2.5 ? last : undefined;
      if (band) band.push(item); else bands.push([item]);
    }
    const headers: { y: number; columns: { key: string; x: number }[] }[] = [];
    for (const row of bands) {
      const sorted = [...row].sort((a, b) => a.x - b.x);
      const cells: { text: string; x: number; end: number }[] = [];
      for (const item of sorted) {
        const previous = cells[cells.length - 1];
        // Join only adjacent fragments within a single physical header cell.
        if (previous && item.x - previous.end >= -1 && item.x - previous.end <= 9) {
          previous.text += ` ${item.text}`; previous.end = item.x + item.width;
        } else cells.push({ text: item.text, x: item.x, end: item.x + item.width });
      }
      const columns = cells.flatMap(cell => {
        const label = normalizarEtiquetaPDF(cell.text);
        const key = classifyCaixaColumn(cell.text) ?? (/^INTERESES$/.test(label) ? 'intereses' : /^COMISION(?:ES)?$/.test(label) ? 'comision' : null);
        return key ? [{ key, x: cell.x }] : [];
      });
      if (columns.some(column => column.key === 'factura') && columns.some(column => column.key === 'importe')) {
        present = true;
        if (new Set(columns.map(column => column.key)).size !== columns.length) valid = false;
        headers.push({ y: row[0].y, columns });
      }
    }
    // Two different tables on one page are not silently combined.
    if (headers.length > 1) { valid = false; continue; }
    const header = headers[0];
    if (!header) {
      // An unrecognised continuation carrying invoice IDs is not silently lost.
      if (page.some(item => /DRAX\s*\d{2}\s*\//i.test(item.text))) valid = false;
      continue;
    }
    const columns = [...header.columns].sort((a, b) => a.x - b.x);
    const cellFor = (row: BBVACesionPositionalText[], key: string) => {
      const index = columns.findIndex(column => column.key === key);
      if (index < 0) return undefined;
      const left = columns[index].x - 3;
      const right = columns[index + 1]?.x ?? Infinity;
      return row.filter(item => item.x >= left && item.x < right - 3).sort((a, b) => a.x - b.x).map(item => item.text).join(' ').trim();
    };
    for (const row of bands.filter(row => row[0].y < header.y - 2.5)) {
      const factura = cellFor(row, 'factura') ?? '';
      const nominal = cellFor(row, 'importe');
      if (/^(?:TOTAL|TOTALES)(?:\s|$)/.test(normalizarEtiquetaPDF(factura))) continue;
      if (!factura && !nominal) continue;
      const numFactura = exactInvoice(factura);
      // Footer prose without invoice or amounts is not a table row.
      if (!numFactura && !/DRAX/i.test(factura) && !/\d+[.,]\d{2}/.test(nominal ?? '')) continue;
      const importe = explicitAmount(nominal);
      if (!numFactura || importe === undefined || importe <= 0 || seen.has(numFactura)) { valid = false; continue; }
      seen.add(numFactura);
      const interestCell = cellFor(row, 'intereses');
      const commissionCell = cellFor(row, 'comision');
      const intereses = explicitAmount(interestCell), comision = explicitAmount(commissionCell);
      if ((interestCell && intereses === undefined) || (commissionCell && comision === undefined)) valid = false;
      const fechaFactura = cellFor(row, 'fechaFactura');
      const fechaVencimiento = cellFor(row, 'fechaVencimiento');
      if (lineas.length >= 10_000) throw new ConfirmingContentLimitError('Detalle PDF fuera de límites.');
      lineas.push({ numFactura, importe, intereses, comision,
        fechaFactura: fechaFactura ? parseFechaExcel(fechaFactura) : undefined,
        fechaVencimiento: fechaVencimiento ? parseFechaExcel(fechaVencimiento) : undefined,
        procedencia: 'TABLA_PDF' });
    }
  }
  // On ambiguity, no partial invoice table is published as an authoritative detail.
  return { lineas: valid ? lineas : [], present, valid };
}

export function parseCaixaBankPDFText(text: string, input: {
  fileName?: string; sourceHash?: string; pages?: readonly (readonly BBVACesionPositionalText[])[];
} = {}): ConfirmingParseResult {
  if (isCaixaCatalanLiquidationContent(text, input.pages)) {
    // Reserved Catalan content never falls through to the Spanish parser.
    return parseCaixaBankCatalanPDFText(text, input) ?? {
      banco: 'CaixaBank', tipoDocumento: 'NO_CLASIFICADO', sourceHash: input.sourceHash,
      nombreOriginal: input.fileName, totalRemesa: null, lineas: [], cuadre: { estado: 'NO_VERIFICABLE' },
    };
  }
  const cliente = text.match(/Cliente\s*\n?\s*(.+)/i)?.[1]?.trim();
  const fechaLiquidacion = fechaLiquidacionCaixa(text);
  const cuentaAbono = text.match(/Cuenta\s+(?:de\s+)?abono\s*:?\s*([^\r\n]+)/i)?.[1]?.trim();
  const table = extractCaixaPdfTable(input.pages ?? []);
  // Exclude table rows from summary lookups: a table header followed by a number
  // must never be mistaken for a labelled global amount.
  const summaryText = input.pages ? input.pages.map(page => {
    const lines = new Map<number, BBVACesionPositionalText[]>();
    for (const item of page) {
      const key = Math.round(item.y / 2.5);
      lines.set(key, [...(lines.get(key) ?? []), item]);
    }
    return [...lines.values()].sort((a, b) => b[0].y - a[0].y)
      .map(row => [...row].sort((a, b) => a.x - b.x).map(item => item.text).join(' '))
      .filter(row => !/DRAX\s*\d{2}\s*\//i.test(row))
      .filter(row => !/(?:N[ÚU]M\.?|N[ÚU]MERO)\s*(?:DE\s+)?FACTURA/i.test(row)).join('\n');
  }).join('\n') : text;
  const declaredNominal = extraerImporteEtiquetado(summaryText, /(?:Importe\s+(?:total\s+)?(?:factura(?:s)?|nominal)|Total\s+nominal)\s*:?\s*([\d.,]+)\s*(?:EUR|€)?/i);
  const totalRemesa = declaredNominal ?? (table.lineas.length ? sumaImportes(table.lineas, 'importe') : null);
  const netoBancario = extraerImporteEtiquetado(summaryText, /Importe\s+neto\s*:?\s*([\d.,]+)\s*(?:EUR|€)?/i);
  const totalIntereses = extraerImporteEtiquetado(summaryText, /Intereses\s*:?\s*([\d.,]+)\s*(?:EUR|€)?/i);
  const ivaPattern = /IVA(?:\s+(?:s\/|sobre))?(?:\s+comisi[oó]n(?:es)?)?(?:\s*\(\s*[\d.,]+\s*%\s*\))?\s*:?\s*([\d.]+,\d{2})(?!\s*%)/gi;
  const commissionText = summaryText.replace(/\s+/g, ' ').replace(ivaPattern, ' ');
  const totalComisiones = extraerImporteEtiquetado(commissionText, /(?:^|\s)Comisi[oó]n(?:es)?\s*:?\s*(\d+(?:\.\d{3})*(?:,\d{2})?)(?![\d.,]|\s*%)/i);
  const totalIvaComision = extraerImporteEtiquetado(summaryText, /IVA(?:\s+(?:s\/|sobre))?(?:\s+comisi[oó]n(?:es)?)?(?:\s*\(\s*[\d.,]+\s*%\s*\))?\s*:?\s*([\d.]+,\d{2})(?!\s*%)/i);
  const totalDeducir = extraerImporteEtiquetado(summaryText, /(?:Total\s+)?(?:a\s+)?deducir\s*:?\s*([\d.,]+)\s*(?:EUR|€)?/i);
  const compact = normalizarEtiquetaPDF(text).replace(/\s/g, '');
  const summaryPresent = (declaredNominal ?? 0) > 0 && netoBancario !== undefined;
  const cesion = /CESIONDECREDITOS|CESSIODECREDITS|CESIODECREDITS/.test(compact);
  const tipoDocumento: ConfirmingTipoDocumento = cesion && summaryPresent ? 'NO_CLASIFICADO'
    : cesion ? 'AVISO_CESION'
      : summaryPresent ? 'LIQUIDACION'
        : table.lineas.length || /(?:OUTLOOK|DESDE|ENVIADO)/.test(normalizarEtiquetaPDF(text)) && /(?:OS\s+PASO\s+DETALLE|DETALLE\s+DE\s+LAS\s+FACTURAS)/.test(normalizarEtiquetaPDF(text)) ? 'DETALLE_FACTURAS' : 'NO_CLASIFICADO';
  const detalleFacturasPdfCompleto = tipoDocumento === 'LIQUIDACION' && table.valid && table.lineas.length > 0 && declaredNominal !== undefined
    && importeACentimos(sumaImportes(table.lineas, 'importe')) === importeACentimos(declaredNominal);
  const cuadre = tipoDocumento === 'LIQUIDACION'
    ? calcularCuadreLiquidacion({ totalRemesa, totalComisiones, totalIvaComision, totalIntereses, totalDeducir, netoBancario }, table.lineas, false)
    : { estado: 'NO_APLICA' as const };
  if (table.present && !table.valid && cuadre.estado !== 'DESCUADRE') cuadre.estado = 'NO_VERIFICABLE';
  return {
    banco: 'CaixaBank', tipoDocumento,
    procedencia: { documento: 'CAIXABANK_PDF', resumen: declaredNominal === undefined && table.lineas.length ? 'TABLA_PDF' : 'ETIQUETAS_PDF',
      lineas: table.lineas.length ? 'TABLA_PDF' : 'NO_APLICA',
      netoBancario: netoBancario === undefined ? 'NO_DISPONIBLE' : 'ETIQUETA_PDF',
      ivaComision: totalIvaComision === undefined ? 'NO_DISPONIBLE' : 'ETIQUETA_PDF' },
    sourceHash: input.sourceHash, nombreOriginal: input.fileName,
    documentReference: explicitDocumentReference(text),
    ...(detalleFacturasPdfCompleto ? { detalleFacturasPdfCompleto: true as const } : {}),
    cliente, fechaDocumento: fechaLiquidacion, fechaLiquidacion, cuentaAbono,
    totalRemesa, totalNeto: netoBancario, netoBancario, totalComisiones, totalIvaComision,
    totalIntereses, totalDeducir, totalGastosFinancieros: totalDeducir, cuadre,
    lineas: table.lineas, rawText: text.substring(0, 500),
  };
}

export async function parseCaixaBankPDF(buffer: Buffer, fileName?: string): Promise<ConfirmingParseResult> {
  const pdf = await extractConfirmingPdf(buffer);
  return parseCaixaBankPDFText(pdf.text, { fileName, sourceHash: createHash('sha256').update(buffer).digest('hex'), pages: pdf.pages });
}

/**
 * Función principal: parsea cualquier archivo de confirming
 */
/** Optional preflight values are internal native extraction results, never browser input. */
export async function parseConfirmingFile(
  buffer: Buffer, fileName: string,
  extracted: { pdf?: ConfirmingPdfExtraction; workbook?: XLSX.WorkBook } = {},
): Promise<ConfirmingParseResult | null> {
  const pdfMagic = Buffer.from(buffer.subarray(0, 5)).equals(Buffer.from('%PDF-'));
  if (pdfMagic) {
    const pdf = extracted.pdf ?? await extractConfirmingPdf(buffer);
    const authorizedSummary = parseAuthorizedCaixaSummary(pdf.text, createHash('sha256').update(buffer).digest('hex'), fileName);
    if (authorizedSummary) return authorizedSummary;
    const banco = bankByContent(pdf.text);
    if (!banco) return null;
    if (banco === 'BBVA') {
      const compact = normalizarEtiquetaPDF(pdf.text).replace(/\s/g, '');
      const cesion = /CESIONDECREDITOS|CESSIODECREDITS|CESIODECREDITS/.test(compact);
      const liquidacion = /LIQUIDACIO[N]?DEBESTRETES|LIQUIDACIONDEANTICIPOS/.test(compact);
      if (cesion === liquidacion) return null;
      return parseBBVACesionCreditos(buffer, fileName, pdf);
    }
    const result = parseCaixaBankPDFText(pdf.text, { fileName, sourceHash: createHash('sha256').update(buffer).digest('hex'), pages: pdf.pages });
    return result.tipoDocumento === 'NO_CLASIFICADO' || result.tipoDocumento === 'DETALLE_FACTURAS' && !result.lineas.length ? null : result;
  }
  const ole = Buffer.from(buffer.subarray(0, 8)).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]));
  const zip = Buffer.from(buffer.subarray(0, 4)).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
  if (!ole && !zip) return null;
  const book = extracted.workbook ?? readConfirmingWorkbook(buffer);
  const bookText = book.SheetNames.map(name => XLSX.utils.sheet_to_csv(book.Sheets[name])).join('\n');
  if (bankByContent(bookText) !== 'CaixaBank') return null;
  try { return parseCaixaBankXLS(buffer, fileName, book); }
  catch (error) { if (error instanceof ConfirmingContentLimitError) throw error; return null; }
}

/** A generic invoice table or a filename never identifies a bank. Multiple bank
 * names (including Santander) are deliberately fail-closed pending originals. */
function bankByContent(text: string): 'BBVA' | 'CaixaBank' | null {
  const normalized = normalizarEtiquetaPDF(text);
  const issuerLines = normalized.match(/(?:BANCO\s+EMISOR|ENTIDAD\s+EMISORA|EMITIDO\s+POR)\s*:\s*(?:BBVA|BANCO BILBAO VIZCAYA ARGENTARIA|CAIXABANK|CAIXA BANK|LA CAIXA|SANTANDER|SABADELL|BANKINTER|ABANCA|UNICAJA)\b/g) ?? [];
  const issuers = new Set(issuerLines.map(line => /BBVA|BANCO BILBAO VIZCAYA ARGENTARIA/.test(line) ? 'BBVA' : /CAIXABANK|CAIXA BANK|LA CAIXA/.test(line) ? 'CaixaBank' : 'other'));
  if (issuers.size > 0) return issuers.size === 1 && !issuers.has('other') ? [...issuers][0] as 'BBVA' | 'CaixaBank' : null;
  const bbva = /\bBBVA\b|BANCO BILBAO VIZCAYA ARGENTARIA/.test(normalized);
  const caixa = /\bCAIXABANK\b|\bCAIXA BANK\b|\bLA CAIXA\b/.test(normalized);
  const other = /\bSANTANDER\b|\bSABADELL\b|\bBANKINTER\b|\bABANCA\b|\bUNICAJA\b/.test(normalized);
  if (other || bbva === caixa) return null;
  return bbva ? 'BBVA' : 'CaixaBank';
}

/** Only explicitly labelled documentary operation references are pairable.
 * Unknown/multiple values stay absent; a contract/IBAN/date is never a fallback. */
function explicitDocumentReference(text: string): string | undefined {
  const values = new Set<string>();
  for (const line of text.split(/\r?\n/)) {
    const normalized = normalizarEtiquetaPDF(line);
    const match = normalized.match(/^(?:(?:REFERENCIA|NUMERO|NUM\.?|N[O.])\s+(?:(?:DE\s+)?(?:LA\s+)?)?(?:OPERACION|OPERACIO|LIQUIDACION|LIQUIDACIO)\s*:?\s+|REFERENCIA\s*:\s*)([A-Z0-9][A-Z0-9._\/-]{3,63})$/);
    if (!match) continue;
    const value = match[1];
    if (/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(value) || /^\d{1,4}[.\/-]\d{1,2}[.\/-]\d{1,4}$/.test(value)
      || /^\d+[.,]\d{2}$/.test(value) || !/\d/.test(value)) continue;
    values.add(value);
  }
  return values.size === 1 ? [...values][0] : undefined;
}

// --- Utilidades ---

function parseImporteEspanol(valor: unknown): number {
  return explicitAmount(valor) ?? Number.NaN;
}

function parseFechaExcel(valor: any): string | undefined {
  if (!valor) return undefined;
  
  if (typeof valor === 'number') {
    const date = new Date((valor - 25569) * 86400 * 1000);
    if (!Number.isFinite(date.getTime())) return undefined;
    const day = String(date.getUTCDate()).padStart(2, '0');
    const month = String(date.getUTCMonth() + 1).padStart(2, '0');
    const year = date.getUTCFullYear();
    return `${day}-${month}-${year}`;
  }
  
  const str = String(valor).trim();
  const abbreviated = fechaLiquidacionCaixa(`Fecha liquidación ${str}`);
  if (abbreviated) return abbreviated.replace(/\//g, '-');
  const match = str.match(/(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/);
  if (match) {
    return `${match[1].padStart(2, '0')}-${match[2].padStart(2, '0')}-${match[3]}`;
  }
  
  return str;
}

/**
 * Normaliza un número de factura para comparación
 */
export function normalizarNumFactura(numFactura: string): string {
  return numFactura
    .toUpperCase()
    .replace(/\s+/g, '')
    .replace(/\/0+(\d)/, '/$1');
}
