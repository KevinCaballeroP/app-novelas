// lib/readerNav.js
// Utilidades puras de navegación del lector (sin acceso al DOM).

/** URL de un capítulo; mantiene el formato existente /novel/[id]/[índice]. */
export function chapterHref(novelId, index) {
  return `/novel/${encodeURIComponent(novelId)}/${index}`;
}

export function getAdjacent(index, total) {
  return {
    prev: index > 0 && total > 0 ? Math.min(index - 1, total - 1) : null,
    next: index + 1 < total ? index + 1 : null,
  };
}

/** Fracción leída (0–1) a partir de la posición de scroll. */
export function computeReadProgress({ scrollY, viewportHeight, docHeight }) {
  const max = docHeight - viewportHeight;
  if (!(max > 0)) return 1;
  return Math.min(1, Math.max(0, scrollY / max));
}

/** Posición en píxeles a partir de una fracción guardada. */
export function ratioToScrollY(ratio, { viewportHeight, docHeight }) {
  const max = Math.max(0, docHeight - viewportHeight);
  return Math.round(Math.min(1, Math.max(0, ratio)) * max);
}

/** Restaurar solo si el progreso guardado es de este capítulo y no está ni al principio ni al final. */
export function shouldRestorePosition(saved, index) {
  return Boolean(
    saved && saved.index === index && saved.ratio > 0.02 && saved.ratio < 0.98
  );
}

const fold = (s) =>
  String(s)
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .trim();

/** Filtra el índice por título (sin acentos) o por número de capítulo. */
export function filterChapterIndex(items, query) {
  const q = fold(query || "");
  if (!q) return items;
  const asNumber = /^\d+$/.test(q) ? Number(q) : null;
  return items.filter(
    (it) => (asNumber !== null && (it.position ?? it.index + 1) === asNumber) || fold(it.title).includes(q)
  );
}
