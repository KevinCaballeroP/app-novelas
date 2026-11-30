// lib/validation.js
// Validación de entradas sin dependencias externas. Regla general: lista
// blanca de campos, tipos y longitudes; el texto narrativo se conserva tal
// cual (no se recorta ni se normaliza).

export const MAX_NOVEL_BYTES = 15 * 1024 * 1024; // MongoDB admite 16 MB por documento
export const MAX_MANGA_BYTES = 15 * 1024 * 1024;
const MAX_DEPTH = 40;
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const OBJECT_ID_RE = /^[a-f0-9]{24}$/i;

export const isPlainObject = (v) =>
  v !== null && typeof v === "object" && !Array.isArray(v) &&
  (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null);

export const jsonByteLength = (v) => Buffer.byteLength(JSON.stringify(v ?? null), "utf8");

/**
 * Busca claves peligrosas para MongoDB u objetos JS: las que empiezan por "$"
 * (operadores), contienen "." o son __proto__/constructor/prototype.
 * Devuelve la ruta de la primera encontrada o null.
 */
export function findUnsafeKey(value, path = "", depth = 0) {
  if (depth > MAX_DEPTH) return path || "(demasiado anidado)";
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      const r = findUnsafeKey(value[i], `${path}[${i}]`, depth + 1);
      if (r) return r;
    }
    return null;
  }
  if (value && typeof value === "object") {
    for (const key of Object.keys(value)) {
      const p = path ? `${path}.${key}` : key;
      if (key.startsWith("$") || key.includes(".") || FORBIDDEN_KEYS.has(key)) return p;
      const r = findUnsafeKey(value[key], p, depth + 1);
      if (r) return r;
    }
  }
  return null;
}

// ---------------------------------------------------------------- login

export function validateCredentials(body) {
  if (!isPlainObject(body)) return { ok: false };
  const { username, password } = body;
  if (typeof username !== "string" || typeof password !== "string") return { ok: false };
  if (!username.length || username.length > 254 || !password.length || password.length > 1024) {
    return { ok: false };
  }
  return { ok: true, username, password };
}

/** Requisitos para contraseñas nuevas (las existentes no se tocan). */
export function validateNewPassword(password) {
  if (typeof password !== "string") return "La contraseña debe ser texto";
  const bytes = Buffer.byteLength(password, "utf8");
  if (password.length < 10) return "Mínimo 10 caracteres";
  if (bytes > 72) return "Máximo 72 bytes (límite de bcrypt)";
  return null;
}

export function validateNewUsername(username) {
  if (typeof username !== "string") return "El usuario debe ser texto";
  if (username !== username.trim()) return "Sin espacios al principio ni al final";
  if (username.length < 3 || username.length > 254) return "Entre 3 y 254 caracteres";
  if (/[\s$]/.test(username)) return "No puede contener espacios ni $";
  return null;
}

// --------------------------------------------------------- nombre público

export function validateDisplayName(value) {
  if (value === null || value === "") return { ok: true, value: null };
  if (typeof value !== "string") return { ok: false, error: "El nombre público debe ser texto" };
  const v = value.trim().replace(/\s+/g, " ");
  if (v.length < 2 || v.length > 80) return { ok: false, error: "Entre 2 y 80 caracteres" };
  if (/[<>]/.test(v) || /[\u0000-\u001f]/.test(v)) return { ok: false, error: "Caracteres no permitidos" };
  if (/@/.test(v)) return { ok: false, error: "No uses un correo como nombre público" };
  return { ok: true, value: v };
}

// ---------------------------------------------------------------- novelas

const isSafeUrlOrPath = (s) => s === "" || /^https:\/\/[^\s]+$/i.test(s) || /^\/(?!\/)[^\s]*$/.test(s);

