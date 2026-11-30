// lib/import/checks.js
// Comprobaciones de integridad sobre los capítulos detectados. Nunca modifican
// el texto: solo generan avisos (warning), errores (error) o información (info).

import { numberFromTitle } from "./headings.js";

export const countWords = (text) => (String(text).match(/[\p{L}\p{N}]+(?:['’\-][\p{L}\p{N}]+)*/gu) || []).length;

// Frases de ChatGPT que no son narrativa (se señalan, no se borran).
export const FILLER_PATTERNS = [
  /^\s*¿\s*(?:quieres|te gustar[ií]a|deseas|prefieres)\s+que\s+(?:contin[uú]e|siga|escriba|desarrolle|haga)/i,
  /^\s*¿\s*(?:quieres|te gustar[ií]a|deseas|prefieres)\s+que\s+(?:te\s+|le\s+)?[a-záéíóúñ]+.*\b(?:cap[ií]tulos?|temporada|resumen|continuaci[oó]n|siguiente|versi[oó]n|parte|chat|historia)\b/i,
  /^\s*(?:¿\s*)?(?:te\s+gustar[ií]a|quieres)\s+que\s+(?:prepare|redacte|genere|escriba|haga|contin[uú]e)\b/i,
  /^\s*(?:aqu[ií]\s+(?:tienes|est[aá]|va)|a\s+continuaci[oó]n\s+(?:tienes|te\s+dejo))\s+(?:el|la|los|las|tu|un|una)\s+(?:siguiente\s+)?(?:cap[ií]tulo|continuaci[oó]n|texto|versi[oó]n|parte|escena)/i,
  /^\s*si\s+quieres,?\s+(?:puedo|te\s+escribo|contin[uú]o)/i,
  /\[\s*(?:contin[uú]a(?:r[aá])?|sigue|resto(?:\s+del\s+cap[ií]tulo)?|texto\s+omitido|…|\.\.\.)[^\]]*\]/i,
  /\(\s*(?:resto|contin[uú]a|igual\s+que\s+(?:antes|el\s+anterior)|sin\s+cambios|texto\s+(?:omitido|resumido))[^)]*\)/i,
  /\b(?:texto|contenido|cap[ií]tulo)\s+(?:omitido|resumido|abreviado|recortado)\b/i,
  /\by\s+as[ií]\s+sucesivamente\b/i,
  /^\s*(?:resumen\s+del\s+cap[ií]tulo|en\s+resumen\s*:)/i,
  /^\s*(?:nota\s+del\s+(?:asistente|autor\s+ia)|como\s+(?:modelo|ia)\b)/i,
];

const ENDS_OK_RE = /[.!?…»"”’)\]—–-]$/u;
const SCENE_BREAK_RE = /^(?:[*\-_=~•·#◇◆○●✦✧⁂※❖]\s*){3,}$|^[⁂※❖✦◇◆]$/u;

function lastMeaningfulLine(content) {
  const lines = content.split("\n").map((l) => l.trim()).filter(Boolean);
  return lines[lines.length - 1] ?? "";
}

export function looksTruncated(content) {
  const last = lastMeaningfulLine(content);
  if (!last || SCENE_BREAK_RE.test(last)) return false;
  const cleaned = last.replace(/[*_~`\s]+$/u, "");
  return !ENDS_OK_RE.test(cleaned);
}

const median = (arr) => {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

function rangeGaps(numbers) {
  const set = new Set(numbers);
  const gaps = [];
  for (let n = Math.min(...numbers); n <= Math.max(...numbers); n++) if (!set.has(n)) gaps.push(n);
  return gaps;
}

const list = (nums, max = 12) => (nums.length > max ? `${nums.slice(0, max).join(", ")}… (+${nums.length - max})` : nums.join(", "));

/** Avisos de numeración de los capítulos YA EXISTENTES (solo informativo). */
export function analyzeExistingNumbering(existing) {
  const issues = [];
  const numbered = existing.map((c) => ({ ...c, number: numberFromTitle(c.title) }));
  const nums = numbered.filter((c) => c.number !== null).map((c) => c.number);
  const counts = new Map();
  for (const n of nums) counts.set(n, (counts.get(n) || 0) + 1);
  const dups = [...counts].filter(([, k]) => k > 1).map(([n]) => n);
  if (dups.length) {
    issues.push({ level: "info", code: "I_EXISTING_DUPLICATE", message: `La novela ya tiene números repetidos en los títulos: ${list(dups)}. No se modificará nada; revísalo cuando quieras.` });
  }
  if (nums.length > 1) {
    const gaps = rangeGaps(nums);
    if (gaps.length) {
      issues.push({ level: "info", code: "I_EXISTING_GAP", message: `En los títulos existentes no aparecen los números ${list(gaps)}. Puede faltar contenido o tratarse solo de un error en el título.` });
    }
  }
  const noNumber = numbered.filter((c) => c.number === null).length;
  if (noNumber) issues.push({ level: "info", code: "I_EXISTING_NO_NUMBER", message: `${noNumber} capítulo(s) existentes no indican número en el título.` });
  return {
    issues,
    lastNumber: nums.length ? Math.max(...nums) : null,
    byNumber: new Map(numbered.filter((c) => c.number !== null).map((c) => [c.number, c])),
  };
}

/**
 * @param parsed resultado de parseMarkdownFile / parseJsonFile
 * @param {{existingChapters?: Array<{index:number,title:string,content?:string}>}} opts
 */
export function runChecks(parsed, { existingChapters = null } = {}) {
  const issues = [...parsed.issues];
  const chapters = parsed.chapters.map((c) => ({ ...c, wordCount: countWords(c.content), issueCodes: [] }));
  const add = (issue) => {
    issues.push(issue);
    if (issue.chapterKey) chapters.find((c) => c.key === issue.chapterKey)?.issueCodes.push(issue.code);
  };
  const label = (c) => `"${c.title}"`;

  if (!chapters.length && !parsed.issues.some((i) => i.level === "error")) {
    add({ level: "error", code: "E_NO_CHAPTERS", message: "No se detectó ningún capítulo. Revisa que cada capítulo empiece con un encabezado como «## Capítulo 1 — Título»." });
  }

  // Contenido vacío / incompleto
  for (const c of chapters) {
    if (!c.content.trim()) add({ level: "error", code: "E_EMPTY_CHAPTER", chapterKey: c.key, line: c.headingLine, message: `${label(c)} no tiene texto.` });
    if (c.declaredComplete === false) add({ level: "warning", code: "W_MARKED_INCOMPLETE", chapterKey: c.key, message: `${label(c)} viene marcado como incompleto ("complete": false).` });
    if (parsed.strict && parsed.format === "markdown-v1" && !c.hasEndMarker) {
      add({ level: "warning", code: "W_NO_END_MARKER", chapterKey: c.key, line: c.headingLine, message: `${label(c)} no tiene marcador de fin (<!-- fin: … -->): podría estar cortado.` });
    }
    if (c.content.trim() && looksTruncated(c.content)) {
      const tail = lastMeaningfulLine(c.content).slice(-40);
      add({ level: "warning", code: "W_TRUNCATED", chapterKey: c.key, line: c.endLine ?? c.headingLine, message: `${label(c)} termina sin cerrar la frase («…${tail}»): podría estar incompleto.` });
    }
    if (c.declaredWordCount && c.wordCount) {
      const diff = Math.abs(c.wordCount - c.declaredWordCount) / c.declaredWordCount;
      if (diff > 0.25) {
        add({ level: "warning", code: "W_WORDCOUNT_MISMATCH", chapterKey: c.key, message: `${label(c)}: declara ${c.declaredWordCount} palabras y tiene ${c.wordCount}.` });
      }
    }
    // Frases de relleno de ChatGPT
    const lines = c.content.split("\n");
    lines.forEach((l, idx) => {
      if (FILLER_PATTERNS.some((re) => re.test(l))) {
        const line = c.contentStartLine ? c.contentStartLine + idx : null;
        add({ level: "warning", code: "W_FILLER", chapterKey: c.key, line, message: `${label(c)} contiene una frase que parece de ChatGPT y no de la historia: «${l.trim().slice(0, 90)}».` });
      }
    });
    if (c.numberSource === "roman" || c.numberSource === "words") {
      add({ level: "info", code: "I_NUMBER_CONVERTED", chapterKey: c.key, message: `${label(c)}: número «${c.rawNumber}» interpretado como ${c.number}.` });
    }
    if (c.kind === "chapter" && c.number === null) {
      add({ level: "warning", code: "W_NO_NUMBER", chapterKey: c.key, line: c.headingLine, message: `${label(c)} es un capítulo sin número.` });
    }
    if (c.numberSource === "decimal") {
      add({ level: "info", code: "I_DECIMAL_SPECIAL", chapterKey: c.key, message: `${label(c)} se trata como capítulo especial (número ${c.rawNumber}).` });
    }
  }

  // Separadores (---) quitados entre capítulos: un solo aviso informativo
  const withSeparator = chapters.filter((c) => (c.notes || []).length);
  if (withSeparator.length) {
    add({ level: "info", code: "I_SEPARATORS", message: `Se ignoró la línea separadora (---) al final de ${withSeparator.length} capítulo(s): se interpreta como separación entre capítulos, no como parte del texto.` });
  }

  // Tamaño relativo (posible resumen o capítulos sin separar)
  const regular = chapters.filter((c) => c.kind === "chapter" && c.wordCount > 0);
  const med = median(regular.map((c) => c.wordCount));
  if (regular.length >= 3) {
    for (const c of regular) {
      if (c.wordCount < med * 0.3 || (c.wordCount < 150 && med >= 500)) {
        add({ level: "warning", code: "W_SHORT", chapterKey: c.key, message: `${label(c)} es muy corto (${c.wordCount} palabras; la mediana es ${Math.round(med)}). ¿Es un resumen?` });
      } else if (c.wordCount > med * 4) {
        add({ level: "warning", code: "W_LONG", chapterKey: c.key, message: `${label(c)} es muy largo (${c.wordCount} palabras). ¿Contiene más de un capítulo sin encabezado?` });
      }
    }
  }

  // Numeración dentro del archivo
  const numbered = chapters.filter((c) => c.kind === "chapter" && c.number !== null);
  const byNum = new Map();
  for (const c of numbered) byNum.set(c.number, [...(byNum.get(c.number) || []), c]);
  for (const [n, group] of byNum) {
    if (group.length > 1) {
      for (const c of group) add({ level: "error", code: "E_DUPLICATE_NUMBER", chapterKey: c.key, line: c.headingLine, message: `El número ${n} aparece ${group.length} veces en el archivo (${group.map((g) => g.title).join(" / ")}).` });
    }
  }
  if (numbered.length > 1) {
    const gaps = rangeGaps(numbered.map((c) => c.number));
    if (gaps.length) {
      add({ level: "warning", code: "W_GAP", message: `Faltan los números ${list(gaps)} entre el ${Math.min(...byNum.keys())} y el ${Math.max(...byNum.keys())}. Puede faltar un capítulo o ser un error en el título.` });
    }
    for (let i = 1; i < numbered.length; i++) {
      if (numbered[i].number < numbered[i - 1].number) {
        add({ level: "warning", code: "W_ORDER", chapterKey: numbered[i].key, message: `${label(numbered[i])} aparece después de ${label(numbered[i - 1])}: el orden del archivo no es ascendente.` });
      }
    }
  }

  // Duplicados de texto o título dentro del archivo
  const seenContent = new Map();
  const seenTitle = new Map();
  for (const c of chapters) {
    const k = c.content.trim();
    if (k && seenContent.has(k)) add({ level: "warning", code: "W_DUPLICATE_CONTENT", chapterKey: c.key, message: `${label(c)} tiene exactamente el mismo texto que ${label(seenContent.get(k))}.` });
    else if (k) seenContent.set(k, c);
    const t = c.title.trim().toLowerCase();
    if (seenTitle.has(t)) add({ level: "warning", code: "W_DUPLICATE_TITLE", chapterKey: c.key, message: `El título ${label(c)} está repetido en el archivo.` });
    else seenTitle.set(t, c);
  }

  // Recuentos declarados
  const season = parsed.meta?.season;
  if (season?.declaredChapterCount != null && season.declaredChapterCount !== chapters.length) {
    add({ level: "error", code: "E_DECLARED_COUNT_MISMATCH", message: `El archivo declara ${season.declaredChapterCount} capítulos, pero se detectaron ${chapters.length}. Puede faltar contenido.` });
  }
  if (numbered.length && season?.firstChapterNumber != null && season.firstChapterNumber !== Math.min(...byNum.keys())) {
    add({ level: "warning", code: "W_DECLARED_RANGE", message: `Declara que empieza en el capítulo ${season.firstChapterNumber}, pero el primero detectado es el ${Math.min(...byNum.keys())}.` });
  }
  if (numbered.length && season?.lastChapterNumber != null && season.lastChapterNumber !== Math.max(...byNum.keys())) {
    add({ level: "warning", code: "W_DECLARED_RANGE", message: `Declara que termina en el capítulo ${season.lastChapterNumber}, pero el último detectado es el ${Math.max(...byNum.keys())}.` });
  }

  // Texto fuera de capítulos
  if (parsed.preamble) {
    add({ level: "warning", code: "W_PREAMBLE", line: parsed.preamble.line, message: `Hay texto antes del primer capítulo. No se importará como capítulo: revisa si es una sinopsis o un capítulo sin encabezado.` });
  }
  for (const m of parsed.missing || []) {
    add({ level: "warning", code: "W_DECLARED_MISSING", line: m.line, message: `El archivo indica que falta «${m.label}»: ChatGPT no pudo recuperar ese texto. Tendrás que añadirlo aparte.` });
  }
  for (const s of parsed.strayText || []) {
    add({ level: "warning", code: "W_STRAY_TEXT", line: s.line, message: `Texto fuera de los capítulos (no se importará): «${s.text.trim().slice(0, 80)}».` });
  }
  if (parsed.memory?.canonWithoutEvidence) {
    add({ level: "warning", code: "W_CANON_NO_EVIDENCE", message: `${parsed.memory.canonWithoutEvidence} elemento(s) de memoria marcados como canon no indican en qué capítulo ocurrieron.` });
  }

  // Comparación con la novela existente (solo lectura)
  let existing = null;
  if (Array.isArray(existingChapters)) {
    const ex = analyzeExistingNumbering(existingChapters);
    ex.issues.forEach(add);
    for (const c of numbered) {
      const prev = ex.byNumber.get(c.number);
      if (prev) add({ level: "warning", code: "W_EXISTS_NUMBER", chapterKey: c.key, message: `Ya existe un capítulo con el número ${c.number}: «${prev.title}» (posición ${prev.index + 1}).` });
    }
    const existingContent = new Map(existingChapters.filter((e) => typeof e.content === "string").map((e) => [e.content.trim(), e]));
    const existingTitles = new Map(existingChapters.map((e) => [String(e.title || "").trim().toLowerCase(), e]));
    for (const c of chapters) {
      const same = existingContent.get(c.content.trim());
      if (same && c.content.trim()) add({ level: "warning", code: "W_DUPLICATE_EXISTING", chapterKey: c.key, message: `${label(c)} es idéntico al capítulo ya publicado «${same.title}».` });
      else if (existingTitles.has(c.title.trim().toLowerCase())) add({ level: "warning", code: "W_EXISTS_TITLE", chapterKey: c.key, message: `Ya existe un capítulo titulado ${label(c)}.` });
    }
    if (ex.lastNumber !== null && numbered.length) {
      const first = Math.min(...byNum.keys());
      if (first !== ex.lastNumber + 1 && !ex.byNumber.has(first)) {
        add({ level: "warning", code: "W_CONTINUITY", message: `El último capítulo existente es el ${ex.lastNumber}; el archivo empieza en el ${first} (se esperaba el ${ex.lastNumber + 1}).` });
      }
    }
    existing = { count: existingChapters.length, lastNumber: ex.lastNumber, nextExpected: ex.lastNumber !== null ? ex.lastNumber + 1 : null };
  }

  const byKind = {};
  for (const c of chapters) byKind[c.kind] = (byKind[c.kind] || 0) + 1;
  const nums = [...byNum.keys()];
  return {
    chapters: chapters.map((c) => ({
      ...c,
      status: issues.some((i) => i.chapterKey === c.key && i.level === "error")
        ? "error"
        : issues.some((i) => i.chapterKey === c.key && i.level === "warning")
          ? "warning"
          : "ok",
    })),
    issues,
    stats: {
      chapters: chapters.length,
      byKind,
      firstNumber: nums.length ? Math.min(...nums) : null,
      lastNumber: nums.length ? Math.max(...nums) : null,
      words: chapters.reduce((s, c) => s + c.wordCount, 0),
      medianWords: Math.round(med),
      errors: issues.filter((i) => i.level === "error").length,
      warnings: issues.filter((i) => i.level === "warning").length,
    },
    existing,
  };
}
