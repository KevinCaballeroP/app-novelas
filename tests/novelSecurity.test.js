import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { fakeModel } from "./helpers/fakeModel.js";
import {
  checkMangaPayload,
  findUnsafeKey,
  validateCredentials,
  validateDisplayName,
  validateNewPassword,
  validateNewUsername,
  validateNovelInput,
} from "../lib/validation.js";
import { createNovel, deleteNovel, updateNovel } from "../lib/novelMutations.js";
import { loadAuthorNames, toPublic, withPublicAuthors } from "../lib/authorNames.js";

describe("validación de entradas", () => {
  test("claves peligrosas en cualquier nivel", () => {
    assert.equal(findUnsafeKey({ a: 1, b: [{ c: 2 }] }), null);
    assert.equal(findUnsafeKey({ $set: {} }), "$set");
    assert.equal(findUnsafeKey({ chapters: [{ title: "x", "a.b": 1 }] }), "chapters[0].a.b");
    assert.equal(findUnsafeKey(JSON.parse('{"__proto__": {"x": 1}}')), "__proto__");
  });

  test("credenciales: solo texto y longitudes razonables", () => {
    assert.equal(validateCredentials({ username: "a", password: "b" }).ok, true);
    assert.equal(validateCredentials({ username: { $gt: "" }, password: "b" }).ok, false);
    assert.equal(validateCredentials({ username: "a", password: "x".repeat(1025) }).ok, false);
    assert.equal(validateCredentials(null).ok, false);
  });

  test("cuentas nuevas", () => {
    assert.equal(validateNewPassword("corta"), "Mínimo 10 caracteres");
    assert.equal(validateNewPassword("ñ".repeat(40)), "Máximo 72 bytes (límite de bcrypt)");
    assert.equal(validateNewPassword("una-clave-larga-y-buena"), null);
    assert.equal(validateNewUsername(" con-espacios "), "Sin espacios al principio ni al final");
    assert.equal(validateNewUsername("autor@example.test"), null);
  });

  test("nombre público", () => {
    assert.deepEqual(validateDisplayName("  Kevin   C. "), { ok: true, value: "Kevin C." });
    assert.deepEqual(validateDisplayName(""), { ok: true, value: null });
    assert.equal(validateDisplayName("yo@correo.com").ok, false);
    assert.equal(validateDisplayName("<script>").ok, false);
    assert.equal(validateDisplayName(42).ok, false);
  });

  test("novela: lista blanca, autor ignorado y texto intacto", () => {
    const content = "  Línea 1\n\n\n—Diálogo **fuerte**  \n";
    const r = validateNovelInput({
      title: "T",
      description: "D",
      author: "otro@example.test",
      _id: "x",
      cover: "https://res.cloudinary.com/x/a.png",
      genres: [" Fantasía ", ""],
      chapters: [{ _id: "a".repeat(24), title: "Uno", content, extra: 1 }],
    }, { create: true });
    assert.equal(r.ok, true);
    assert.equal("author" in r.value, false);
    assert.deepEqual(r.value.genres, ["Fantasía"]);
    assert.deepEqual(r.value.chapters, [{ _id: "a".repeat(24), title: "Uno", content }]);
  });

  test("novela: errores de tipo, portada y operadores", () => {
    assert.equal(validateNovelInput({ title: "T" }, { create: true }).ok, false, "falta descripción");
    assert.equal(validateNovelInput({ cover: "javascript:alert(1)" }).ok, false);
    assert.equal(validateNovelInput({ cover: "//evil.example/x.png" }).ok, false);
    assert.equal(validateNovelInput({ chapters: [{ content: 5 }] }).ok, false);
    assert.equal(validateNovelInput({ title: "T", $unset: { chapters: 1 } }).ok, false);
    assert.equal(validateNovelInput({}).ok, false, "sin campos");
    assert.equal(validateNovelInput({ publishedYear: 2025.5 }).ok, false);
  });

  test("novela: rechaza documentos que superarían el límite de MongoDB", () => {
    const big = "x".repeat(16 * 1024 * 1024);
    const r = validateNovelInput({ chapters: [{ title: "a", content: big }] });
    assert.equal(r.ok, false);
    assert.match(r.errors[0], /15 MB/);
  });

  test("manga: operadores y tamaño", () => {
    assert.equal(checkMangaPayload({ title: "x", chapters: [{ pages: [{ panels: [{ dialogue: "hola" }] }] }] }), null);
    assert.match(checkMangaPayload({ chapters: [{ $where: "1" }] }), /Clave no permitida/);
    assert.match(checkMangaPayload("x"), /objeto JSON/);
  });
});

const OWNER = "autor@example.test";
const OTHER = "otra@example.test";
function novels() {
  const Novel = fakeModel([
    {
      title: "Mía",
      description: "D",
      author: OWNER,
      updatedAt: new Date("2026-11-01T10:00:00.000Z"),
      chapters: [
        { _id: "1".repeat(24), title: "Uno", content: "A" },
        { _id: "2".repeat(24), title: "Dos", content: "B" },
      ],
    },
  ]);
  Novel.timestamps = true;
  return { Novel, id: Novel.docs[0]._id, version: "2026-11-01T10:00:00.000Z" };
}

