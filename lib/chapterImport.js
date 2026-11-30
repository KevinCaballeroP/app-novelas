// lib/chapterImport.js
// Importación de capítulos al final de una novela existente (M1).
//
// Garantías:
//  - El servidor vuelve a analizar el TEXTO del archivo con el mismo analizador
//    que el navegador; los capítulos se toman de ese análisis, no del cliente.
//  - Los capítulos se añaden con UNA sola actualización atómica del documento
//    ($push $each): o se añaden todos o ninguno. Nunca queda a medias.
//  - La actualización exige la versión (updatedAt) que vio el usuario y que el
//    identificador de importación no exista ya: repetir la petición no duplica.
//  - Nunca se modifica ni se reordena un capítulo existente.
//  - Duplicados (mismo texto) y conflictos (mismo número) se rechazan.
//  - Se comprueba el tamaño BSON real del documento antes de guardar.

import { createHash } from "node:crypto";
import mongoose from "mongoose";
import { analyzeImportFile } from "./import/index.js";
import { isValidNovelId } from "./novelQueries.js";
import { planImport } from "./import/plan.js";

export { planImport };

export const BSON_LIMIT = 16 * 1024 * 1024;
export const BSON_MARGIN = 512 * 1024; // margen para metadatos y ediciones futuras
export const MAX_IMPORT_TEXT_BYTES = 4 * 1024 * 1024; // límite práctico de una petición en Vercel
export const MAX_SELECTED = 1000;

const out = (status, body) => ({ status, body });
const ms = (d) => (d ? new Date(d).getTime() : null);
export const sha256 = (text) => createHash("sha256").update(String(text), "utf8").digest("hex");
const defaultSize = (doc) => mongoose.mongo.BSON.calculateObjectSize(doc);

function validateRequest(body) {
  const b = body && typeof body === "object" ? body : {};
  const errors = [];
  if (typeof b.importId !== "string" || !/^[a-f0-9]{24}$/i.test(b.importId)) errors.push("importId inválido");
  if (typeof b.text !== "string" || !b.text.length) errors.push("Falta el contenido del archivo");
  else if (Buffer.byteLength(b.text, "utf8") > MAX_IMPORT_TEXT_BYTES) {
    errors.push(`El archivo supera ${MAX_IMPORT_TEXT_BYTES / 1024 / 1024} MB; divídelo en varias partes.`);
  }
  if (!Array.isArray(b.selectedKeys) || b.selectedKeys.length > MAX_SELECTED || !b.selectedKeys.every((k) => typeof k === "string" && /^c\d{1,5}$/.test(k))) {
    errors.push("Selección de capítulos inválida");
  }
  if (b.expectedUpdatedAt !== null && Number.isNaN(ms(b.expectedUpdatedAt))) errors.push("Falta la versión de la novela");
  if (b.publish !== undefined && typeof b.publish !== "boolean") errors.push("publish debe ser verdadero o falso");
  if (b.fileName !== undefined && (typeof b.fileName !== "string" || b.fileName.length > 255)) errors.push("Nombre de archivo inválido");
  return errors;
}

const recordView = (r) => ({
  importId: String(r._id),
  chapterIds: (r.chapterIds || []).map(String),
  status: r.status,
  fileName: r.fileName,
  publishOnImport: r.publishOnImport,
  chapters: r.chapters,
  createdAt: r.createdAt,
  appliedAt: r.appliedAt,
  undoneAt: r.undoneAt,
});

/**
 * Aplica una importación.
 * deps: { Novel, ImportRecord, now?, calculateSize? }
 */
