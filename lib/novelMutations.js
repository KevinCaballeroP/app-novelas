// lib/novelMutations.js
// Escrituras de novelas con permisos y protección contra sobrescrituras.
// El modelo se inyecta para poder probarlo sin MongoDB.
//
// - El autor siempre es el usuario de la sesión (se ignora el del cuerpo).
// - Solo el dueño puede editar o borrar.
// - PUT exige expectedUpdatedAt: si la novela cambió desde que se cargó → 409.
// - Reducir el número de capítulos exige confirmChapterRemoval: true.

import { isValidNovelId } from "./novelQueries.js";
import { validateNovelInput } from "./validation.js";

const ms = (d) => (d ? new Date(d).getTime() : null);
const out = (status, body) => ({ status, body });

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

  const owned = await loadOwned(Novel, id, username, "author updatedAt chapters._id");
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

  const before = current.chapters?.length ?? 0;
  if (v.value.chapters && v.value.chapters.length < before && body.confirmChapterRemoval !== true) {
    return out(400, {
      error: `Este guardado eliminaría ${before - v.value.chapters.length} capítulo(s). Confírmalo para continuar.`,
      code: "CHAPTER_REMOVAL_NOT_CONFIRMED",
      removed: before - v.value.chapters.length,
    });
  }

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
