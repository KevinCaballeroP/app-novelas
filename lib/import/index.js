// lib/import/index.js
// Punto de entrada del analizador de importación. Puro JS: se usa igual en el
// navegador (pantalla "Probar archivo") y en el servidor (validación al importar).
// No escribe en ningún sitio.

import { parseMarkdownFile } from "./markdown.js";
import { parseJsonFile } from "./json.js";
import { runChecks } from "./checks.js";

export const MAX_FILE_BYTES = 30 * 1024 * 1024;

export function detectFormat(fileName = "", text = "") {
  const ext = String(fileName).toLowerCase().split(".").pop();
  if (ext === "json") return "json";
  if (ext === "md" || ext === "markdown" || ext === "txt") return "markdown";
  return /^\s*[{[]/.test(String(text).replace(/^﻿/, "")) ? "json" : "markdown";
}

/**
 * Analiza el contenido de un archivo de importación.
 * @param {string} text contenido del archivo
 * @param {{fileName?: string, existingChapters?: Array<{index,title,content?}>}} opts
 */
export function analyzeImportFile(text, { fileName = "", existingChapters = null } = {}) {
  const source = String(text ?? "");
  if (source.length > MAX_FILE_BYTES) {
    return {
      fileName,
      format: "too-large",
      strict: false,
      meta: {},
      chapters: [],
      issues: [{ level: "error", code: "E_TOO_LARGE", message: `El archivo supera ${MAX_FILE_BYTES / 1024 / 1024} MB.` }],
      stats: { chapters: 0, byKind: {}, words: 0, errors: 1, warnings: 0 },
      memory: null,
      existing: null,
    };
  }
  const kind = detectFormat(fileName, source);
  const parsed = kind === "json" ? parseJsonFile(source) : parseMarkdownFile(source);
  const checked = runChecks(parsed, { existingChapters });
  return {
    fileName,
    format: parsed.format,
    strict: parsed.strict,
    meta: parsed.meta,
    preamble: parsed.preamble,
    memory: parsed.memory,
    normalized: parsed.normalized,
    ...checked,
  };
}

export { parseMarkdownFile, parseJsonFile, runChecks };
export { classifyHeading, numberFromTitle } from "./headings.js";
export { countWords, looksTruncated } from "./checks.js";
