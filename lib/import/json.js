// lib/import/json.js
// Analizador del formato JSON "app-novelas.season" versión 1 (docs/diseno-temporadas.md §5).
// El texto de cada capítulo se toma EXACTAMENTE como viene en "content".

import { numberFromTitle } from "./headings.js";

export const JSON_FORMAT = "app-novelas.season";
export const JSON_VERSION = 1;
const KINDS = new Set(["chapter", "prologue", "epilogue", "interlude", "special", "extra"]);

/** Línea y columna (1-based) de una posición en el texto. */
export function positionToLineCol(text, pos) {
  const before = text.slice(0, pos);
  const line = (before.match(/\n/g) || []).length + 1;
  return { line, column: pos - before.lastIndexOf("\n") };
}

function jsonErrorLocation(text, err) {
  const msg = String(err?.message || "");
  const lc = /line (\d+) column (\d+)/i.exec(msg);
  if (lc) return { line: Number(lc[1]), column: Number(lc[2]) };
  const pos = /position (\d+)/i.exec(msg);
  if (pos) return positionToLineCol(text, Number(pos[1]));
  return null;
}

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isInt = (v) => Number.isInteger(v);

/** Cuenta elementos de memoria y los "canon" sin evidencia. */
function summarizeMemory(memory) {
  if (!isObj(memory)) return null;
  const groups = { canon: 0, pending: 0, planned: 0 };
  let canonWithoutEvidence = 0;
  const byCategory = {};
  for (const status of ["canon", "pending", "planned"]) {
    const block = memory[status];
    if (!isObj(block)) continue;
    for (const [category, value] of Object.entries(block)) {
      const items = Array.isArray(value) ? value : isObj(value) ? [value] : [];
      groups[status] += items.length;
      byCategory[`${status}.${category}`] = items.length;
      if (status === "canon" && category !== "chapterSummaries" && category !== "characterStates") {
        const hasEvidence = (it) => (Array.isArray(it?.evidence) && it.evidence.length > 0) || isInt(it?.chapter);
        canonWithoutEvidence += items.filter((it) => !hasEvidence(it)).length;
      }
    }
  }
  if (Array.isArray(memory.continuityRules)) {
    groups.canon += memory.continuityRules.length;
    byCategory["continuityRules"] = memory.continuityRules.length;
  }
  return { source: "json", asOfChapter: isInt(memory.asOfChapter) ? memory.asOfChapter : null, groups, byCategory, canonWithoutEvidence };
}

