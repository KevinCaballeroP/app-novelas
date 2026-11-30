import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { analyzeImportFile } from "../lib/import/index.js";
import { planImport } from "../lib/import/plan.js";
import { applyImport, undoCheck, sha256, BSON_LIMIT } from "../lib/chapterImport.js";
import { mergeChapterMetadata } from "../lib/novelMutations.js";
import { fakeModel } from "./helpers/fakeModel.js";

const words = (n) => Array.from({ length: n }, () => "palabra").join(" ") + ".";
// Cada capítulo con texto distinto (si no, el analizador lo marca, con razón, como duplicado).
const md = (nums, extra = "") => nums.map((n, i) => `## Capítulo ${n} — T${n}\n${words(300)} Escena ${n}-${i}.\n`).join("\n") + extra;
const keys = (r) => r.chapters.map((c) => c.key);

describe("planImport: qué se puede importar", () => {
  const existing = [
    { index: 0, title: "Capítulo 1 — Uno", content: "Texto uno." },
    { index: 1, title: "Capítulo 2 — Dos", content: "Texto dos." },
  ];

  test("capítulos nuevos y sin avisos → se importan sin confirmación", () => {
    const r = analyzeImportFile(md([3, 4]), { fileName: "x.md", existingChapters: existing });
    const p = planImport(r, { selectedKeys: keys(r) });
    assert.equal(p.ok, true);
    assert.equal(p.chapters.length, 2);
  });

  test("número ya existente o texto idéntico → bloqueado (no se sobrescribe)", () => {
    const r = analyzeImportFile("## Capítulo 2 — Otra\nOtro texto.\n\n## Capítulo 3 — Nuevo\nTexto uno.\n", { fileName: "x.md", existingChapters: existing });
    const p = planImport(r, { selectedKeys: keys(r), acknowledgeWarnings: true });
    assert.equal(p.ok, false);
    const codes = p.blocking.map((b) => b.code);
    assert.ok(codes.includes("W_EXISTS_NUMBER"));
    assert.ok(codes.includes("W_DUPLICATE_EXISTING"));
  });

  test("dos «Capítulo 8» seleccionados → bloqueado; elegir solo uno → válido", () => {
    const r = analyzeImportFile(md([3, 4, 5, 6, 7, 8, 8]), { fileName: "x.md", existingChapters: existing });
    assert.equal(planImport(r, { selectedKeys: keys(r), acknowledgeWarnings: true }).ok, false);
    const p = planImport(r, { selectedKeys: keys(r).slice(0, 6), acknowledgeWarnings: true });
    assert.equal(p.ok, true);
  });

  test("avisos (salto, cortado, relleno) exigen confirmación explícita", () => {
    const r = analyzeImportFile(md([3, 5], "\n## Capítulo 6 — Final\n¿Quieres que continúe?\nY entonces\n"), { fileName: "x.md", existingChapters: existing });
    const p = planImport(r, { selectedKeys: keys(r) });
    assert.equal(p.ok, false);
    assert.equal(p.needsAcknowledgement, true);
    for (const c of ["W_GAP", "W_TRUNCATED", "W_FILLER"]) assert.ok(p.warnings.includes(c), c);
    assert.equal(planImport(r, { selectedKeys: keys(r), acknowledgeWarnings: true }).ok, true);
  });

  test("errores de archivo, selección vacía o claves desconocidas → bloqueado", () => {
    const bad = analyzeImportFile('{"format":"app-novelas.season","version":9,"chapters":[]}', { fileName: "x.json" });
    assert.equal(planImport(bad, { selectedKeys: ["c1"] }).ok, false);
    const r = analyzeImportFile(md([3]), { fileName: "x.md", existingChapters: existing });
    assert.equal(planImport(r, { selectedKeys: [] }).blocking[0].code, "E_NOTHING_SELECTED");
    assert.ok(planImport(r, { selectedKeys: ["c1", "c9"] }).blocking.some((b) => b.code === "E_UNKNOWN_KEYS"));
  });

  test("capítulo vacío seleccionado → bloqueado", () => {
    const r = analyzeImportFile("## Capítulo 3\n\n## Capítulo 4\nTexto.\n", { fileName: "x.md" });
    assert.ok(planImport(r, { selectedKeys: keys(r), acknowledgeWarnings: true }).blocking.some((b) => b.code === "E_EMPTY_CHAPTER"));
  });
});

