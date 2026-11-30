// lib/import/headings.js
// Reconocimiento de encabezados de capítulo. Puro JS (navegador y servidor).
//
// classifyHeading("## Capítulo 12 — El regreso")
//   → { kind: "chapter", number: 12, title: "Capítulo 12 — El regreso", numberSource: "digits" }

const UNITS = {
  cero: 0, uno: 1, una: 1, un: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8,
  nueve: 9, diez: 10, once: 11, doce: 12, trece: 13, catorce: 14, quince: 15, dieciseis: 16,
  diecisiete: 17, dieciocho: 18, diecinueve: 19, veinte: 20, veintiuno: 21, veintiuna: 21,
  veintidos: 22, veintitres: 23, veinticuatro: 24, veinticinco: 25, veintiseis: 26,
  veintisiete: 27, veintiocho: 28, veintinueve: 29,
};
const TENS = { treinta: 30, cuarenta: 40, cincuenta: 50, sesenta: 60, setenta: 70, ochenta: 80, noventa: 90 };

const stripAccents = (s) => s.normalize("NFD").replace(/[̀-ͯ]/g, "");

/** "treinta y dos" → 32, "ciento cinco" → 105. Hasta 199; null si no se reconoce. */
export function spanishWordsToNumber(text) {
  const words = stripAccents(String(text).toLowerCase()).split(/\s+/).filter((w) => w && w !== "y");
  if (!words.length || words.length > 4) return null;
  let total = 0;
  let i = 0;
  if (words[0] === "cien" && words.length === 1) return 100;
  if (words[0] === "ciento") {
    total = 100;
    i = 1;
  }
  const rest = words.slice(i);
  if (!rest.length) return total || null;
  if (rest.length === 1) {
    if (rest[0] in UNITS) return total + UNITS[rest[0]];
    if (rest[0] in TENS) return total + TENS[rest[0]];
    return null;
  }
  if (rest.length === 2 && rest[0] in TENS && rest[1] in UNITS && UNITS[rest[1]] < 10 && UNITS[rest[1]] > 0) {
    return total + TENS[rest[0]] + UNITS[rest[1]];
  }
  return null;
}

/** Números romanos válidos hasta 399; null si no lo es. */
export function romanToNumber(text) {
  const s = String(text).toUpperCase();
  if (!/^C{0,3}(XC|XL|L?X{0,3})(IX|IV|V?I{0,3})$/.test(s) || !s) return null;
  const v = { I: 1, V: 5, X: 10, L: 50, C: 100 };
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const cur = v[s[i]];
    const next = v[s[i + 1]] || 0;
    n += cur < next ? -cur : cur;
  }
  return n || null;
}

const NUMBER_WORD = "(?:cien|ciento(?:\\s+\\S+){0,3}|(?:veinti|dieci)?[a-záéíóúñ]+(?:\\s+y\\s+[a-záéíóúñ]+)?)";
const SEP = "\\s*(?:[.:—–\\-|]\\s*)";

// Prefijo + número + (separador + título)?
const CHAPTER_RE = new RegExp(
  `^(?:cap[ií]tulo|cap\\.|chapter)\\s+(\\d{1,4}(?:[.,]\\d{1,2})?|[ivxlc]{1,9}\\b|${NUMBER_WORD})(?:${SEP}(.+))?$`,
  "iu"
);
const SPECIAL_CHAPTER_RE = /^cap[ií]tulo\s+(?:especial|extra|bonus|adicional)\b(?:\s*[.:—–\-|]\s*(.+))?$/iu;
const KIND_RES = [
  ["prologue", /^(?:pr[oó]logo|prefacio|prologue)\b(?:\s*[.:—–\-|]\s*(.+))?$/iu],
  ["epilogue", /^(?:ep[ií]logo|epilogue)\b(?:\s*[.:—–\-|]\s*(.+))?$/iu],
  ["interlude", /^(?:interludio|intermedio|interlude)\b(?:\s*[.:—–\-|]\s*(.+))?$/iu],
  ["special", /^(?:especial|extra|bonus|historia\s+extra)\b(?:\s*[.:—–\-|]\s*(.+))?$/iu],
];

/** Quita #, negritas/cursivas envolventes y espacios. Devuelve el texto del encabezado. */
export function cleanHeadingText(line) {
  let s = String(line).trim();
  const md = /^(#{1,6})\s+(.*)$/.exec(s);
  if (md) s = md[2];
  s = s.replace(/\s+#+\s*$/, ""); // cierre opcional ## Título ##
  for (let k = 0; k < 2; k++) {
    const wrap = /^(\*\*|__|\*|_)(.+)\1$/.exec(s.trim());
    if (wrap) s = wrap[2];
  }
  return s.trim();
}

export function headingLevel(line) {
  const m = /^(#{1,6})\s+/.exec(String(line).trim());
  return m ? m[1].length : 0;
}

/**
 * Clasifica una línea como encabezado de capítulo o devuelve null.
 * @returns {null|{kind, number, title, numberSource, rawNumber}}
 */
export function classifyHeading(line) {
  const text = cleanHeadingText(line);
  if (!text || text.length > 160) return null;

  const special = SPECIAL_CHAPTER_RE.exec(text);
  if (special) return { kind: "special", number: null, title: text, numberSource: null };
  // "Capítulo final" es un capítulo normal sin número en el título.
  if (/^cap[ií]tulo\s+final\b(?:\s*[.:—–\-|]\s*(.+))?$/iu.test(text)) {
    return { kind: "chapter", number: null, title: text, numberSource: "missing" };
  }

  const m = CHAPTER_RE.exec(text);
  if (m) {
    const raw = m[1].trim();
    if (/^\d+[.,]\d+$/.test(raw)) {
      return { kind: "special", number: null, title: text, numberSource: "decimal", rawNumber: raw };
    }
    if (/^\d+$/.test(raw)) return { kind: "chapter", number: Number(raw), title: text, numberSource: "digits" };
    const roman = romanToNumber(raw);
    if (roman) return { kind: "chapter", number: roman, title: text, numberSource: "roman", rawNumber: raw };
    // Número en letras: el separador puede haber quedado dentro del grupo; se prueba
    // con 1–4 palabras iniciales.
    const words = raw.split(/\s+/);
    for (let n = Math.min(4, words.length); n >= 1; n--) {
      const val = spanishWordsToNumber(words.slice(0, n).join(" "));
      if (val !== null && n === words.length) {
        return { kind: "chapter", number: val, title: text, numberSource: "words", rawNumber: raw };
      }
    }
    return null;
  }

  for (const [kind, re] of KIND_RES) {
    if (re.test(text)) return { kind, number: null, title: text, numberSource: null };
  }
  return null;
}

/** Extrae el número de "Capítulo N" de un título ya guardado (para comparar con lo existente). */
export function numberFromTitle(title) {
  const h = classifyHeading(title || "");
  return h?.kind === "chapter" ? h.number : null;
}
