// lib/novelQueries.js
// Consultas ligeras de solo lectura sobre la colección de novelas.
// Los capítulos viven dentro del documento Novel (array `chapters`) y se
// identifican por su posición (0, 1, 2...), igual que las URL existentes
// /novel/[id]/[capituloId]. Nada aquí escribe en la base de datos.
//
// Cada función recibe el modelo como parámetro para poder probarla sin
// conexión a MongoDB.

import mongoose from "mongoose";

const OBJECT_ID_RE = /^[a-f0-9]{24}$/i;
const INDEX_RE = /^\d{1,6}$/;

export function isValidNovelId(id) {
  return typeof id === "string" && OBJECT_ID_RE.test(id);
}

/** Convierte el segmento de URL en índice de capítulo; null si no es válido. */
export function parseChapterIndex(raw) {
  const s = typeof raw === "number" ? String(raw) : raw;
  if (typeof s !== "string" || !INDEX_RE.test(s)) return null;
  return Number(s);
}

export function chapterLabel(title, index) {
  const t = typeof title === "string" ? title.trim() : "";
  return t || `Capítulo ${index + 1}`;
}

const CHAPTERS = { $ifNull: ["$chapters", []] };
// Solo título y estado de cada capítulo (nunca el texto).
const CHAPTER_META = { $map: { input: CHAPTERS, as: "c", in: { title: "$$c.title", status: "$$c.status" } } };
const PUBLISHED = { $filter: { input: CHAPTERS, as: "c", cond: { $ne: ["$$c.status", "draft"] } } };

/** Un capítulo es público salvo que esté marcado como borrador (los antiguos no tienen estado). */
export const isPublished = (c) => c?.status !== "draft";

/**
 * Capítulos visibles con su posición REAL en el array (`index`, la de la URL,
 * que nunca cambia) y su número de orden entre los publicados (`position`).
 * Ocultar un borrador no desplaza el índice de ningún otro capítulo.
 */
export function visibleChapters(meta = []) {
  const out = [];
  meta.forEach((c, index) => {
    if (isPublished(c)) out.push({ index, position: out.length + 1, title: chapterLabel(c?.title, index) });
  });
  return out;
}

/** Proyección para la portada: sin el texto de los capítulos. */
export function summaryPipeline() {
  return [
    {
      $project: {
        title: 1,
        author: 1,
        description: 1,
        cover: 1,
        genres: 1,
        publishedYear: 1,
        createdAt: 1,
        updatedAt: 1,
        chapterCount: { $size: PUBLISHED },
      },
    },
  ];
}

/** Índice de capítulos: solo títulos y estado, en el orden almacenado. */
export function chapterIndexPipeline(oid) {
  return [{ $match: { _id: oid } }, { $project: { title: 1, chapters: CHAPTER_META } }];
}

/** Un capítulo concreto más el título y estado de todos (para anterior/siguiente). */
export function chapterPipeline(oid, index) {
  return [
    { $match: { _id: oid } },
    {
      $project: {
        title: 1,
        meta: CHAPTER_META,
        chapter: { $arrayElemAt: [CHAPTERS, index] },
      },
    },
  ];
}

const toId = (v) => (v == null ? null : String(v));
const ok = (body) => ({ status: 200, body });
const fail = (status, error) => ({ status, body: { error } });

export async function getNovelSummaries(Novel) {
  const docs = await Novel.aggregate(summaryPipeline());
  return ok(docs.map((d) => ({ ...d, _id: toId(d._id) })));
}

export async function getChapterIndex(Novel, id) {
  if (!isValidNovelId(id)) return fail(400, "ID de novela inválido");
  const [doc] = await Novel.aggregate(chapterIndexPipeline(new mongoose.Types.ObjectId(id)));
  if (!doc) return fail(404, "Novela no encontrada");
  const chapters = visibleChapters(doc.chapters || []);
  return ok({
    novel: { _id: toId(doc._id), title: doc.title || "" },
    total: chapters.length,
    chapters,
  });
}

export async function getChapterByIndex(Novel, id, rawIndex) {
  if (!isValidNovelId(id)) return fail(400, "ID de novela inválido");
  const index = parseChapterIndex(rawIndex);
  if (index === null) return fail(400, "Número de capítulo inválido");

  const [doc] = await Novel.aggregate(chapterPipeline(new mongoose.Types.ObjectId(id), index));
  if (!doc) return fail(404, "Novela no encontrada");
  // Un borrador no existe para el público: 404 igual que un índice fuera de rango.
  if (!doc.chapter || !isPublished(doc.chapter)) return fail(404, "Capítulo no encontrado");

  const visible = visibleChapters(doc.meta || []);
  const at = visible.findIndex((c) => c.index === index);
  const pick = (c) => (c ? { index: c.index, title: c.title } : null);
  return ok({
    novel: { _id: toId(doc._id), title: doc.title || "" },
    index,
    position: visible[at].position,
    total: visible.length,
    chapter: {
      _id: toId(doc.chapter._id),
      title: chapterLabel(doc.chapter.title, index),
      content: typeof doc.chapter.content === "string" ? doc.chapter.content : "",
    },
    prev: pick(visible[at - 1]),
    next: pick(visible[at + 1]),
  });
}

/**
 * Para respuestas públicas completas (/api/novels, /api/novels/[id]): quita los
 * borradores y añade a cada capítulo su `index` real, para que nadie tenga que
 * deducir la URL de la posición en la lista.
 */
export function withPublicChapters(novel) {
  if (!novel || !Array.isArray(novel.chapters)) return novel;
  return {
    ...novel,
    chapters: novel.chapters.map((c, index) => ({ ...c, index })).filter(isPublished),
  };
}
