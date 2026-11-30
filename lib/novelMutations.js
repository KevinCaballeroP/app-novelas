// lib/novelMutations.js
// Escrituras de novelas con permisos y protección contra sobrescrituras.
// El modelo se inyecta para poder probarlo sin MongoDB.
//
// - El autor siempre es el usuario de la sesión (se ignora el del cuerpo).
// - Solo el dueño puede editar o borrar.
// - PUT exige expectedUpdatedAt: si la novela cambió desde que se cargó → 409.
// - Reducir el número de capítulos exige confirmChapterRemoval: true.

import { createHash } from "node:crypto";
import { isValidNovelId } from "./novelQueries.js";
import { validateNovelInput } from "./validation.js";

const ms = (d) => (d ? new Date(d).getTime() : null);
const out = (status, body) => ({ status, body });

// Metadatos de capítulo que solo cambian por sus propias acciones (importar,
// publicar, deshacer). El guardado normal del admin NUNCA los toma del cliente.
const PROTECTED_CHAPTER_FIELDS = ["status", "kind", "number", "importId", "importedAt", "publishedAt"];
const CHAPTER_META_SELECT = "author updatedAt chapters._id " + [...PROTECTED_CHAPTER_FIELDS, "contentHash"].map((f) => `chapters.${f}`).join(" ");

/**
 * Une los capítulos enviados por el admin con los metadatos guardados, por _id.
 * - Un borrador sigue siendo borrador (no se publica por guardar).
 * - Si el capítulo tenía contentHash, se recalcula con el texto actual.
 * - Capítulos nuevos (sin _id conocido) se guardan como antes: sin metadatos (publicados).
 */
export function mergeChapterMetadata(incoming, stored = []) {
  const byId = new Map(stored.map((c) => [String(c._id), c]));
  return incoming.map((c) => {
    const prev = c._id ? byId.get(String(c._id)) : null;
    if (!prev) {
      // _id desconocido o ausente: capítulo nuevo, sin metadatos (como siempre).
      const { title, content } = c;
      return { ...(title !== undefined ? { title } : {}), ...(content !== undefined ? { content } : {}) };
    }
    const merged = { _id: c._id, ...(c.title !== undefined ? { title: c.title } : {}), ...(c.content !== undefined ? { content: c.content } : {}) };
    for (const f of PROTECTED_CHAPTER_FIELDS) if (prev[f] !== undefined && prev[f] !== null) merged[f] = prev[f];
    if (prev.contentHash) merged.contentHash = createHash("sha256").update(String(merged.content ?? ""), "utf8").digest("hex");
    return merged;
  });
}

/**
 * Protección de las URL: la posición de cada capítulo en el array ES su URL
 * (/novel/<id>/<posición>). Un guardado solo puede:
 *   - conservar los capítulos existentes en el MISMO orden (los primeros k),
 *   - quitar capítulos únicamente del FINAL,
 *   - añadir capítulos nuevos únicamente DETRÁS de los existentes.
 * Reordenar, quitar intermedios o insertar en medio cambiaría las URL de otros.
 * @returns {{ok:true, kept:number, removed:number}|{ok:false, error:string}}
 */
export function checkChapterOrder(incoming, stored = []) {
  const storedIds = stored.map((c) => String(c._id));
  const known = new Set(storedIds);
  let k = 0;
  while (k < incoming.length && incoming[k]?._id && String(incoming[k]._id) === storedIds[k]) k++;
  for (let i = k; i < incoming.length; i++) {
    if (incoming[i]?._id && known.has(String(incoming[i]._id))) {
      return {
        ok: false,
        error:
          "No se puede reordenar ni quitar un capítulo intermedio: cambiaría la URL de los capítulos siguientes. Solo se puede quitar el último capítulo; para retirar uno intermedio usa «Ocultar».",
      };
    }
  }
  return { ok: true, kept: k, removed: storedIds.length - k };
}

export async function loadOwned(Model, id, username, select = "author updatedAt") {
  if (!isValidNovelId(id)) return out(400, { error: "ID no válido" });
  const doc = await Model.findById(id).select(select).lean();
  if (!doc) return out(404, { error: "No encontrado" });
  if (doc.author !== username) return out(403, { error: "No tienes permiso para esta acción", code: "FORBIDDEN" });
  return { status: 200, doc };
}

export async function createNovel(Novel, body, username) {
  const v = validateNovelInput(body, { create: true });
  if (!v.ok) return out(400, { error: "Datos no válidos", details: v.errors });
  const created = await Novel.create({ ...v.value, author: username });
  return out(200, created);
}

export async function updateNovel(Novel, id, body, username) {
  const v = validateNovelInput(body);
  if (!v.ok) return out(400, { error: "Datos no válidos", details: v.errors });

  const owned = await loadOwned(Novel, id, username, CHAPTER_META_SELECT);
  if (owned.status !== 200) return owned;
  const current = owned.doc;

  const expected = body.expectedUpdatedAt;
  const expectedMs = expected === null ? null : ms(expected);
  if (expected === undefined || (expected !== null && Number.isNaN(expectedMs))) {
    return out(400, {
      error: "Falta la versión de la novela (expectedUpdatedAt). Recarga la página.",
      code: "MISSING_VERSION",
    });
  }
  if (expectedMs !== ms(current.updatedAt)) {
    return out(409, {
      error: "La novela cambió desde que la abriste. Recarga para ver la versión actual antes de guardar.",
      code: "CONFLICT",
    });
  }

  if (v.value.chapters) {
    const order = checkChapterOrder(v.value.chapters, current.chapters || []);
    if (!order.ok) return out(409, { error: order.error, code: "CHAPTER_ORDER_CHANGED" });
    if (order.removed > 0 && body.confirmChapterRemoval !== true) {
      return out(400, {
        error: `Este guardado eliminaría ${order.removed} capítulo(s) del final. Confírmalo para continuar.`,
        code: "CHAPTER_REMOVAL_NOT_CONFIRMED",
        removed: order.removed,
      });
    }
  }

  if (v.value.chapters) v.value.chapters = mergeChapterMetadata(v.value.chapters, current.chapters || []);

  // El filtro repite autor y versión: si otra petición cambió la novela entre
  // la lectura y la escritura, no se sobrescribe.
  const filter = { _id: id, author: username, updatedAt: current.updatedAt ?? { $exists: false } };
  const updated = await Novel.findOneAndUpdate(filter, { $set: v.value }, { new: true, runValidators: true });
  if (!updated) {
    return out(409, {
      error: "La novela cambió mientras guardabas. Recarga antes de volver a intentarlo.",
      code: "CONFLICT",
    });
  }
  return out(200, updated);
}

export async function deleteNovel(Novel, id, username) {
  const owned = await loadOwned(Novel, id, username);
  if (owned.status !== 200) return owned;
  const deleted = await Novel.findOneAndDelete({ _id: id, author: username });
  if (!deleted) return out(404, { error: "No encontrado" });
  return out(200, { message: "Novela eliminada correctamente" });
}