describe("escrituras de novelas", () => {
  test("crear: el autor es el de la sesión", async () => {
    const { Novel } = novels();
    const r = await createNovel(Novel, { title: "Nueva", description: "D", author: OTHER }, OWNER);
    assert.equal(r.status, 200);
    assert.equal(Novel.docs.at(-1).author, OWNER);
  });

  test("editar: solo el dueño", async () => {
    const { Novel, id, version } = novels();
    assert.equal((await updateNovel(Novel, id, { title: "X", expectedUpdatedAt: version }, OTHER)).status, 403);
    assert.equal(Novel.docs[0].title, "Mía");
    assert.equal((await updateNovel(Novel, "no-es-id", { title: "X", expectedUpdatedAt: version }, OWNER)).status, 400);
    assert.equal((await updateNovel(Novel, "f".repeat(24), { title: "X", expectedUpdatedAt: version }, OWNER)).status, 404);
  });

  test("editar: exige versión y rechaza versiones antiguas (409)", async () => {
    const { Novel, id, version } = novels();
    const missing = await updateNovel(Novel, id, { title: "X" }, OWNER);
    assert.equal(missing.status, 400);
    assert.equal(missing.body.code, "MISSING_VERSION");
    const ok = await updateNovel(Novel, id, { title: "Nuevo", expectedUpdatedAt: version }, OWNER);
    assert.equal(ok.status, 200);
    const stale = await updateNovel(Novel, id, { title: "Viejo", expectedUpdatedAt: version }, OWNER);
    assert.equal(stale.status, 409);
    assert.equal(Novel.docs[0].title, "Nuevo");
  });

  test("editar: quitar capítulos exige confirmación", async () => {
    const { Novel, id, version } = novels();
    const one = [{ _id: "1".repeat(24), title: "Uno", content: "A" }];
    const r = await updateNovel(Novel, id, { chapters: one, expectedUpdatedAt: version }, OWNER);
    assert.equal(r.status, 400);
    assert.equal(r.body.removed, 1);
    assert.equal(Novel.docs[0].chapters.length, 2, "no se borró nada");
    const ok = await updateNovel(Novel, id, { chapters: one, expectedUpdatedAt: version, confirmChapterRemoval: true }, OWNER);
    assert.equal(ok.status, 200);
    assert.equal(Novel.docs[0].chapters.length, 1);
  });

  test("editar: añadir capítulos no necesita confirmación y no toca el autor", async () => {
    const { Novel, id, version } = novels();
    const chapters = [...Novel.docs[0].chapters, { title: "Tres", content: "C" }];
    const r = await updateNovel(Novel, id, { chapters, author: OTHER, expectedUpdatedAt: version }, OWNER);
    assert.equal(r.status, 200);
    assert.equal(Novel.docs[0].author, OWNER);
    assert.equal(Novel.docs[0].chapters.length, 3);
  });

  test("editar: la escritura filtra por autor y versión (sin carreras)", async () => {
    const { Novel, id, version } = novels();
    await updateNovel(Novel, id, { title: "X", expectedUpdatedAt: version }, OWNER);
    const call = Novel.calls.find(([op]) => op === "findOneAndUpdate");
    assert.equal(call[1].author, OWNER);
    assert.ok(call[1].updatedAt instanceof Date);
    assert.deepEqual(Object.keys(call[2]), ["$set"]);
  });

  test("borrar: solo el dueño", async () => {
    const { Novel, id } = novels();
    assert.equal((await deleteNovel(Novel, id, OTHER)).status, 403);
    assert.equal(Novel.docs.length, 1);
    assert.equal((await deleteNovel(Novel, id, OWNER)).status, 200);
    assert.equal(Novel.docs.length, 0);
  });
});

describe("nombre público de autor", () => {
  const User = fakeModel([
    { username: OWNER, password: "x", displayName: "Kevin" },
    { username: OTHER, password: "y" },
  ]);
  test("sustituye el usuario de acceso por el nombre público", async () => {
    const out = await withPublicAuthors(User, [
      { _id: "1", title: "A", author: OWNER },
      { _id: "2", title: "B", author: OTHER },
      { _id: "3", title: "C", author: "borrado@example.test" },
    ]);
    assert.deepEqual(out.map((n) => n.authorName), ["Kevin", null, null]);
    assert.ok(out.every((n) => !("author" in n)));
    assert.ok(!JSON.stringify(out).includes("@"));
  });
  test("no expone contraseñas al buscar nombres", async () => {
    const names = await loadAuthorNames(User, [OWNER]);
    assert.deepEqual([...names.entries()], [[OWNER, "Kevin"]]);
    assert.deepEqual(toPublic({ author: OWNER, title: "t" }, names), { title: "t", authorName: "Kevin" });
  });
});