export async function applyImport(deps, { novelId, username, body }) {
  const { Novel, ImportRecord, now = () => Date.now(), calculateSize = defaultSize } = deps;
  if (!isValidNovelId(novelId)) return out(400, { error: "ID no válido" });
  const errors = validateRequest(body);
  if (errors.length) return out(400, { error: "Petición no válida", details: errors });

  const importOid = new mongoose.Types.ObjectId(body.importId);
  const novelOid = new mongoose.Types.ObjectId(novelId);

  // 1. ¿Ya se aplicó esta misma importación? (reintento o doble clic)
  const previous = await ImportRecord.findById(importOid).lean();
  if (previous) {
    if (String(previous.novelId) !== novelId || previous.author !== username) {
      return out(409, { error: "Ese identificador de importación ya se usó en otra novela.", code: "IMPORT_ID_IN_USE" });
    }
    if (previous.status === "applied") return out(200, { alreadyApplied: true, import: recordView(previous) });
    if (previous.status === "undone") return out(409, { error: "Esta importación se deshizo. Vuelve a cargar el archivo para importarlo de nuevo.", code: "IMPORT_UNDONE" });
  }

  // 2. Novela, propietario y versión
  const novel = await Novel.findById(novelOid).lean();
  if (!novel) return out(404, { error: "Novela no encontrada" });
  if (novel.author !== username) return out(403, { error: "No tienes permiso para esta acción", code: "FORBIDDEN" });

  const chaptersNow = novel.chapters || [];
  if (chaptersNow.some((c) => String(c.importId) === body.importId)) {
    // Se aplicó pero el registro no llegó a marcarse (fallo entre los dos pasos).
    await ImportRecord.updateOne({ _id: importOid }, { $set: { status: "applied", appliedAt: new Date(now()) } });
    const rec = await ImportRecord.findById(importOid).lean();
    return out(200, { alreadyApplied: true, import: rec ? recordView(rec) : { importId: body.importId, status: "applied" } });
  }
  if (ms(body.expectedUpdatedAt) !== ms(novel.updatedAt)) {
    return out(409, { error: "La novela cambió desde que abriste el archivo. Recarga y vuelve a analizarlo.", code: "CONFLICT" });
  }

  // 3. Volver a analizar en el servidor, contra los capítulos actuales
  const existingChapters = chaptersNow.map((c, index) => ({ index, title: c.title || "", content: c.content || "" }));
  const analysis = analyzeImportFile(body.text, { fileName: body.fileName || "", existingChapters });
  const plan = planImport(analysis, { selectedKeys: body.selectedKeys, acknowledgeWarnings: body.acknowledgeWarnings === true });
  if (!plan.ok) {
    return out(plan.needsAcknowledgement ? 428 : 422, {
      error: plan.needsAcknowledgement ? "Hay avisos sin confirmar." : "No se puede importar: hay errores en los capítulos seleccionados.",
      code: plan.needsAcknowledgement ? "WARNINGS_NOT_ACKNOWLEDGED" : "IMPORT_BLOCKED",
      blocking: plan.blocking.map((b) => ({ code: b.code, message: b.message, chapterKey: b.chapterKey ?? null })),
      warnings: plan.warnings ?? [],
    });
  }

  // 4. Capítulos nuevos (texto exacto del análisis)
  const t = new Date(now());
  const status = body.publish === true ? "published" : "draft";
  const newChapters = plan.chapters.map((c) => ({
    _id: new mongoose.Types.ObjectId(),
    title: c.title,
    content: c.content,
    status,
    kind: c.kind,
    ...(c.number !== null ? { number: c.number } : {}),
    contentHash: sha256(c.content),
    importId: importOid,
    importedAt: t,
    ...(status === "published" ? { publishedAt: t } : {}),
  }));

  // 5. Tamaño BSON real del documento resultante
  const projected = calculateSize({ ...novel, chapters: [...chaptersNow, ...newChapters] });
  if (projected > BSON_LIMIT - BSON_MARGIN) {
    return out(413, {
      error: `La novela ocuparía ${(projected / 1024 / 1024).toFixed(2)} MB y el máximo seguro es ${((BSON_LIMIT - BSON_MARGIN) / 1024 / 1024).toFixed(2)} MB. Importa menos capítulos.`,
      code: "DOCUMENT_TOO_LARGE",
    });
  }

  // 6. Registro "pending" (el _id evita importaciones duplicadas)
  const firstIndex = chaptersNow.length;
  const summary = newChapters.map((c, i) => ({ index: firstIndex + i, title: c.title, kind: c.kind, number: c.number ?? null, contentHash: c.contentHash, words: plan.chapters[i].wordCount }));
  const recordData = {
    novelId: novelOid,
    author: username,
    fileName: body.fileName || "",
    fileSha256: sha256(body.text),
    format: analysis.format,
    status: "pending",
    publishOnImport: status === "published",
    chapterIds: newChapters.map((c) => c._id),
    chapters: summary,
    acknowledgedWarnings: plan.warnings,
    createdAt: t,
  };
  if (previous) await ImportRecord.updateOne({ _id: importOid }, { $set: { ...recordData, error: null } });
  else {
    try {
      await ImportRecord.create({ _id: importOid, ...recordData });
    } catch (err) {
      if (err?.code === 11000) return out(409, { error: "Esta importación ya se está procesando.", code: "IMPORT_IN_PROGRESS" });
      throw err;
    }
  }

  // 7. Escritura atómica: versión + que la importación no exista todavía
  const result = await Novel.updateOne(
    { _id: novelOid, author: username, updatedAt: novel.updatedAt, "chapters.importId": { $ne: importOid } },
    { $push: { chapters: { $each: newChapters } } }
  );
  if (!result?.modifiedCount) {
    const again = await Novel.findById(novelOid).select("chapters.importId updatedAt").lean();
    if ((again?.chapters || []).some((c) => String(c.importId) === body.importId)) {
      await ImportRecord.updateOne({ _id: importOid }, { $set: { status: "applied", appliedAt: t } });
      return out(200, { alreadyApplied: true, import: recordView({ _id: importOid, ...recordData, status: "applied", appliedAt: t }) });
    }
    await ImportRecord.updateOne({ _id: importOid }, { $set: { status: "failed", error: "La novela cambió durante la importación" } });
    return out(409, { error: "La novela cambió mientras importabas. No se añadió nada; recarga e inténtalo de nuevo.", code: "CONFLICT" });
  }

  await ImportRecord.updateOne({ _id: importOid }, { $set: { status: "applied", appliedAt: t } });
  const after = await Novel.findById(novelOid).select("updatedAt").lean();
  return out(201, {
    import: recordView({ _id: importOid, ...recordData, status: "applied", appliedAt: t }),
    added: newChapters.length,
    status,
    indexes: summary.map((s) => s.index),
    updatedAt: after?.updatedAt ?? null,
    warnings: plan.warnings,
  });
}

