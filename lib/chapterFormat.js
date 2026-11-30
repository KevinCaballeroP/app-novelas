// lib/chapterFormat.js
// Convierte el texto plano/Markdown de un capítulo en una lista de bloques
// para mostrarlo en el lector. NO modifica el contenido almacenado: solo
// interpreta cómo presentarlo.
//
// Reglas:
// - Cada línea con texto es un bloque independiente (nunca se unen párrafos).
// - Las líneas vacías (una o muchas) solo separan bloques: se colapsan.
// - Los separadores de escena (***, ---, * * *, ⁂, ...) se conservan.
// - Encabezados Markdown (#) y "Capítulo N ..." se muestran como títulos.
// - Las líneas de diálogo (—, «, “, ", -Mayúscula) se marcan como diálogo.
// - Markdown en línea seguro: **negrita**, *cursiva*, ***ambas***, __negrita__,
//   _cursiva_. Se devuelve como árbol de datos (no HTML), así que React lo
//   escapa y no hay riesgo de inyección.

const SCENE_BREAK_RE =
  /^(?:[*\-_=~•·#◇◆○●✦✧⁂※❖]\s*){3,}$|^[⁂※❖✦◇◆]$/u;
const MD_HEADING_RE = /^(#{1,6})\s+(.+?)\s*#*\s*$/;
const CHAPTER_HEADING_RE =
  /^(?:[*_]{1,3})?\s*(?:cap[ií]tulo|chapter)\s+(?:\d+|[IVXLCDM]+)\b/iu;
const QUOTE_RE = /^>\s?(.*)$/;
const DIALOGUE_RE = /^(?:[—―–«“"‘]|-\s?[¿¡\p{Lu}])/u;
const INVISIBLE_RE = /[​‌‍﻿]/g;

/** Normaliza saltos de línea de Windows/Mac antiguos a "\n". */
export function normalizeNewlines(text) {
  return String(text).replace(/\r\n?/g, "\n");
}

/**
 * Divide el contenido del capítulo en bloques.
 * @param {unknown} content
 * @returns {Array<{type: string, text?: string, level?: number, inline?: Array}>}
 */
export function parseChapterContent(content) {
  if (typeof content !== "string" || content.length === 0) return [];

  const lines = normalizeNewlines(content).split("\n");
  const blocks = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (line.replace(INVISIBLE_RE, "") === "") continue; // línea en blanco

    if (SCENE_BREAK_RE.test(line)) {
      blocks.push({ type: "scene-break", text: line });
      continue;
    }

    const md = line.match(MD_HEADING_RE);
    if (md) {
      const text = md[2];
      blocks.push({
        type: "heading",
        level: md[1].length,
        text,
        inline: parseInline(text),
      });
      continue;
    }

    if (line.length <= 120 && CHAPTER_HEADING_RE.test(line)) {
      blocks.push({ type: "heading", level: 2, text: line, inline: parseInline(line) });
      continue;
    }

    const quote = line.match(QUOTE_RE);
    if (quote) {
      const text = quote[1].trim();
      if (text) blocks.push({ type: "quote", text, inline: parseInline(text) });
      continue;
    }

    const unwrapped = line.replace(/^[*_]+/, "");
    const type = DIALOGUE_RE.test(unwrapped) ? "dialogue" : "paragraph";
    blocks.push({ type, text: line, inline: parseInline(line) });
  }

  return blocks;
}

// Orden importa: primero los delimitadores más largos.
// Sin lookbehind para compatibilidad con Safari antiguo.
const INLINE_RE = new RegExp(
  [
    String.raw`\*\*\*([^\s*](?:[\s\S]*?[^\s*])?)\*\*\*`, // 1: ***negrita cursiva***
    String.raw`\*\*([^\s*](?:[\s\S]*?[^\s])?)\*\*`, // 2: **negrita**
    String.raw`(^|[^\p{L}\p{N}_])__([^\s_](?:[\s\S]*?[^\s_])?)__(?![\p{L}\p{N}_])`, // 3,4: __negrita__
    String.raw`\*([^\s*](?:[^*]*?[^\s*])?)\*`, // 5: *cursiva*
    String.raw`(^|[^\p{L}\p{N}_])_([^\s_](?:[^_]*?[^\s_])?)_(?![\p{L}\p{N}_])`, // 6,7: _cursiva_
  ].join("|"),
  "gu"
);

/**
 * Interpreta Markdown en línea seguro.
 * @param {string} text
 * @returns {Array<string | {type: "strong" | "em", children: Array}>}
 */
export function parseInline(text) {
  const out = [];
  if (!text) return out;

  const push = (node) => {
    if (typeof node === "string") {
      if (!node) return;
      if (typeof out[out.length - 1] === "string") {
        out[out.length - 1] += node;
        return;
      }
    }
    out.push(node);
  };

  const re = new RegExp(INLINE_RE.source, INLINE_RE.flags);
  let last = 0;
  let m;
  while ((m = re.exec(text)) !== null) {
    let start = m.index;
    let node;
    if (m[1] !== undefined) {
      node = { type: "strong", children: [{ type: "em", children: parseInline(m[1]) }] };
    } else if (m[2] !== undefined) {
      node = { type: "strong", children: parseInline(m[2]) };
    } else if (m[4] !== undefined) {
      start += m[3].length; // el prefijo capturado no forma parte del énfasis
      node = { type: "strong", children: parseInline(m[4]) };
    } else if (m[5] !== undefined) {
      node = { type: "em", children: parseInline(m[5]) };
    } else if (m[7] !== undefined) {
      start += m[6].length;
      node = { type: "em", children: parseInline(m[7]) };
    }
    push(text.slice(last, start));
    push(node);
    last = re.lastIndex;
  }
  push(text.slice(last));
  return out;
}

/** Texto plano de un árbol en línea (útil para pruebas y accesibilidad). */
export function inlineToText(nodes) {
  return nodes
    .map((n) => (typeof n === "string" ? n : inlineToText(n.children)))
    .join("");
}
