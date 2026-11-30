import { test, describe } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import {
  isValidNovelId,
  parseChapterIndex,
  chapterLabel,
  summaryPipeline,
  chapterPipeline,
  chapterIndexPipeline,
  getNovelSummaries,
  getChapterIndex,
  getChapterByIndex,
  visibleChapters,
  isPublished,
} from "../lib/novelQueries.js";

const ID = "6ac9bdc91e5fa4031d6eccc1";

/** Modelo falso: registra el pipeline y devuelve lo que se le indique. */
function fakeModel(result) {
  const calls = [];
  return {
    calls,
    async aggregate(pipeline) {
      calls.push(pipeline);
      return typeof result === "function" ? result(pipeline) : result;
    },
  };
}

/** ¿Aparece "$chapters.content" o se proyecta el array completo? */
function projectsFullChapters(pipeline) {
  const json = JSON.stringify(pipeline);
  return json.includes("chapters.content") || /"chapters":1/.test(json);
}

describe("validación de parámetros", () => {
  test("ID de novela", () => {
    assert.equal(isValidNovelId(ID), true);
    for (const bad of ["", "abc", "123456789012", `${ID}0`, "zzzzzzzzzzzzzzzzzzzzzzzz", null, undefined, 5]) {
      assert.equal(isValidNovelId(bad), false, String(bad));
    }
  });

  test("índice de capítulo (formato de las URL existentes)", () => {
    assert.equal(parseChapterIndex("0"), 0);
    assert.equal(parseChapterIndex("49"), 49);
    assert.equal(parseChapterIndex(3), 3);
    assert.equal(parseChapterIndex("007"), 7);
    for (const bad of ["-1", "1.5", "abc", "", " 1", "1e3", "9999999", null, undefined, {}]) {
      assert.equal(parseChapterIndex(bad), null, String(bad));
    }
  });

  test("etiqueta por defecto igual que la página de la novela", () => {
    assert.equal(chapterLabel("El inicio", 0), "El inicio");
    assert.equal(chapterLabel("", 4), "Capítulo 5");
    assert.equal(chapterLabel(undefined, 0), "Capítulo 1");
    assert.equal(chapterLabel("   ", 1), "Capítulo 2");
  });
});

describe("los pipelines no descargan el texto de todos los capítulos", () => {
  const oid = new mongoose.Types.ObjectId(ID);
  test("portada", () => assert.equal(projectsFullChapters(summaryPipeline()), false));
  test("índice", () => assert.equal(projectsFullChapters(chapterIndexPipeline(oid)), false));
  test("capítulo", () => {
    const p = chapterPipeline(oid, 3);
    assert.equal(projectsFullChapters(p), false);
    assert.deepEqual(p[0], { $match: { _id: oid } });
    assert.deepEqual(p[1].$project.chapter, { $arrayElemAt: [{ $ifNull: ["$chapters", []] }, 3] });
  });
  test("el índice y el capítulo solo piden título y estado de los demás", () => {
    const meta = chapterPipeline(oid, 0)[1].$project.meta;
    assert.deepEqual(meta.$map.in, { title: "$$c.title", status: "$$c.status" });
  });
});

describe("GET /api/novels?view=summary", () => {
  test("devuelve ids como texto y conserva campos", async () => {
    const Novel = fakeModel([
      { _id: new mongoose.Types.ObjectId(ID), title: "A", genres: ["x"], chapterCount: 50 },
    ]);
    const { status, body } = await getNovelSummaries(Novel);
    assert.equal(status, 200);
    assert.deepEqual(body, [{ _id: ID, title: "A", genres: ["x"], chapterCount: 50 }]);
  });
});

describe("GET /api/novels/[id]/chapters", () => {
  test("lista índices en el orden almacenado, con títulos por defecto", async () => {
    const Novel = fakeModel([
      { _id: ID, title: "Novela", chapters: [{ title: "Uno" }, {}, { title: "Tres" }] },
    ]);
    const { status, body } = await getChapterIndex(Novel, ID);
    assert.equal(status, 200);
    assert.deepEqual(body, {
      novel: { _id: ID, title: "Novela" },
      total: 3,
      chapters: [
        { index: 0, position: 1, title: "Uno" },
        { index: 1, position: 2, title: "Capítulo 2" },
        { index: 2, position: 3, title: "Tres" },
      ],
    });
  });

  test("150 capítulos", async () => {
    const chapters = Array.from({ length: 150 }, (_, i) => ({ title: `Cap ${i + 1}` }));
    const { body } = await getChapterIndex(fakeModel([{ _id: ID, title: "N", chapters }]), ID);
    assert.equal(body.total, 150);
    assert.equal(body.chapters[149].index, 149);
    assert.equal(body.chapters[149].title, "Cap 150");
  });

  test("400 con ID inválido sin consultar la base de datos", async () => {
    const Novel = fakeModel([]);
    const r = await getChapterIndex(Novel, "no-es-un-id");
    assert.equal(r.status, 400);
    assert.equal(Novel.calls.length, 0);
  });

  test("404 si la novela no existe", async () => {
    assert.equal((await getChapterIndex(fakeModel([]), ID)).status, 404);
  });
});