/** ¿Se puede deshacer sin riesgo? Solo si sus capítulos son los últimos, siguen en borrador y no se editaron. */
export function undoCheck(record, chapters) {
  if (record.status !== "applied") return { ok: false, reason: "Solo se pueden deshacer importaciones aplicadas." };
  const ids = new Set(record.chapterIds.map(String));
  const positions = [];
  chapters.forEach((c, i) => {
    if (String(c.importId) === String(record._id)) positions.push(i);
  });
  if (positions.length !== ids.size || !positions.every((p) => ids.has(String(chapters[p]._id)))) {
    return { ok: false, reason: "Los capítulos de esta importación ya no están completos (alguno se eliminó o se modificó)." };
  }
  const tailStart = chapters.length - positions.length;
  if (positions.some((p, k) => p !== tailStart + k)) {
    return { ok: false, reason: "Después de esta importación se añadieron otros capítulos; deshacerla cambiaría sus posiciones." };
  }
  for (const p of positions) {
    const c = chapters[p];
    if (c.status !== "draft") return { ok: false, reason: "Algún capítulo de esta importación ya está publicado." };
    if (c.publishedAt) return { ok: false, reason: "Algún capítulo de esta importación llegó a publicarse (los lectores pudieron leerlo)." };
    if (c.contentHash && sha256(c.content || "") !== c.contentHash) {
      return { ok: false, reason: "Algún capítulo de esta importación se editó después de importarlo." };
    }
  }
  return { ok: true };
}

