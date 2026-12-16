import { Font } from "@react-pdf/renderer";

/**
 * Registra un callback de guionado seguro para @react-pdf/renderer.
 *
 * - Palabras normales en español (<= 16 caracteres) NUNCA se dividen: saltan
 *   naturalmente en los espacios sin cortar sílabas ni palabras.
 * - Solo los tokens técnicos largos sin espacios (> 16 caracteres, ej. SKUs,
 *   lotes, referencias bancarias o hashes) se subdividen de forma controlada
 *   para evitar que desborden el ancho de su columna en tablas.
 */
try {
  Font.registerHyphenationCallback((word) => {
    if (!word) return [""];

    // Limpiar caracteres no imprimibles o separadores invisibles previos
    const clean = word.replace(/[\u200b\u00ad]/g, "");

    // Nunca dividir palabras normales en español ni códigos cortos
    if (clean.length <= 16) return [clean];

    // Token largo con delimitadores técnicos (-, _, /, ., :, #, |, \)
    if (/[-_/.:#|\\]/.test(clean)) {
      const rawParts = clean.split(/(?=[-_/.:#|\\])/).filter(Boolean);
      const parts: string[] = [];
      for (const part of rawParts) {
        if (part.length > 14) {
          for (let i = 0; i < part.length; i += 8) {
            parts.push(part.slice(i, i + 8));
          }
        } else {
          parts.push(part);
        }
      }
      return parts.length > 0 ? parts : [clean];
    }

    // Token largo continuo sin espacios (> 16 chars, ej. hash o referencia larga)
    const chunks: string[] = [];
    for (let i = 0; i < clean.length; i += 8) {
      chunks.push(clean.slice(i, i + 8));
    }
    return chunks;
  });
} catch {
  // Manejo seguro para SSR o entornos sin Font
}

/**
 * Limpia y normaliza códigos largos o valores en celdas PDF.
 */
export function formatPdfCode(value: unknown): string {
  if (value == null) return "---";
  const str = String(value).trim();
  if (!str) return "---";
  return str;
}

/**
 * Procesa el contenido de una celda de tabla PDF para asegurar que cualquier
 * cadena, número o fragmento de texto con códigos/SKUs largos se normalice limpiamente.
 */
export function processPdfCellContent(children: unknown): unknown {
  if (children == null || children === false) return "";
  if (typeof children === "string" || typeof children === "number") {
    return formatPdfCode(children);
  }
  if (Array.isArray(children)) {
    return children.map((child) =>
      typeof child === "string" || typeof child === "number"
        ? formatPdfCode(child)
        : child
    );
  }
  return children;
}
