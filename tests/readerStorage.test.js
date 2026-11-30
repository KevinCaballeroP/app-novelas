import { test, describe } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import {
  DEFAULT_PREFS,
  PREFS_KEY,
  progressKey,
  sanitizePrefs,
  loadPrefs,
  savePrefs,
  loadProgress,
  saveProgress,
  applyPrefsToDocument,
  buildBootScript,
} from "../lib/readerStorage.js";

function memoryStorage(initial = {}) {
  const m = new Map(Object.entries(initial));
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
    dump: () => Object.fromEntries(m),
  };
}

const throwingStorage = {
  getItem() {
    throw new Error("SecurityError");
  },
  setItem() {
    throw new Error("QuotaExceededError");
  },
};

function fakeDocument() {
  const attrs = {};
  const style = {};
  return {
    documentElement: {
      setAttribute: (k, v) => (attrs[k] = String(v)),
      style: { setProperty: (k, v) => (style[k] = v) },
    },
    attrs,
    style,
  };
}

describe("preferencias", () => {
  test("valores por defecto si no hay nada guardado", () => {
    assert.deepEqual(loadPrefs(memoryStorage()), DEFAULT_PREFS);
    assert.deepEqual(loadPrefs(null), DEFAULT_PREFS);
  });

  test("guardar y leer", () => {
    const s = memoryStorage();
    const p = { fontSize: 22, lineHeight: 1.9, width: "wide", theme: "light", sidebarOpen: false };
    assert.equal(savePrefs(p, s), true);
    assert.deepEqual(loadPrefs(s), p);
  });

  test("limita valores fuera de rango y descarta basura", () => {
    assert.deepEqual(
      sanitizePrefs({ fontSize: 99, lineHeight: 0.2, width: "gigante", theme: "rosa", sidebarOpen: "si" }),
      { fontSize: 28, lineHeight: 1.3, width: "medium", theme: "dark", sidebarOpen: true }
    );
    assert.equal(sanitizePrefs({ lineHeight: 1.7 - 0.1 }).lineHeight, 1.6);
    assert.equal(sanitizePrefs({ fontSize: NaN }).fontSize, 18);
    assert.equal(sanitizePrefs({ width: "__proto__" }).width, "medium");
  });

  test("JSON corrupto o almacenamiento que lanza errores no rompe el lector", () => {
    assert.deepEqual(loadPrefs(memoryStorage({ [PREFS_KEY]: "{no json" })), DEFAULT_PREFS);
    assert.deepEqual(loadPrefs(throwingStorage), DEFAULT_PREFS);
    assert.equal(savePrefs(DEFAULT_PREFS, throwingStorage), false);
  });

  test("se aplican como atributos y variables CSS en <html>", () => {
    const doc = fakeDocument();
    applyPrefsToDocument({ fontSize: 20, lineHeight: 1.5, width: "narrow", theme: "light", sidebarOpen: false }, doc);
    assert.deepEqual(doc.attrs, { "data-reader-theme": "light", "data-reader-sidebar": "closed" });
    assert.deepEqual(doc.style, { "--rd-font-size": "20px", "--rd-line-height": "1.5", "--rd-width": "620px" });
  });
});

describe("progreso por novela", () => {
  test("se guarda por separado para cada novela", () => {
    const s = memoryStorage();
    saveProgress("A", { index: 3, ratio: 0.5, title: "Tres" }, s);
    saveProgress("B", { index: 9, ratio: 0.1, title: "Nueve" }, s);
    assert.equal(loadProgress("A", s).index, 3);
    assert.equal(loadProgress("B", s).index, 9);
    assert.ok(s.dump()[progressKey("A")]);
    assert.ok(loadProgress("A", s).updatedAt > 0);
  });

  test("datos inválidos se ignoran", () => {
    const s = memoryStorage({
      [progressKey("X")]: JSON.stringify({ index: -1, ratio: 0.5 }),
      [progressKey("Y")]: JSON.stringify({ index: 2, ratio: 7 }),
      [progressKey("Z")]: "no json",
    });
    assert.equal(loadProgress("X", s), null);
    assert.equal(loadProgress("Y", s).ratio, 1);
    assert.equal(loadProgress("Z", s), null);
    assert.equal(loadProgress("nada", s), null);
    assert.equal(saveProgress("X", { index: "a" }, s), false);
  });

  test("sin almacenamiento disponible no lanza", () => {
    assert.equal(loadProgress("A", throwingStorage), null);
    assert.equal(saveProgress("A", { index: 0, ratio: 0 }, throwingStorage), false);
  });
});

describe("script de arranque (antes de hidratar)", () => {
  function runBoot(stored) {
    const doc = fakeDocument();
    const ctx = {
      localStorage: memoryStorage(stored === undefined ? {} : { [PREFS_KEY]: stored }),
      document: doc,
    };
    vm.runInNewContext(buildBootScript(), ctx);
    return doc;
  }

  test("aplica las preferencias guardadas", () => {
    const doc = runBoot(JSON.stringify({ fontSize: 24, lineHeight: 2, width: "wide", theme: "light", sidebarOpen: false }));
    assert.deepEqual(doc.attrs, { "data-reader-theme": "light", "data-reader-sidebar": "closed" });
    assert.deepEqual(doc.style, { "--rd-font-size": "24px", "--rd-line-height": "2", "--rd-width": "960px" });
  });

  test("sin datos usa tema oscuro e índice abierto", () => {
    const doc = runBoot(undefined);
    assert.deepEqual(doc.attrs, { "data-reader-theme": "dark", "data-reader-sidebar": "open" });
    assert.deepEqual(doc.style, {});
  });

  test("limita valores y tolera JSON corrupto", () => {
    assert.equal(runBoot(JSON.stringify({ fontSize: 500 })).style["--rd-font-size"], "28px");
    assert.doesNotThrow(() => runBoot("{roto"));
    assert.doesNotThrow(() => runBoot("null"));
  });
});
