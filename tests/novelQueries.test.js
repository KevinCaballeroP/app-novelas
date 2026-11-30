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
  test("capítulo 0 no pide título anterior", () => {
    assert.deepEqual(chapterPipeline(oid, 0)[1].$project.prevTitle, { $literal: null });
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
        { index: 0, title: "Uno" },
        { index: 1, title: "Capítulo 2" },
        { index: 2, title: "Tres" },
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
  const doc = (over = {}) => ({
    _id: ID,
    title: "Novela",
    total: 3,
    chapter: { _id: "c1", title: "Medio", content: "Texto" },
    prevTitle: "Primero",
    nextTitle: "",
    ...over,
  });

  test("capítulo intermedio con anterior y siguiente", async () => {
    const Novel = fakeModel([doc()]);
    const { status, body } = await getChapterByIndex(Novel, ID, "1");
    assert.equal(status, 200);
    assert.deepEqual(body, {
      novel: { _id: ID, title: "Novela" },
      index: 1,
      total: 3,
      chapter: { _id: "c1", title: "Medio", content: "Texto" },
      prev: { index: 0, title: "Primero" },
      next: { index: 2, title: "Capítulo 3" },
    });
    assert.equal(Novel.calls[0][1].$project.chapter.$arrayElemAt[1], 1);
  });

  test("primer capítulo no tiene anterior", async () => {
    const { body } = await getChapterByIndex(fakeModel([doc({ prevTitle: null })]), ID, "0");
    assert.equal(body.prev, null);
    assert.deepEqual(body.next, { index: 1, title: "Capítulo 2" });
  });

  test("último capítulo no tiene siguiente", async () => {
    const { body } = await getChapterByIndex(fakeModel([doc()]), ID, "2");
    assert.equal(body.next, null);
  });

  test("contenido ausente se devuelve como texto vacío", async () => {
    const { body } = await getChapterByIndex(fakeModel([doc({ chapter: { title: "x" } })]), ID, "1");
    assert.equal(body.chapter.content, "");
  });

  test("404 fuera de rango", async () => {
    const r = await getChapterByIndex(fakeModel([doc({ chapter: undefined })]), ID, "3");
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
      const Novel = fakeModel([doc()]);
      const r = await getChapterByIndex(Novel, ID, bad);
      assert.equal(r.status, 400, bad);
      assert.equal(Novel.calls.length, 0);
    }
  });
});