describe("guardado del admin: conserva metadatos y no publica borradores", () => {
  const stored = [
    { _id: "a".repeat(24) },
    { _id: "b".repeat(24), status: "draft", kind: "chapter", number: 9, importId: "c".repeat(24), importedAt: new Date("2026-12-01"), contentHash: sha256("Original") },
  ];

  test("un cliente que no envía los campos nuevos no los borra ni publica", () => {
    const out = mergeChapterMetadata(
      [
        { _id: "a".repeat(24), title: "Uno", content: "A" },
        { _id: "b".repeat(24), title: "Nueve", content: "Original" },
      ],
      stored
    );
    assert.deepEqual(out[0], { _id: "a".repeat(24), title: "Uno", content: "A" }, "capítulo antiguo: sin campos nuevos");
    assert.equal(out[1].status, "draft");
    assert.equal(out[1].number, 9);
    assert.equal(out[1].importId, "c".repeat(24));
    assert.equal(out[1].contentHash, sha256("Original"));
  });

  test("el cliente no puede publicar ni cambiar el estado por esta vía", () => {
    const [, b] = mergeChapterMetadata([{ _id: "a".repeat(24) }, { _id: "b".repeat(24), title: "x", content: "Original", status: "published", importId: null }], stored);
    assert.equal(b.status, "draft");
    assert.equal(b.importId, "c".repeat(24));
  });

  test("editar el texto recalcula su huella", () => {
    const [, b] = mergeChapterMetadata([{ _id: "a".repeat(24) }, { _id: "b".repeat(24), title: "x", content: "Editado" }], stored);
    assert.equal(b.contentHash, sha256("Editado"));
  });

  test("capítulos nuevos o con _id desconocido se guardan sin metadatos", () => {
    const out = mergeChapterMetadata([{ title: "N", content: "n" }, { _id: "f".repeat(24), title: "F", content: "f", status: "draft" }], stored);
    assert.deepEqual(out, [{ title: "N", content: "n" }, { title: "F", content: "f" }]);
  });
});

describe("deshacer solo cuando es seguro", () => {
  const imp = "d".repeat(24);
  const ch = (id, extra = {}) => ({ _id: id, title: "t", content: "C" + id, ...extra });
  const draft = (id) => ch(id, { importId: imp, status: "draft", contentHash: sha256("C" + id) });
  const record = { _id: imp, status: "applied", chapterIds: ["x1", "x2"] };

  test("borradores al final, sin editar → se puede", () => {
    assert.equal(undoCheck(record, [ch("a"), draft("x1"), draft("x2")]).ok, true);
  });
  test("con capítulos añadidos después → no", () => {
    assert.match(undoCheck(record, [ch("a"), draft("x1"), draft("x2"), ch("z")]).reason, /Después de esta importación/);
  });
  test("algún capítulo publicado → no", () => {
    assert.match(undoCheck(record, [ch("a"), draft("x1"), { ...draft("x2"), status: "published" }]).reason, /publicado/);
  });
  test("algún capítulo editado → no", () => {
    assert.match(undoCheck(record, [ch("a"), draft("x1"), { ...draft("x2"), content: "otro" }]).reason, /editó/);
  });
  test("falta alguno → no", () => {
    assert.match(undoCheck(record, [ch("a"), draft("x1")]).reason, /completos/);
  });
  test("importación ya deshecha → no", () => {
    assert.equal(undoCheck({ ...record, status: "undone" }, []).ok, false);
  });
});

