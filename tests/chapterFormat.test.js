import { test, describe } from "node:test";
import assert from "node:assert/strict";
import {
  parseChapterContent,
  parseInline,
  inlineToText,
} from "../lib/chapterFormat.js";

const types = (blocks) => blocks.map((b) => b.type);
const texts = (blocks) => blocks.map((b) => b.text);

describe("saltos de línea", () => {
  const expected = ["Primer párrafo.", "Segundo párrafo.", "Tercer párrafo."];

  for (const [name, sep] of [
    ["un salto", "\n"],
    ["dos saltos", "\n\n"],
    ["tres saltos", "\n\n\n"],
    ["seis saltos", "\n\n\n\n\n\n"],
    ["CRLF doble", "\r\n\r\n"],
    ["CR antiguo", "\r\r"],
    ["líneas con espacios", "\n   \n\t\n"],
    ["espacio de no separación", "\n \n"],
    ["espacio de ancho cero", "\n​\n"],
  ]) {
    test(`${name} separa párrafos sin bloques vacíos`, () => {
      const blocks = parseChapterContent(expected.join(sep));
      assert.deepEqual(texts(blocks), expected);
      assert.deepEqual(types(blocks), ["paragraph", "paragraph", "paragraph"]);
    });
  }

  test("saltos al inicio y al final se ignoran", () => {
    const blocks = parseChapterContent("\n\n\nHola.\n\n\n\n");
    assert.deepEqual(texts(blocks), ["Hola."]);
  });

  test("nunca une líneas distintas en un mismo párrafo", () => {
    const blocks = parseChapterContent("Línea uno\nLínea dos");
    assert.equal(blocks.length, 2);
  });

  test("contenido vacío o no textual", () => {
    assert.deepEqual(parseChapterContent(""), []);
    assert.deepEqual(parseChapterContent("\n\n\n"), []);
    assert.deepEqual(parseChapterContent(undefined), []);
    assert.deepEqual(parseChapterContent(null), []);
    assert.deepEqual(parseChapterContent(42), []);
  });

  test("conserva el texto exacto de cada línea (salvo espacios en los bordes)", () => {
    const original = "  Él dijo:   «hola»   ";
    const [b] = parseChapterContent(original);
    assert.equal(b.text, "Él dijo:   «hola»");
  });
});

describe("diálogos", () => {
  for (const line of [
    "—¿Quién eres? —preguntó Eren.",
    "— No lo sé.",
    "–Raya corta.",
    "«Esto no es un juego».",
    "“Comillas tipográficas”.",
    '"Comillas rectas".',
    "-Guion simple con mayúscula.",
    "- ¡Cuidado!",
    "**—Diálogo en negrita.**",
    "*—Pensamiento en cursiva.*",
  ]) {
    test(`detecta diálogo: ${line}`, () => {
      const [b] = parseChapterContent(line);
      assert.equal(b.type, "dialogue");
      assert.equal(b.text, line);
    });
  }

  test("la narración no se marca como diálogo", () => {
    for (const line of ["Eren abrió los ojos.", "-5 puntos de vida.", "El 'jugador' llegó."]) {
      assert.equal(parseChapterContent(line)[0].type, "paragraph", line);
    }
  });

  test("diálogos consecutivos siguen separados", () => {
    const blocks = parseChapterContent("—Hola.\n—Adiós.\n\n\n—¿Ya?");
    assert.deepEqual(types(blocks), ["dialogue", "dialogue", "dialogue"]);
  });
});

describe("separadores de escena", () => {
  for (const sep of ["***", "* * *", "---", "___", "⁂", "◇◇◇", "~~~", "###", "• • •", "=====", "*****"]) {
    test(`conserva el separador ${sep}`, () => {
      const blocks = parseChapterContent(`Antes.\n\n${sep}\n\nDespués.`);
      assert.deepEqual(types(blocks), ["paragraph", "scene-break", "paragraph"]);
      assert.equal(blocks[1].text, sep);
    });
  }
});