export function parseJsonFile(raw) {
  const text = String(raw ?? "").replace(/^﻿/, "");
  const issues = [];
  const fail = (code, message, extra = {}) => ({
    format: "json-invalid",
    strict: true,
    meta: { novelTitle: null, synopsis: null, season: null },
    chapters: [],
    preamble: null,
    strayText: [],
    memory: null,
    issues: [{ level: "error", code, message, ...extra }],
    normalized: {},
  });

  let data;
  try {
    data = JSON.parse(text);
  } catch (err) {
    const loc = jsonErrorLocation(text, err);
    return fail(
      "E_JSON_INVALID",
      `El archivo no es JSON válido${loc ? ` (línea ${loc.line}, columna ${loc.column})` : ""}. Suele deberse a comillas sin escapar dentro del texto o a una coma sobrante.`,
      loc ? { line: loc.line } : {}
    );
  }
  if (!isObj(data)) return fail("E_SCHEMA", "El JSON debe ser un objeto con format, version y chapters.");
  if (data.format !== JSON_FORMAT) {
    return fail("E_FORMAT_UNKNOWN", `"format" debe ser "${JSON_FORMAT}" (recibido: ${JSON.stringify(data.format ?? null)}).`);
  }
  if (data.version !== JSON_VERSION) {
    return fail("E_VERSION", `Versión de formato no compatible: ${JSON.stringify(data.version ?? null)}. Se admite la versión ${JSON_VERSION}.`);
  }
  if (!Array.isArray(data.chapters)) return fail("E_SCHEMA", '"chapters" debe ser una lista de capítulos.');

  const novel = isObj(data.novel) ? data.novel : {};
  const season = isObj(data.season) ? data.season : null;
  if (data.novel !== undefined && !isObj(data.novel)) issues.push({ level: "warning", code: "W_SCHEMA", message: '"novel" debería ser un objeto.' });
  if (data.season !== undefined && !isObj(data.season)) issues.push({ level: "warning", code: "W_SCHEMA", message: '"season" debería ser un objeto.' });

  const chapters = [];
  data.chapters.forEach((c, i) => {
    const key = `c${i + 1}`;
    const where = `Capítulo #${i + 1} del archivo`;
    if (!isObj(c)) {
      issues.push({ level: "error", code: "E_SCHEMA", chapterKey: key, message: `${where}: no es un objeto.` });
      return;
    }
    const kind = c.kind ?? "chapter";
    if (!KINDS.has(kind)) issues.push({ level: "error", code: "E_SCHEMA", chapterKey: key, message: `${where}: tipo "${kind}" no válido (chapter, prologue, epilogue, interlude, special, extra).` });
    let number = c.number ?? null;
    if (number !== null && !(isInt(number) && number >= 0)) {
      issues.push({ level: "error", code: "E_SCHEMA", chapterKey: key, message: `${where}: "number" debe ser un entero o null.` });
      number = null;
    }
    const title = typeof c.title === "string" ? c.title.trim() : "";
    if (!title) issues.push({ level: "error", code: "E_SCHEMA", chapterKey: key, message: `${where}: falta "title".` });
    if (typeof c.content !== "string") {
      issues.push({ level: "error", code: "E_SCHEMA", chapterKey: key, message: `${where}: "content" debe ser texto.` });
    }
    if (c.seasonOrder !== undefined && !(isInt(c.seasonOrder) && c.seasonOrder >= 1)) {
      issues.push({ level: "warning", code: "W_SCHEMA", chapterKey: key, message: `${where}: "seasonOrder" debería ser un entero ≥ 1.` });
    }
    const titleNumber = numberFromTitle(title);
    if (kind === "chapter" && number !== null && titleNumber !== null && titleNumber !== number) {
      issues.push({ level: "warning", code: "W_TITLE_NUMBER_MISMATCH", chapterKey: key, message: `"${title}": el título dice ${titleNumber} pero "number" es ${number}.` });
    }
    chapters.push({
      key,
      kind: KINDS.has(kind) ? kind : "chapter",
      number,
      numberSource: number !== null ? "field" : null,
      title: title || `(sin título #${i + 1})`,
      content: typeof c.content === "string" ? c.content : "",
      seasonOrder: isInt(c.seasonOrder) ? c.seasonOrder : null,
      hasEndMarker: typeof c.end === "string" && c.end.trim() !== "",
      declaredWordCount: isInt(c.wordCount) ? c.wordCount : null,
      declaredComplete: typeof c.complete === "boolean" ? c.complete : null,
      headingLine: null,
      notes: [],
    });
  });

  const orders = chapters.map((c) => c.seasonOrder).filter((o) => o !== null);
  if (new Set(orders).size !== orders.length) {
    issues.push({ level: "error", code: "E_SEASON_ORDER", message: '"seasonOrder" repetido: dos capítulos ocupan la misma posición en la temporada.' });
  }
  if (orders.length === chapters.length && chapters.length) {
    chapters.sort((a, b) => a.seasonOrder - b.seasonOrder);
  }

  return {
    format: "json-v1",
    strict: true,
    meta: {
      novelTitle: typeof novel.title === "string" ? novel.title : null,
      synopsis: typeof novel.synopsis === "string" ? novel.synopsis : null,
      season: season
        ? {
            number: isInt(season.number) ? season.number : null,
            title: typeof season.title === "string" ? season.title : null,
            description: typeof season.description === "string" ? season.description : null,
            status: season.status ?? null,
            declaredChapterCount: isInt(season.declaredChapterCount) ? season.declaredChapterCount : null,
            firstChapterNumber: isInt(season.firstChapterNumber) ? season.firstChapterNumber : null,
            lastChapterNumber: isInt(season.lastChapterNumber) ? season.lastChapterNumber : null,
          }
        : null,
      integrity: isObj(data.integrity) ? data.integrity : null,
    },
    chapters,
    preamble: null,
    strayText: [],
    memory: summarizeMemory(data.memory),
    issues,
    normalized: {},
  };
}