describe("applyImport: rechazos antes de escribir", () => {
  const NOVEL = "6ac9bdc91e5fa4031d6eccc1";
  const IMPORT = "7bc9bdc91e5fa4031d6eccc2";
  const updatedAt = new Date("2026-12-01T10:00:00Z");
  const setup = (over = {}) => {
    const Novel = fakeModel([{ author: "a@x.test", title: "N", updatedAt, chapters: [{ _id: "1".repeat(24), title: "Capítulo 1", content: "Uno." }] }]);
    Novel.docs[0]._id = NOVEL;
    const ImportRecord = fakeModel(over.records || []);
    let writes = 0;
    Novel.updateOne = async () => {
      writes++;
      return { modifiedCount: 1 };
    };
    return { deps: { Novel, ImportRecord, calculateSize: over.calculateSize || (() => 1000) }, Novel, ImportRecord, writes: () => writes };
  };
  const body = (over = {}) => ({ importId: IMPORT, expectedUpdatedAt: updatedAt.toISOString(), fileName: "f.md", text: md([2, 3]), selectedKeys: ["c1", "c2"], publish: false, ...over });

  test("petición mal formada → 400", async () => {
    const s = setup();
    for (const b of [body({ importId: "x" }), body({ text: "" }), body({ selectedKeys: ["$where"] }), body({ publish: "si" }), body({ text: "x".repeat(4 * 1024 * 1024 + 1) })]) {
      assert.equal((await applyImport(s.deps, { novelId: NOVEL, username: "a@x.test", body: b })).status, 400);
    }
    assert.equal(s.writes(), 0);
  });

  test("otro usuario → 403; versión antigua → 409", async () => {
    const s = setup();
    assert.equal((await applyImport(s.deps, { novelId: NOVEL, username: "b@x.test", body: body() })).status, 403);
    assert.equal((await applyImport(s.deps, { novelId: NOVEL, username: "a@x.test", body: body({ expectedUpdatedAt: "2020-01-01T00:00:00Z" }) })).status, 409);
    assert.equal(s.writes(), 0);
  });

  test("misma importación ya aplicada → 200 sin volver a escribir", async () => {
    const s = setup({ records: [{ _id: IMPORT, novelId: NOVEL, author: "a@x.test", status: "applied", chapters: [], chapterIds: [] }] });
    s.ImportRecord.docs[0]._id = IMPORT;
    const r = await applyImport(s.deps, { novelId: NOVEL, username: "a@x.test", body: body() });
    assert.equal(r.status, 200);
    assert.equal(r.body.alreadyApplied, true);
    assert.equal(s.writes(), 0);
  });

  test("avisos sin confirmar → 428; conflicto con lo existente → 422", async () => {
    const s = setup();
    const gap = await applyImport(s.deps, { novelId: NOVEL, username: "a@x.test", body: body({ text: md([2, 4]) }) });
    assert.equal(gap.status, 428);
    const dup = await applyImport(s.deps, { novelId: NOVEL, username: "a@x.test", body: body({ text: md([1, 2]), acknowledgeWarnings: true }) });
    assert.equal(dup.status, 422);
    assert.equal(s.writes(), 0);
  });

  test("tamaño BSON por encima del límite → 413 sin escribir", async () => {
    const s = setup({ calculateSize: () => BSON_LIMIT });
    const r = await applyImport(s.deps, { novelId: NOVEL, username: "a@x.test", body: body() });
    assert.equal(r.status, 413);
    assert.equal(s.writes(), 0);
  });
});

