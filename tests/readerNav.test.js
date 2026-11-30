import { test, describe } from "node:test";
import assert from "node:assert/strict";
import {
  chapterHref,
  getAdjacent,
  computeReadProgress,
  ratioToScrollY,
  shouldRestorePosition,
  filterChapterIndex,
} from "../lib/readerNav.js";

describe("URL de capítulos", () => {
  test("mantiene el formato existente /novel/[id]/[índice]", () => {
    assert.equal(chapterHref("691de9bc8e5ef95476bf216c", 0), "/novel/691de9bc8e5ef95476bf216c/0");
    assert.equal(chapterHref("abc", 12), "/novel/abc/12");
  });
});

describe("anterior / siguiente", () => {
  test("extremos y medio", () => {
    assert.deepEqual(getAdjacent(0, 3), { prev: null, next: 1 });
    assert.deepEqual(getAdjacent(1, 3), { prev: 0, next: 2 });
    assert.deepEqual(getAdjacent(2, 3), { prev: 1, next: null });
  });
  test("un solo capítulo", () => {
    assert.deepEqual(getAdjacent(0, 1), { prev: null, next: null });
  });
  test("150 capítulos", () => {
    assert.deepEqual(getAdjacent(149, 150), { prev: 148, next: null });
    assert.deepEqual(getAdjacent(99, 150), { prev: 98, next: 100 });
  });
});

describe("progreso de lectura", () => {
  const page = { viewportHeight: 800, docHeight: 4800 };
  test("inicio, mitad y final", () => {
    assert.equal(computeReadProgress({ ...page, scrollY: 0 }), 0);
    assert.equal(computeReadProgress({ ...page, scrollY: 2000 }), 0.5);
    assert.equal(computeReadProgress({ ...page, scrollY: 4000 }), 1);
  });
  test("se limita a 0–1 (rebote elástico en iOS)", () => {
    assert.equal(computeReadProgress({ ...page, scrollY: -50 }), 0);
    assert.equal(computeReadProgress({ ...page, scrollY: 9999 }), 1);
  });
  test("capítulo más corto que la pantalla cuenta como leído", () => {
    assert.equal(computeReadProgress({ scrollY: 0, viewportHeight: 900, docHeight: 600 }), 1);
  });
  test("ida y vuelta fracción ↔ píxeles", () => {
    assert.equal(ratioToScrollY(0.5, page), 2000);
    assert.equal(ratioToScrollY(2, page), 4000);
    assert.equal(ratioToScrollY(0.5, { viewportHeight: 900, docHeight: 600 }), 0);
  });
});

describe("restaurar posición", () => {
  test("solo para el mismo capítulo y a mitad de lectura", () => {
    assert.equal(shouldRestorePosition({ index: 2, ratio: 0.4 }, 2), true);
    assert.equal(shouldRestorePosition({ index: 2, ratio: 0.4 }, 3), false);
    assert.equal(shouldRestorePosition({ index: 2, ratio: 0.01 }, 2), false);
    assert.equal(shouldRestorePosition({ index: 2, ratio: 0.99 }, 2), false);
    assert.equal(shouldRestorePosition(null, 0), false);
  });
});

describe("búsqueda en el índice", () => {
  const items = Array.from({ length: 120 }, (_, i) => ({ index: i, title: `Capítulo ${i + 1}` }));
  items[4].title = "La Traición del Dragón";

  test("sin búsqueda devuelve todo", () => {
    assert.equal(filterChapterIndex(items, "").length, 120);
    assert.equal(filterChapterIndex(items, "   ").length, 120);
  });
  test("ignora mayúsculas y acentos", () => {
    assert.deepEqual(filterChapterIndex(items, "traicion dragon").length, 0);
    assert.deepEqual(filterChapterIndex(items, "TRAICION").map((i) => i.index), [4]);
  });
  test("por número de capítulo (base 1)", () => {
    const r = filterChapterIndex(items, "5");
    assert.ok(r.some((i) => i.index === 4), "incluye el capítulo número 5 aunque su título no lo diga");
    assert.ok(r.some((i) => i.index === 14), "también coincide 'Capítulo 15' por texto");
  });
});
