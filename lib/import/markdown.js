// lib/import/markdown.js
// Analizador de archivos Markdown / texto (formato documentado "app-novelas.temporada"
// v1 en modo estricto, y cualquier .md/.txt en modo flexible).
//
// Reglas de conservación del texto:
//  - Se normalizan los finales de línea (CRLF/CR → LF) y se quita el BOM.
//  - De cada capítulo se quitan solo las líneas EN BLANCO del principio y del final
//    (separan capítulos, no son narrativa). El resto se conserva carácter a carácter.
//  - En modo flexible, un separador (---, ***, ___) que sea la ÚLTIMA línea de un
//    capítulo se considera separador entre capítulos y se informa en notes.
//  - Los marcadores <!-- fin: … --> no forman parte del texto.

import { classifyHeading, cleanHeadingText, headingLevel } from "./headings.js";
import { FILLER_PATTERNS } from "./checks.js";

const isFiller = (line) => FILLER_PATTERNS.some((re) => re.test(line));

export const MARKDOWN_FORMAT = "app-novelas.temporada";

const END_MARKER_RE = /^<!--\s*fin\s*:?\s*(.*?)\s*-->$/i;
const MISSING_MARKER_RE = /^<!--\s*falta\s*:?\s*(.*?)\s*-->$/i;
const RULE_RE = /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/;
const BLANK_RE = /^[\s​﻿]*$/;
const DIALOGUE_START_RE = /^[\s]*[—―–«“"'‘-]/;

export function normalizeSource(raw) {
  const text = String(raw ?? "");
  const hadBom = text.charCodeAt(0) === 0xfeff;
  const hadCr = /\r/.test(text);
  return { text: text.replace(/^﻿/, "").replace(/\r\n?/g, "\n"), hadBom, hadCr };
}

function parseFrontMatter(lines) {
  if (lines[0]?.trim() !== "---") return { data: null, end: -1 };
  for (let i = 1; i < Math.min(lines.length, 60); i++) {
    if (lines[i].trim() === "---") {
      const data = {};
      for (const l of lines.slice(1, i)) {
        const m = /^\s*([A-Za-zÁÉÍÓÚáéíóúñÑ_][\wÁÉÍÓÚáéíóúñÑ]*)\s*:\s*(.*?)\s*$/.exec(l);
        if (m) data[m[1].toLowerCase()] = m[2].replace(/^["']|["']$/g, "");
      }
      return { data, end: i };
    }
  }
  return { data: null, end: -1 };
}

function trimBlankEdges(lines) {
  let a = 0;
  let b = lines.length;
  while (a < b && BLANK_RE.test(lines[a])) a++;
  while (b > a && BLANK_RE.test(lines[b - 1])) b--;
  return { lines: lines.slice(a, b), offset: a };
}

const SECTION = (title) => {
  const t = title.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
  if (/^sinopsis\b/.test(t)) return "synopsis";
  if (/^capitulos\b/.test(t)) return "chapters";
  if (/^memoria\b/.test(t)) return "memory";
  return null;
};

const MEMORY_STATUS = (title) => {
  const t = title.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
  if (/canon/.test(t)) return "canon";
  if (/pendiente|misterio/.test(t)) return "pending";
  if (/plan|futur|revelacion/.test(t)) return "planned";
  return null;
};

/**
 * @returns {{format, strict, meta, chapters, preamble, strayText, memory, issues, normalized}}
 */
export function parseMarkdownFile(raw) {
  const { text, hadBom, hadCr } = normalizeSource(raw);
  const lines = text.split("\n");
  const issues = [];
  const fm = parseFrontMatter(lines);
  const strict = fm.data?.formato === MARKDOWN_FORMAT;

  if (fm.data && !strict) {
    issues.push({ level: "warning", code: "W_FRONT_MATTER", line: 1, message: `Cabecera con "formato: ${fm.data.formato ?? "?"}" no reconocida; se analiza en modo flexible.` });
  }
  if (strict && String(fm.data.version ?? "") !== "1") {
    issues.push({ level: "error", code: "E_VERSION", line: 1, message: `Versión de formato no compatible: "${fm.data.version ?? "(falta)"}". Se admite la versión 1.` });
  }

  const chapters = [];
  const preambleLines = [];
  const synopsisLines = [];
  const strayText = [];
  const memoryItems = [];
  const missing = [];
  let section = "pre";
  let current = null;
  let memStatus = null;
  let memCategory = null;

  const closeChapter = (endIndex) => {
    if (!current) return;
    const body = lines.slice(current.bodyStart, endIndex);
    const { lines: kept, offset } = trimBlankEdges(body);
    const notes = [];
    // Modo flexible: si tras el ÚLTIMO separador (---) solo hay frases de ChatGPT
    // («¿Quieres que prepare…?»), no son parte del capítulo: se apartan con aviso.
    if (!strict) {
      let rule = -1;
      for (let k = kept.length - 1; k >= 0; k--) if (RULE_RE.test(kept[k])) {
        rule = k;
        break;
      }
      const tail = rule >= 0 ? kept.slice(rule + 1) : [];
      const tailText = tail.filter((l) => !BLANK_RE.test(l));
      if (tailText.length && tailText.length <= 3 && tailText.every(isFiller)) {
        tail.forEach((l, k) => {
          if (!BLANK_RE.test(l)) strayText.push({ text: l, line: current.bodyStart + offset + rule + 2 + k });
        });
        kept.splice(rule);
        while (kept.length && BLANK_RE.test(kept[kept.length - 1])) kept.pop();
        notes.push("Se ignoró la línea separadora (---) final y el comentario de ChatGPT que la seguía.");
      }
    }
    if (!strict && kept.length && RULE_RE.test(kept[kept.length - 1])) {
      kept.pop();
      while (kept.length && BLANK_RE.test(kept[kept.length - 1])) kept.pop();
      notes.push("Se quitó un separador (---) al final: se interpreta como separación entre capítulos.");
    }
    current.content = kept.join("\n");
    current.contentStartLine = kept.length ? current.bodyStart + offset + 1 : null;
    current.endLine = endIndex; // última línea (1-based) del bloque
    current.notes = notes;
    delete current.bodyStart;
    chapters.push(current);
    current = null;
  };

  const start = fm.end >= 0 ? fm.end + 1 : 0;
  for (let i = start; i < lines.length; i++) {
    const line = lines[i];
    const lineNo = i + 1;
    const level = headingLevel(line);

    // ChatGPT avisa de que no pudo recuperar un capítulo: <!-- falta: capitulo N -->
    const miss = MISSING_MARKER_RE.exec(line.trim());
    if (miss) {
      closeChapter(i);
      missing.push({ label: miss[1], line: lineNo });
      continue;
    }

    // Marcador de fin de capítulo
    const end = END_MARKER_RE.exec(line.trim());
    if (end && current) {
      const label = end[1];
      current.hasEndMarker = true;
      current.endMarkerLine = lineNo;
      const h = classifyHeading(label.replace(/^capitulo/i, "Capítulo"));
      const mismatch =
        h && ((h.kind === "chapter" && current.kind === "chapter" && h.number !== current.number) || (h.kind !== current.kind && !(h.kind === "chapter" && current.kind === "chapter")));
      if (mismatch) {
        issues.push({ level: "error", code: "E_END_MARKER_MISMATCH", line: lineNo, chapterKey: current.key, message: `El marcador "${line.trim()}" no corresponde a "${current.title}".` });
      }
      closeChapter(i);
      section = section === "pre" ? "chapters" : section;
      continue;
    }

    // Secciones de primer nivel (# Sinopsis, # Capítulos, # Memoria narrativa)
    if (level === 1) {
      const name = cleanHeadingText(line);
      const sec = SECTION(name);
      if (sec) {
        closeChapter(i);
        section = sec;
        continue;
      }
    }

    if (section === "memory") {
      if (level >= 2) {
        const name = cleanHeadingText(line);
        const st = MEMORY_STATUS(name);
        if (level === 2 && st) {
          memStatus = st;
          memCategory = null;
        } else memCategory = name;
        continue;
      }
      const bullet = /^\s*[-*+]\s+(.*\S)\s*$/.exec(line);
      if (bullet) {
        memoryItems.push({ status: memStatus ?? "pending", category: memCategory ?? "nota", text: bullet[1], line: lineNo });
      }
      continue;
    }

    // ¿Empieza un capítulo?
    const h = classifyHeading(line);
    const prevBlank = i === start || BLANK_RE.test(lines[i - 1] ?? "") || !current;
    let isChapterHeading = false;
    if (h) {
      if (strict) isChapterHeading = level === 2;
      else if (level >= 1 && level <= 3) isChapterHeading = true;
      else if (!DIALOGUE_START_RE.test(line) && prevBlank) isChapterHeading = true; // línea suelta "Capítulo 3: …" o **Capítulo 3**
    }
    if (isChapterHeading && section !== "synopsis") {
      closeChapter(i);
      section = section === "pre" ? "chapters" : section;
      current = {
        key: `c${chapters.length + 1}`,
        kind: h.kind,
        number: h.number,
        numberSource: h.numberSource,
        rawNumber: h.rawNumber ?? null,
        title: h.title,
        headingLine: lineNo,
        bodyStart: i + 1,
        hasEndMarker: false,
        declaredWordCount: null,
        declaredComplete: null,
      };
      continue;
    }
    if (isChapterHeading && section === "synopsis") {
      closeChapter(i);
      section = "chapters";
      i--; // reprocesar como capítulo
      continue;
    }

    if (current) continue; // contenido del capítulo (se recorta en closeChapter)

    if (section === "synopsis") synopsisLines.push(line);
    else if (section === "pre") preambleLines.push({ line, lineNo });
    else if (!BLANK_RE.test(line) && !RULE_RE.test(line) && !/^<!--.*-->$/.test(line.trim())) {
      strayText.push({ text: line, line: lineNo });
    }
  }
  closeChapter(lines.length);

  const preambleText = trimBlankEdges(preambleLines.map((p) => p.line)).lines.join("\n");
  const preamble = preambleText.trim()
    ? { text: preambleText, line: preambleLines.find((p) => !BLANK_RE.test(p.line))?.lineNo ?? 1 }
    : null;

  const num = (v) => (v !== undefined && v !== "" && /^\d+$/.test(String(v)) ? Number(v) : null);
  const meta = {
    novelTitle: fm.data?.novela ?? null,
    synopsis: trimBlankEdges(synopsisLines).lines.join("\n") || null,
    season: fm.data
      ? {
          number: num(fm.data.temporada),
          title: fm.data.titulo_temporada ?? null,
          status: fm.data.estado ?? null,
          declaredChapterCount: num(fm.data.capitulos_declarados),
        }
      : null,
  };

  return {
    format: strict ? "markdown-v1" : "markdown-flexible",
    strict,
    meta,
    chapters,
    preamble,
    strayText,
    missing,
    memory: memoryItems.length ? { source: "markdown", items: memoryItems } : null,
    issues,
    normalized: { hadBom, hadCr },
  };
}