export async function undoImport(deps, { novelId, username, importId }) {
  const { Novel, ImportRecord, now = () => Date.now() } = deps;
  if (!isValidNovelId(novelId) || !isValidNovelId(importId)) return out(400, { error: "ID no válido" });
  const record = await ImportRecord.findById(importId).lean();
  if (!record || String(record.novelId) !== novelId) return out(404, { error: "Importación no encontrada" });
  if (record.author !== username) return out(403, { error: "No tienes permiso para esta acción", code: "FORBIDDEN" });
  const novel = await Novel.findById(novelId).lean();
  if (!novel) return out(404, { error: "Novela no encontrada" });
  if (novel.author !== username) return out(403, { error: "No tienes permiso para esta acción", code: "FORBIDDEN" });

  const check = undoCheck(record, novel.chapters || []);
  if (!check.ok) return out(409, { error: check.reason, code: "UNDO_NOT_SAFE" });

  const removed = (novel.chapters || []).filter((c) => String(c.importId) === importId);
  const result = await Novel.updateOne(
    { _id: novel._id, author: username, updatedAt: novel.updatedAt },
    { $pull: { chapters: { importId: new mongoose.Types.ObjectId(importId), status: "draft" } } }
  );
  if (!result?.modifiedCount) return out(409, { error: "La novela cambió; recarga antes de deshacer.", code: "CONFLICT" });
  await ImportRecord.updateOne(
    { _id: record._id },
    { $set: { status: "undone", undoneAt: new Date(now()), undoneChapters: removed } }
  );
  return out(200, { undone: removed.length });
}

/**
 * Cambia el estado de capítulos concretos (no toca texto, orden ni otros campos):
 *  - "published": publica borradores y registra publishedAt.
 *  - "draft" (Ocultar): retira de la lectura pública SIN mover ninguna URL.
 */
async function setChapterStatus(deps, { novelId, username, chapterIds, status, now = Date.now }) {
  const { Novel } = deps;
  if (!isValidNovelId(novelId)) return out(400, { error: "ID no válido" });
  if (!Array.isArray(chapterIds) || !chapterIds.length || chapterIds.length > MAX_SELECTED || !chapterIds.every(isValidNovelId)) {
    return out(400, { error: "Lista de capítulos inválida" });
  }
  const novel = await Novel.findById(novelId).select("author chapters._id chapters.status").lean();
  if (!novel) return out(404, { error: "Novela no encontrada" });
  if (novel.author !== username) return out(403, { error: "No tienes permiso para esta acción", code: "FORBIDDEN" });
  const wanted = new Set(chapterIds);
  const isDraft = (c) => c.status === "draft";
  const targets = (novel.chapters || []).filter((c) => wanted.has(String(c._id)) && (status === "published" ? isDraft(c) : !isDraft(c)));
  const key = status === "published" ? "published" : "hidden";
  if (!targets.length) return out(200, { [key]: 0 });
  const set = { "chapters.$[c].status": status };
  if (status === "published") set["chapters.$[c].publishedAt"] = new Date(now());
  const result = await Novel.updateOne(
    { _id: novel._id, author: username },
    { $set: set },
    { arrayFilters: [{ "c._id": { $in: targets.map((c) => c._id) }, "c.status": status === "published" ? "draft" : { $ne: "draft" } }] }
  );
  const after = await Novel.findById(novelId).select("updatedAt").lean();
  return out(200, { [key]: result?.modifiedCount ? targets.length : 0, updatedAt: after?.updatedAt ?? null });
}

/** Publica borradores concretos de la novela. */
export const publishChapters = (deps, args) => setChapterStatus(deps, { ...args, status: "published" });

/** Oculta capítulos publicados (los convierte en borrador) sin mover su URL. */
export const hideChapters = (deps, args) => setChapterStatus(deps, { ...args, status: "draft" });

/** Historial de importaciones de una novela, con si se pueden deshacer. */
export async function listImports(deps, { novelId, username }) {
  const { Novel, ImportRecord } = deps;
  if (!isValidNovelId(novelId)) return out(400, { error: "ID no válido" });
  const novel = await Novel.findById(novelId).lean();
  if (!novel) return out(404, { error: "Novela no encontrada" });
  if (novel.author !== username) return out(403, { error: "No tienes permiso para esta acción", code: "FORBIDDEN" });
  const records = await ImportRecord.find({ novelId: novel._id }).sort({ createdAt: -1 }).limit(50).lean();
  return out(200, {
    imports: records.map((r) => {
      // Reconciliar: un registro "pending" cuyos capítulos ya están en la novela se aplicó.
      const present = (novel.chapters || []).some((c) => String(c.importId) === String(r._id));
      const effective = r.status === "pending" ? (present ? "applied" : "failed") : r.status;
      const check = undoCheck({ ...r, status: effective }, novel.chapters || []);
      return { ...recordView({ ...r, status: effective }), canUndo: check.ok, undoReason: check.ok ? null : check.reason };
    }),
  });
}
