// lib/import/plan.js
// Qué capítulos se pueden importar a partir del análisis. Puro: se usa en el
// navegador (vista previa) y en el servidor (validación definitiva).



// Errores del archivo que impiden importar cualquier capítulo.
export const FILE_BLOCKING = new Set(["E_JSON_INVALID", "E_FORMAT_UNKNOWN", "E_VERSION", "E_SCHEMA", "E_SEASON_ORDER", "E_TOO_LARGE", "E_NO_CHAPTERS"]);
// Avisos sobre un capítulo seleccionado que lo hacen inimportable (no se sobrescribe nada).
export const CHAPTER_BLOCKING = new Set(["E_EMPTY_CHAPTER", "E_END_MARKER_MISMATCH", "E_SCHEMA", "W_EXISTS_NUMBER", "W_DUPLICATE_EXISTING"]);

/**
 * Decide qué se importa a partir del análisis. Puro (sin base de datos).
 * @returns {{ok:true, chapters, warnings:string[]}|{ok:false, blocking:Array<{code,message,chapterKey?}>}}
 */
export function planImport(analysis, { selectedKeys, acknowledgeWarnings = false }) {
  const blocking = [];
  for (const i of analysis.issues) {
    if (i.level === "error" && !i.chapterKey && FILE_BLOCKING.has(i.code)) blocking.push(i);
  }
  const keys = new Set(selectedKeys);
  const selected = analysis.chapters.filter((c) => keys.has(c.key));
  if (!selected.length) blocking.push({ code: "E_NOTHING_SELECTED", message: "No hay capítulos seleccionados." });
  if (keys.size !== selected.length && selected.length) {
    blocking.push({ code: "E_UNKNOWN_KEYS", message: "La selección no coincide con el archivo analizado. Vuelve a cargar el archivo." });
  }

  for (const c of selected) {
    for (const i of analysis.issues) {
      if (i.chapterKey === c.key && CHAPTER_BLOCKING.has(i.code)) blocking.push(i);
    }
  }
  // Números repetidos ENTRE los seleccionados (si eliges solo uno de dos «Capítulo 8», es válido).
  const seen = new Map();
  for (const c of selected) {
    if (c.kind !== "chapter" || c.number === null) continue;
    if (seen.has(c.number)) {
      blocking.push({ code: "E_DUPLICATE_NUMBER", chapterKey: c.key, message: `Has seleccionado dos capítulos con el número ${c.number}: «${seen.get(c.number).title}» y «${c.title}». Elige solo uno.` });
    } else seen.set(c.number, c);
  }
  // Mismo texto repetido entre los seleccionados
  const texts = new Map();
  for (const c of selected) {
    const t = c.content.trim();
    if (texts.has(t)) blocking.push({ code: "E_DUPLICATE_CONTENT", chapterKey: c.key, message: `«${c.title}» tiene el mismo texto que «${texts.get(t).title}».` });
    else texts.set(t, c);
  }
  if (blocking.length) return { ok: false, blocking };

  // Avisos que exigen confirmación explícita (no bloquean).
  const selectedKeysSet = new Set(selected.map((c) => c.key));
  const warnings = [
    ...new Set(
      analysis.issues
        .filter((i) => i.level !== "info" && (!i.chapterKey || selectedKeysSet.has(i.chapterKey)))
        .filter((i) => !(i.code === "E_DUPLICATE_NUMBER")) // ya resuelto arriba
        .map((i) => i.code)
    ),
  ];
  if (warnings.length && !acknowledgeWarnings) {
    return {
      ok: false,
      needsAcknowledgement: true,
      warnings,
      blocking: [{ code: "E_WARNINGS_NOT_ACKNOWLEDGED", message: "Hay avisos sin confirmar. Revísalos y marca «He revisado los avisos»." }],
    };
  }
  return { ok: true, chapters: selected, warnings };
}

