import {
  emptyM9Extracted,
  M9_MAX_PAGES,
  M9_MAX_TEXT_LENGTH,
  parseM9InvoiceText,
  type M9Extracted,
} from "./m9-extraction";

export const M9_MAX_PDF_BYTES = 8 * 1024 * 1024;

// Importar el módulo interno: el entrypoint de pdf-parse 1.1.1 intenta leer fixtures.
// Solo procesa bytes en memoria. No se proporcionan URLs, archivos ni servicios OCR.
const pdfParse = require("pdf-parse/lib/pdf-parse.js") as (
  bytes: Uint8Array,
  options: { max: number; pagerender: (page: PdfPage) => Promise<string> },
) => Promise<{ numpages: number; numrender: number; text: string }>;

type PdfItem = { str?: unknown; transform?: number[]; width?: number; height?: number };
type PdfPage = {
  getTextContent(options: { normalizeWhitespace: boolean; disableCombineTextItems: boolean }): Promise<{ items: PdfItem[] }>;
};

/** PDF local, sin OCR ni llamadas externas; devuelve incidencias en lugar de datos parciales. */
export async function extractM9Pdf(bytes: Buffer): Promise<M9Extracted> {
  if (!Buffer.isBuffer(bytes) || !bytes.length) {
    return emptyM9Extracted("PDF vacío o bytes no válidos; revisión manual.");
  }
  if (bytes.length > M9_MAX_PDF_BYTES) {
    return emptyM9Extracted("PDF excede el límite de 8 MB; revisión manual.");
  }
  if (bytes.length < 8 || bytes.subarray(0, 5).toString("ascii") !== "%PDF-" || !/^[12]\.\d$/.test(bytes.subarray(5, 8).toString("ascii"))) {
    return emptyM9Extracted("Cabecera/magic PDF no válida; revisión manual.");
  }

  let failure: string | null = null;
  let characters = 0;
  let pagesRendered = 0;
  const pagerender = async (page: PdfPage): Promise<string> => {
    // pdf-parse absorbe errores de pagerender: registrar fallos y descartar TODO el resultado.
    if (failure) return "";
    pagesRendered++;
    if (pagesRendered > M9_MAX_PAGES) {
      failure = "PDF excede el límite de 50 páginas; revisión manual.";
      return "";
    }
    try {
      const content = await page.getTextContent({ normalizeWhitespace: false, disableCombineTextItems: false });
      if (!Array.isArray(content.items) || content.items.length > 50_000) {
        failure = "Página PDF excede el límite de elementos de texto o no es legible; revisión manual.";
        return "";
      }
      const items: Array<{ text: string; x: number; y: number; width: number }> = [];
      for (const item of content.items) {
        if (typeof item.str !== "string" || !item.str.trim()) continue;
        characters += item.str.length;
        if (characters > M9_MAX_TEXT_LENGTH || item.str.length > 4_096) {
          failure = "Texto PDF excede el límite de longitud; revisión manual.";
          return "";
        }
        const x = item.transform?.[4], y = item.transform?.[5];
        if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(item.width) || item.width! < 0) {
          failure = "Geometría del texto PDF no legible; revisión manual.";
          return "";
        }
        items.push({ text: item.str, x: x!, y: y!, width: item.width! });
      }
      items.sort((a, b) => b.y - a.y || a.x - b.x);
      const lines: Array<{ y: number; items: typeof items }> = [];
      for (const item of items) {
        const last = lines[lines.length - 1];
        if (last && Math.abs(last.y - item.y) <= 2) last.items.push(item);
        else lines.push({ y: item.y, items: [item] });
      }
      const rendered = lines.map((line) => {
        line.items.sort((a, b) => a.x - b.x);
        let value = "";
        let right: number | null = null;
        for (const item of line.items) {
          if (right !== null) value += item.x - right > 12 ? "\t" : " ";
          value += item.text;
          right = item.x + item.width;
        }
        return value;
      }).join("\n");
      // Contar también separadores añadidos, sin permitir truncamientos silenciosos.
      characters += rendered.length - items.reduce((sum, item) => sum + item.text.length, 0) + 3;
      if (characters > M9_MAX_TEXT_LENGTH || rendered.split("\n").some((line) => line.length > 4_096)) {
        failure = "Texto PDF excede el límite de longitud; revisión manual.";
        return "";
      }
      // Frontera explícita: una etiqueta al final de página no consume datos de la siguiente.
      return `\f${rendered}`;
    } catch {
      failure = "No se pudo extraer el texto de una página PDF; revisión manual, OCR local no disponible.";
      return "";
    }
  };

  try {
    // Copia de tamaño exacto: PDF.js antiguo espera Uint8Array.slice, no vistas de Buffer.
    const pdf = await pdfParse(new Uint8Array(bytes), { max: M9_MAX_PAGES, pagerender });
    if (!Number.isInteger(pdf.numpages) || pdf.numpages < 1 || pdf.numpages > M9_MAX_PAGES) {
      return emptyM9Extracted("PDF inválido o excede el límite de 50 páginas; revisión manual.");
    }
    if (failure) return emptyM9Extracted(failure);
    if (pdf.numrender !== pdf.numpages || pagesRendered !== pdf.numpages || typeof pdf.text !== "string") {
      return emptyM9Extracted("PDF con páginas sin extracción completa; revisión manual.");
    }
    return parseM9InvoiceText(pdf.text);
  } catch {
    // No propagar mensajes del parser (pueden contener información del documento).
    return emptyM9Extracted("PDF ilegible, dañado, cifrado o no compatible; revisión manual. OCR local no disponible; no se usan servicios externos.");
  }
}