function validateChapters(chapters, errors) {
  if (!Array.isArray(chapters)) {
    errors.push("chapters debe ser una lista");
    return undefined;
  }
  if (chapters.length > 10000) errors.push("Demasiados capítulos (máximo 10000)");
  return chapters.map((c, i) => {
    if (!isPlainObject(c)) {
      errors.push(`chapters[${i}] no es un objeto`);
      return {};
    }
    const out = {};
    if (c._id !== undefined && c._id !== null) {
      if (typeof c._id === "string" && OBJECT_ID_RE.test(c._id)) out._id = c._id;
      else errors.push(`chapters[${i}]._id inválido`);
    }
    if (c.title !== undefined && c.title !== null) {
      if (typeof c.title !== "string") errors.push(`chapters[${i}].title debe ser texto`);
      else if (c.title.length > 500) errors.push(`chapters[${i}].title supera 500 caracteres`);
      else out.title = c.title;
    }
    if (c.content !== undefined && c.content !== null) {
      if (typeof c.content !== "string") errors.push(`chapters[${i}].content debe ser texto`);
      else out.content = c.content; // se conserva exactamente
    }
    return out;
  });
}

/**
 * Valida los datos de una novela. Los campos que no están en la lista blanca
 * (author, _id, createdAt…) se ignoran: el autor siempre sale de la sesión.
 * @param {{create?: boolean}} opts create=true exige title y description.
 */
export function validateNovelInput(body, { create = false } = {}) {
  const errors = [];
  if (!isPlainObject(body)) return { ok: false, errors: ["El cuerpo debe ser un objeto JSON"] };
  const unsafe = findUnsafeKey(body);
  if (unsafe) return { ok: false, errors: [`Clave no permitida: ${unsafe}`] };

  const value = {};
  const { title, description, cover, genres, publishedYear, chapters } = body;

  if (title !== undefined) {
    if (typeof title !== "string" || !title.trim()) errors.push("El título es obligatorio");
    else if (title.length > 300) errors.push("El título supera 300 caracteres");
    else value.title = title;
  } else if (create) errors.push("El título es obligatorio");

  if (description !== undefined) {
    if (typeof description !== "string" || !description.trim()) errors.push("La descripción es obligatoria");
    else if (description.length > 20000) errors.push("La descripción supera 20000 caracteres");
    else value.description = description;
  } else if (create) errors.push("La descripción es obligatoria");

  if (cover !== undefined && cover !== null) {
    if (typeof cover !== "string" || cover.length > 2048 || !isSafeUrlOrPath(cover)) {
      errors.push("La portada debe ser una URL https o una ruta relativa");
    } else value.cover = cover;
  }

  if (genres !== undefined && genres !== null) {
    if (!Array.isArray(genres) || genres.length > 50) errors.push("genres debe ser una lista (máximo 50)");
    else if (!genres.every((g) => typeof g === "string" && g.trim().length <= 60)) {
      errors.push("Cada género debe ser texto de hasta 60 caracteres");
    } else value.genres = genres.map((g) => g.trim()).filter(Boolean);
  }

  if (publishedYear !== undefined) {
    if (publishedYear === null || publishedYear === "") value.publishedYear = null;
    else if (!Number.isInteger(publishedYear) || publishedYear < 0 || publishedYear > 3000) {
      errors.push("publishedYear debe ser un año válido");
    } else value.publishedYear = publishedYear;
  }

  if (chapters !== undefined) {
    const c = validateChapters(chapters, errors);
    if (c) value.chapters = c;
  }

  if (!errors.length && jsonByteLength(value) > MAX_NOVEL_BYTES) {
    errors.push("La novela supera el tamaño máximo de un documento (15 MB)");
  }
  if (!errors.length && !Object.keys(value).length) errors.push("No hay campos para guardar");

  return errors.length ? { ok: false, errors } : { ok: true, value };
}

/** Comprobación mínima para mangas (su lógica no se modifica). */
export function checkMangaPayload(body) {
  if (!isPlainObject(body)) return "El cuerpo debe ser un objeto JSON";
  const unsafe = findUnsafeKey(body);
  if (unsafe) return `Clave no permitida: ${unsafe}`;
  if (jsonByteLength(body) > MAX_MANGA_BYTES) return "El manga supera el tamaño máximo (15 MB)";
  return null;
}