describe("encabezados", () => {
  test("encabezados Markdown", () => {
    const blocks = parseChapterContent("# Título\n## Capítulo 1 — El despertar\n### Sub ###");
    assert.deepEqual(
      blocks.map((b) => [b.type, b.level, b.text]),
      [
        ["heading", 1, "Título"],
        ["heading", 2, "Capítulo 1 — El despertar"],
        ["heading", 3, "Sub"],
      ]
    );
  });

  test("líneas 'Capítulo N' se conservan como encabezado", () => {
    for (const line of ["Capítulo 2: La traición", "CAPÍTULO 10 — Fin", "**Capítulo 3 — El regreso**", "Chapter IV"]) {
      const [b] = parseChapterContent(line);
      assert.equal(b.type, "heading", line);
      assert.equal(b.text, line);
    }
  });

  test("una frase larga que empieza con 'Capítulo' sigue siendo párrafo", () => {
    const line = "Capítulo 3 " + "de la historia que ".repeat(10);
    assert.equal(parseChapterContent(line)[0].type, "paragraph");
  });

  test("#hashtag sin espacio no es encabezado", () => {
    assert.equal(parseChapterContent("#hashtag")[0].type, "paragraph");
  });
});

describe("citas", () => {
  test("> se muestra como cita, p.ej. mensajes del sistema", () => {
    const [b] = parseChapterContent("> [Sistema] Has subido de nivel.");
    assert.equal(b.type, "quote");
    assert.equal(b.text, "[Sistema] Has subido de nivel.");
  });
});

describe("Markdown en línea", () => {
  test("negrita y cursiva", () => {
    assert.deepEqual(parseInline("a **b** c *d* e"), [
      "a ",
      { type: "strong", children: ["b"] },
      " c ",
      { type: "em", children: ["d"] },
      " e",
    ]);
  });

  test("negrita con cursiva anidada y triple asterisco", () => {
    assert.deepEqual(parseInline("**x *y* z**"), [
      { type: "strong", children: ["x ", { type: "em", children: ["y"] }, " z"] },
    ]);
    assert.deepEqual(parseInline("***ok***"), [
      { type: "strong", children: [{ type: "em", children: ["ok"] }] },
    ]);
  });

  test("guiones bajos solo en límites de palabra", () => {
    assert.deepEqual(parseInline("nombre_de_usuario"), ["nombre_de_usuario"]);
    assert.deepEqual(parseInline("un _énfasis_ aquí"), [
      "un ",
      { type: "em", children: ["énfasis"] },
      " aquí",
    ]);
    assert.deepEqual(parseInline("__fuerte__"), [{ type: "strong", children: ["fuerte"] }]);
  });

  test("asteriscos sueltos o con espacios quedan literales", () => {
    for (const s of ["2 * 3 = 6", "a ** b", "* nota", "**sin cerrar", "5*"]) {
      assert.equal(inlineToText(parseInline(s)), s, s);
    }
  });

  test("nunca pierde texto", () => {
    const s = "—¡**Alto**! —gritó *Eren*, con _furia_ y __rabia__.";
    assert.equal(
      inlineToText(parseInline(s)),
      "—¡Alto! —gritó Eren, con furia y rabia."
    );
  });

  test("HTML se mantiene como texto (sin interpretar)", () => {
    const s = '<img src=x onerror="alert(1)"> **<b>x</b>**';
    const out = parseInline(s);
    assert.equal(out[0], '<img src=x onerror="alert(1)"> ');
    assert.deepEqual(out[1], { type: "strong", children: ["<b>x</b>"] });
  });
});

describe("capítulo realista de ChatGPT", () => {
  test("estructura completa", () => {
    const content = [
      "## Capítulo 1 — El despertar",
      "",
      "",
      "Eren abrió los ojos.",
      "",
      "—¿Dónde estoy? —murmuró.",
      "",
      "",
      "",
      "> **[Sistema]** Bienvenido a *Eclipse Online*.",
      "",
      "---",
      "",
      "La ciudad ardía.",
    ].join("\n");
    assert.deepEqual(types(parseChapterContent(content)), [
      "heading",
      "paragraph",
      "dialogue",
      "quote",
      "scene-break",
      "paragraph",
    ]);
  });
});
