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
const titleAt = (i) => ({
  $let: { vars: { c: { $arrayElemAt: [CHAPTERS, i] } }, in: "$$c.title" },
});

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
        chapterCount: { $size: CHAPTERS },
      },
    },
  ];
}

/** Índice de capítulos: solo títulos, en el orden almacenado. */
export function chapterIndexPipeline(oid) {
  return [
    { $match: { _id: oid } },
    {
      $project: {
        title: 1,
        chapters: { $map: { input: CHAPTERS, as: "c", in: { title: "$$c.title" } } },
      },
    },
  ];
}

/** Un capítulo concreto más los títulos del anterior y el siguiente. */
export function chapterPipeline(oid, index) {
  return [
    { $match: { _id: oid } },
    {
      $project: {
        title: 1,
        total: { $size: CHAPTERS },
        chapter: { $arrayElemAt: [CHAPTERS, index] },
        prevTitle: index > 0 ? titleAt(index - 1) : { $literal: null },
        nextTitle: titleAt(index + 1),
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
  const chapters = (doc.chapters || []).map((c, index) => ({
    index,
    title: chapterLabel(c?.title, index),
  }));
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
  if (!doc.chapter || index >= doc.total) return fail(404, "Capítulo no encontrado");

  return ok({
    novel: { _id: toId(doc._id), title: doc.title || "" },
    index,
    total: doc.total,
    chapter: {
      _id: toId(doc.chapter._id),
      title: chapterLabel(doc.chapter.title, index),
      content: typeof doc.chapter.content === "string" ? doc.chapter.content : "",
    },
    prev: index > 0 ? { index: index - 1, title: chapterLabel(doc.prevTitle, index - 1) } : null,
    next:
      index + 1 < doc.total
        ? { index: index + 1, title: chapterLabel(doc.nextTitle, index + 1) }
        : null,
  });
}