describe("protección de las URL al guardar desde el admin", () => {
  const A = "a".repeat(24), B = "b".repeat(24), C = "c".repeat(24);
  const stored = [{ _id: A }, { _id: B }, { _id: C }];
  const ch = (id, t = "x") => ({ _id: id, title: t, content: t });

  test("mismo orden, editar textos y añadir al final → permitido", async () => {
    const { checkChapterOrder } = await import("../lib/novelMutations.js");
    assert.deepEqual(checkChapterOrder([ch(A), ch(B), ch(C)], stored), { ok: true, kept: 3, removed: 0 });
    assert.deepEqual(checkChapterOrder([ch(A), ch(B), ch(C), { title: "nuevo", content: "n" }], stored), { ok: true, kept: 3, removed: 0 });
  });
  test("quitar el último (o los últimos) → permitido, se informa cuántos", async () => {
    const { checkChapterOrder } = await import("../lib/novelMutations.js");
    assert.deepEqual(checkChapterOrder([ch(A), ch(B)], stored), { ok: true, kept: 2, removed: 1 });
    assert.deepEqual(checkChapterOrder([ch(A)], stored), { ok: true, kept: 1, removed: 2 });
  });
  test("quitar uno intermedio, reordenar o insertar en medio → rechazado", async () => {
    const { checkChapterOrder } = await import("../lib/novelMutations.js");
    assert.equal(checkChapterOrder([ch(A), ch(C)], stored).ok, false, "quitar el intermedio B");
    assert.equal(checkChapterOrder([ch(B), ch(A), ch(C)], stored).ok, false, "reordenar");
    assert.equal(checkChapterOrder([ch(A), { title: "nuevo" }, ch(B), ch(C)], stored).ok, false, "insertar en medio");
    assert.equal(checkChapterOrder([ch(A), ch(B), ch(B), ch(C)], stored).ok, false, "duplicar un _id");
  });
  test("quitar uno y añadir otro al final cuenta como eliminación (exige confirmación)", async () => {
    const { checkChapterOrder } = await import("../lib/novelMutations.js");
    assert.deepEqual(checkChapterOrder([ch(A), ch(B), { title: "nuevo" }], stored), { ok: true, kept: 2, removed: 1 });
  });

  test("updateNovel: 409 al quitar un intermedio aunque se confirme; 400 sin confirmar al quitar el último", async () => {
    const { updateNovel } = await import("../lib/novelMutations.js");
    const updatedAt = new Date("2026-12-01T10:00:00Z");
    const Novel = fakeModel([{ author: "a@x.test", updatedAt, chapters: [ch(A, "1"), ch(B, "2"), ch(C, "3")] }]);
    const id = Novel.docs[0]._id;
    const v = updatedAt.toISOString();
    const middle = await updateNovel(Novel, id, { chapters: [ch(A, "1"), ch(C, "3")], expectedUpdatedAt: v, confirmChapterRemoval: true }, "a@x.test");
    assert.equal(middle.status, 409);
    assert.equal(middle.body.code, "CHAPTER_ORDER_CHANGED");
    const swap = await updateNovel(Novel, id, { chapters: [ch(B, "2"), ch(A, "1"), ch(C, "3")], expectedUpdatedAt: v }, "a@x.test");
    assert.equal(swap.status, 409);
    const sneaky = await updateNovel(Novel, id, { chapters: [ch(A, "1"), ch(B, "2"), { title: "n", content: "n" }], expectedUpdatedAt: v }, "a@x.test");
    assert.equal(sneaky.status, 400, "quitar el último y añadir otro sin confirmar");
    assert.equal(Novel.docs[0].chapters.length, 3, "nada cambió");
    const tail = await updateNovel(Novel, id, { chapters: [ch(A, "1"), ch(B, "2")], expectedUpdatedAt: v, confirmChapterRemoval: true }, "a@x.test");
    assert.equal(tail.status, 200);
    assert.deepEqual(Novel.docs[0].chapters.map((c) => c._id), [A, B], "los que quedan conservan su posición");
  });
});

describe("deshacer: nunca si algún capítulo llegó a publicarse", () => {
  test("publicado y luego ocultado → no se puede deshacer", () => {
    const imp = "d".repeat(24);
    const chapters = [{ _id: "x1", importId: imp, status: "draft", content: "C", contentHash: sha256("C"), publishedAt: new Date() }];
    assert.match(undoCheck({ _id: imp, status: "applied", chapterIds: ["x1"] }, chapters).reason, /llegó a publicarse/);
  });
});
