// lib/authorNames.js
// El campo `author` de novelas y mangas es el usuario de acceso (un correo) y
// se sigue usando internamente para los permisos. Hacia el público se
// sustituye por `authorName`, el nombre público elegido por el autor, o null.

export async function loadAuthorNames(User, usernames) {
  const list = [...new Set(usernames.filter((u) => typeof u === "string" && u))];
  if (!list.length) return new Map();
  const users = await User.find({ username: { $in: list } }).select("username displayName").lean();
  return new Map(users.map((u) => [u.username, u.displayName?.trim() || null]));
}

export function toPublic(doc, names) {
  if (!doc || typeof doc !== "object") return doc;
  const { author, ...rest } = doc;
  return { ...rest, authorName: names.get(author) ?? null };
}

export async function withPublicAuthors(User, docs) {
  const names = await loadAuthorNames(User, docs.map((d) => d?.author));
  return docs.map((d) => toPublic(d, names));
}

export async function withPublicAuthor(User, doc) {
  const [one] = await withPublicAuthors(User, [doc]);
  return one;
}