describe("GET /api/novels/[id]/chapters/[index]", () => {
  const meta3 = [{ title: "Primero" }, { title: "Medio" }, { title: "" }];
  const doc = (index, over = {}) => ({
    _id: ID,
    title: "Novela",
    meta: meta3,
    chapter: index < meta3.length ? { _id: "c" + index, title: meta3[index].title, content: "Texto" } : undefined,
    ...over,
  });

  test("capítulo intermedio con anterior y siguiente", async () => {
    const Novel = fakeModel([doc(1)]);
    const { status, body } = await getChapterByIndex(Novel, ID, "1");
    assert.equal(status, 200);
    assert.deepEqual(body, {
      novel: { _id: ID, title: "Novela" },
      index: 1,
      position: 2,
      total: 3,
      chapter: { _id: "c1", title: "Medio", content: "Texto" },
      prev: { index: 0, title: "Primero" },
      next: { index: 2, title: "Capítulo 3" },
    });
    assert.equal(Novel.calls[0][1].$project.chapter.$arrayElemAt[1], 1);
  });

  test("primer capítulo no tiene anterior", async () => {
    const { body } = await getChapterByIndex(fakeModel([doc(0)]), ID, "0");
    assert.equal(body.prev, null);
    assert.deepEqual(body.next, { index: 1, title: "Medio" });
  });

  test("último capítulo no tiene siguiente", async () => {
    const { body } = await getChapterByIndex(fakeModel([doc(2)]), ID, "2");
    assert.equal(body.next, null);
  });

  test("contenido ausente se devuelve como texto vacío", async () => {
    const { body } = await getChapterByIndex(fakeModel([doc(1, { chapter: { title: "x" } })]), ID, "1");
    assert.equal(body.chapter.content, "");
  });

  test("404 fuera de rango", async () => {
    const r = await getChapterByIndex(fakeModel([doc(3)]), ID, "3");
    assert.equal(r.status, 404);
    assert.equal(r.body.error, "Capítulo no encontrado");
  });

  test("404 si la novela no existe", async () => {
    const r = await getChapterByIndex(fakeModel([]), ID, "0");
    assert.equal(r.status, 404);
    assert.equal(r.body.error, "Novela no encontrada");
  });

  test("400 con índice inválido sin consultar la base de datos", async () => {
    for (const bad of ["-1", "abc", "1.5"]) {
      const Novel = fakeModel([doc(0)]);
      const r = await getChapterByIndex(Novel, ID, bad);
      assert.equal(r.status, 400, bad);
      assert.equal(Novel.calls.length, 0);
    }
  });
});

describe("borradores: ocultos sin mover los índices", () => {
  // Posiciones: 0 pub, 1 pub, 2 BORRADOR, 3 pub (importado y publicado después), 4 BORRADOR
  const meta = [
    { title: "Uno" },
    { title: "Dos", status: "published" },
    { title: "Borrador A", status: "draft" },
    { title: "Cuatro", status: "published" },
    { title: "Borrador B", status: "draft" },
  ];
  const chapterDoc = (i) => ({ _id: ID, title: "N", meta, chapter: { _id: "x" + i, ...meta[i], content: "T" + i } });

  test("visibleChapters conserva el índice real y numera solo los publicados", () => {
    assert.deepEqual(visibleChapters(meta), [
      { index: 0, position: 1, title: "Uno" },
      { index: 1, position: 2, title: "Dos" },
      { index: 3, position: 3, title: "Cuatro" },
    ]);
  });

  test("el índice público no muestra borradores", async () => {
    const { body } = await getChapterIndex(fakeModel([{ _id: ID, title: "N", chapters: meta }]), ID);
    assert.equal(body.total, 3);
    assert.deepEqual(body.chapters.map((c) => c.index), [0, 1, 3]);
    assert.ok(!JSON.stringify(body).includes("Borrador"));
  });

  test("abrir un borrador por URL → 404", async () => {
    for (const i of [2, 4]) {
      const r = await getChapterByIndex(fakeModel([chapterDoc(i)]), ID, String(i));
      assert.equal(r.status, 404, String(i));
    }
  });

  test("anterior/siguiente saltan el borrador y apuntan al índice correcto", async () => {
    const { body: dos } = await getChapterByIndex(fakeModel([chapterDoc(1)]), ID, "1");
    assert.deepEqual(dos.next, { index: 3, title: "Cuatro" });
    const { body: cuatro } = await getChapterByIndex(fakeModel([chapterDoc(3)]), ID, "3");
    assert.deepEqual(cuatro.prev, { index: 1, title: "Dos" });
    assert.equal(cuatro.next, null, "el borrador final no aparece como siguiente");
    assert.equal(cuatro.position, 3);
    assert.equal(cuatro.total, 3);
  });

  test("los capítulos antiguos sin estado son públicos", () => {
    assert.equal(isPublished({ title: "x" }), true);
    assert.equal(isPublished({ status: "draft" }), false);
  });

  test("la portada cuenta solo los publicados", () => {
    assert.deepEqual(summaryPipeline()[0].$project.chapterCount.$size.$filter.cond, { $ne: ["$$c.status", "draft"] });
  });
});
