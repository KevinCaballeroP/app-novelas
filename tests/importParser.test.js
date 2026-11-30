import { test, describe } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  analyzeImportFile,
  classifyHeading,
  numberFromTitle,
  countWords,
  looksTruncated,
} from "../lib/import/index.js";
import { spanishWordsToNumber, romanToNumber } from "../lib/import/headings.js";
import { analyzeExistingNumbering } from "../lib/import/checks.js";

const codes = (r) => r.issues.map((i) => i.code);
const has = (r, code) => codes(r).includes(code);
const words = (n, w = "palabra") => Array.from({ length: n }, () => w).join(" ") + ".";

describe("encabezados", () => {
  test("los tres estilos reales de la app y mayúsculas", () => {
    assert.deepEqual(classifyHeading("Capítulo 12 — El regreso"), { kind: "chapter", number: 12, title: "Capítulo 12 — El regreso", numberSource: "digits" });
    assert.equal(classifyHeading("Capítulo 2: La traición").number, 2);
    assert.equal(classifyHeading("CAPÍTULO 4: EL ECO DEL VACÍO").number, 4);
    assert.equal(classifyHeading("Capitulo 7. Sin tilde").number, 7);
    assert.equal(classifyHeading("Cap. 9 - Corto").number, 9);
    assert.equal(classifyHeading("Chapter 3: English").number, 3);
    assert.equal(classifyHeading("Capítulo 5").title, "Capítulo 5");
  });
  test("con #, negritas y cierre ##", () => {
    assert.equal(classifyHeading("## Capítulo 3 — El regreso").title, "Capítulo 3 — El regreso");
    assert.equal(classifyHeading("**Capítulo 3 — El regreso**").number, 3);
    assert.equal(classifyHeading("### __Capítulo 10__").number, 10);
    assert.equal(classifyHeading("# Capítulo 1 #").number, 1);
  });
  test("romanos y números en letras", () => {
    assert.equal(classifyHeading("Capítulo XII: Doce").number, 12);
    assert.equal(classifyHeading("Capítulo doce — La torre").number, 12);
    assert.equal(classifyHeading("Capítulo treinta y dos").number, 32);
    assert.equal(classifyHeading("Capítulo ciento cinco").number, 105);
    assert.equal(spanishWordsToNumber("veintitrés"), 23);
    assert.equal(spanishWordsToNumber("mesa"), null);
    assert.equal(romanToNumber("XLIV"), 44);
    assert.equal(romanToNumber("IIII"), null);
  });
  test("prólogos, epílogos y especiales", () => {
    assert.equal(classifyHeading("Prólogo").kind, "prologue");
    assert.equal(classifyHeading("## Prólogo — La noche de las campanas").kind, "prologue");
    assert.equal(classifyHeading("Prefacio").kind, "prologue");
    assert.equal(classifyHeading("Epílogo: Después").kind, "epilogue");
    assert.equal(classifyHeading("Interludio — Mientras tanto").kind, "interlude");
    assert.equal(classifyHeading("Capítulo especial: Navidad").kind, "special");
    assert.equal(classifyHeading("Extra: El día libre").kind, "special");
    assert.deepEqual(
      [classifyHeading("Capítulo 12.5 — Intermedio").kind, classifyHeading("Capítulo 12.5 — Intermedio").number],
      ["special", null]
    );
    assert.deepEqual([classifyHeading("Capítulo final").kind, classifyHeading("Capítulo final").number], ["chapter", null]);
  });
  test("no confunde narrativa ni diálogos con encabezados", () => {
    for (const l of [
      "Capítulo 3 fue el más difícil de escribir.",
      "—Capítulo 3: eso dijo él.",
      "El capítulo 4 de su vida empezó aquella noche.",
      "Capítulo uno fue un desastre",
      "Prologar la espera era inútil.",
      "",
    ]) {
      assert.equal(classifyHeading(l), null, l);
    }
  });
  test("número desde un título ya guardado", () => {
    assert.equal(numberFromTitle("Capítulo 47 — La caída"), 47);
    assert.equal(numberFromTitle("El Nuevo Horizonte"), null);
    assert.equal(numberFromTitle(undefined), null);
  });
});

describe("Markdown flexible (texto pegado de ChatGPT)", () => {
  const chat = [
    "Aquí tienes el capítulo que pediste:",
    "",
    "**Capítulo 1: El despertar**",
    "",
    "Kael abrió los ojos.  Dos espacios aquí.",
    "",
    "",
    "—¿Dónde estoy? —susurró.",
    "",
    "***",
    "",
    "La piedra cedió bajo sus dedos.",
    "",
    "---",
    "",
    "## Capítulo 2 — La traición",
    "El Consejo celebraba.",
    "",
    "¿Quieres que continúe con el capítulo 3?",
  ].join("\n");

  test("detecta capítulos, conserva el texto y señala lo que no es narrativa", () => {
    const r = analyzeImportFile(chat, { fileName: "chat.md" });
    assert.equal(r.format, "markdown-flexible");
    assert.equal(r.chapters.length, 2);
    assert.equal(r.chapters[0].title, "Capítulo 1: El despertar");
    assert.equal(
      r.chapters[0].content,
      "Kael abrió los ojos.  Dos espacios aquí.\n\n\n—¿Dónde estoy? —susurró.\n\n***\n\nLa piedra cedió bajo sus dedos.",
      "el texto se conserva exactamente (espacios dobles, líneas en blanco internas, ***)"
    );
    assert.ok(r.chapters[0].notes.some((n) => /separador/.test(n)), "el --- final se informa");
    assert.ok(has(r, "W_PREAMBLE"), "la frase inicial de ChatGPT queda fuera y se avisa");
    const filler = r.issues.find((i) => i.code === "W_FILLER");
    assert.ok(filler && filler.line === 19, "frase de relleno con su línea");
    assert.ok(r.chapters[1].content.includes("¿Quieres que continúe"), "la frase se señala pero NO se borra");
  });

  test("CRLF y BOM producen el mismo texto que LF", () => {
    const a = analyzeImportFile(chat, { fileName: "a.md" });
    const b = analyzeImportFile("﻿" + chat.replace(/\n/g, "\r\n"), { fileName: "b.md" });
    assert.deepEqual(b.chapters.map((c) => c.content), a.chapters.map((c) => c.content));
    assert.equal(b.normalized.hadBom, true);
    assert.equal(b.normalized.hadCr, true);
  });

  test("encabezados sin patrón de capítulo → error claro", () => {
    const r = analyzeImportFile("## El Nuevo Horizonte\nTexto.\n\n## El Camino\nMás texto.", { fileName: "x.md" });
    assert.equal(r.chapters.length, 0);
    assert.ok(has(r, "E_NO_CHAPTERS"));
  });

  test("un capítulo cuyo texto contiene ### o ## no de capítulo sigue entero", () => {
    const r = analyzeImportFile("## Capítulo 1 — A\nUno.\n\n### Una carta\nQuerido Kael.\n\n## Recuerdos\nAntes.\n\n## Capítulo 2 — B\nDos.", { fileName: "x.md" });
    assert.equal(r.chapters.length, 2);
    assert.ok(r.chapters[0].content.includes("### Una carta") && r.chapters[0].content.includes("## Recuerdos"));
  });
});

describe("Markdown estricto (formato app-novelas.temporada v1)", () => {
  const head = (extra = "") => `---\nformato: app-novelas.temporada\nversion: 1\nnovela: Noctis\ntemporada: 1\n${extra}---\n`;

  test("el ejemplo documentado se analiza sin errores", () => {
    const r = analyzeImportFile(fs.readFileSync("docs/ejemplos/temporada-ejemplo.md", "utf8"), { fileName: "t.md" });
    assert.equal(r.format, "markdown-v1");
    assert.equal(r.stats.errors, 0);
    assert.deepEqual(r.chapters.map((c) => [c.kind, c.number]), [["prologue", null], ["chapter", 1], ["chapter", 2]]);
    assert.ok(r.meta.synopsis.startsWith("Kael"));
    assert.equal(r.meta.season.declaredChapterCount, 3);
    const statuses = new Set(r.memory.items.map((i) => i.status));
    assert.deepEqual([...statuses].sort(), ["canon", "pending", "planned"]);
    assert.ok(r.chapters.every((c) => !c.content.includes("<!--")), "los marcadores no forman parte del texto");
  });

  test("marcador de fin ausente, equivocado y texto entre capítulos", () => {
    const md = head() + "## Capítulo 1 — A\nUno.\n<!-- fin: capitulo 2 -->\n¿Te gustó? Puedo seguir.\n## Capítulo 2 — B\nDos.\n";
    const r = analyzeImportFile(md, { fileName: "t.md" });
    assert.ok(has(r, "E_END_MARKER_MISMATCH"));
    assert.ok(has(r, "W_STRAY_TEXT"));
    assert.ok(r.issues.some((i) => i.code === "W_NO_END_MARKER" && i.chapterKey === "c2"));
  });

  test("recuento declarado distinto → error", () => {
    const md = head("capitulos_declarados: 3\n") + "## Capítulo 1 — A\nUno.\n<!-- fin: capitulo 1 -->\n## Capítulo 2 — B\nDos.\n<!-- fin: capitulo 2 -->\n";
    assert.ok(has(analyzeImportFile(md, { fileName: "t.md" }), "E_DECLARED_COUNT_MISMATCH"));
  });

  test("versión desconocida → error", () => {
    const md = head().replace("version: 1", "version: 2") + "## Capítulo 1\nUno.\n<!-- fin: capitulo 1 -->\n";
    assert.ok(has(analyzeImportFile(md, { fileName: "t.md" }), "E_VERSION"));
  });
});

describe("numeración: casos reales de la app", () => {
  const novelMd = (titles) => titles.map((t) => `## ${t}\n${words(400)}\n`).join("\n");

  test("salto 35 → 37 como en «El último acorde»: aviso, sin corregir nada", () => {
    const titles = Array.from({ length: 6 }, (_, i) => `Capítulo ${i < 3 ? 33 + i : 34 + i} — T${i}`); // 33,34,35,37,38,39
    const r = analyzeImportFile(novelMd(titles), { fileName: "x.md" });
    const gap = r.issues.find((i) => i.code === "W_GAP");
    assert.ok(gap && /36/.test(gap.message) && /error en el título/.test(gap.message));
    assert.equal(gap.level, "warning");
    assert.deepEqual(r.chapters.map((c) => c.title), titles, "los títulos no se renumeran");
  });

  test("«Capítulo 8» repetido como en «La sangre oculta de la noche» → error en ambos", () => {
    const r = analyzeImportFile(novelMd(["Capítulo 7 — A", "Capítulo 8 — B", "Capítulo 8 — C", "Capítulo 9 — D"]), { fileName: "x.md" });
    assert.equal(r.issues.filter((i) => i.code === "E_DUPLICATE_NUMBER").length, 2);
    assert.equal(r.chapters.length, 4, "no se fusionan ni se eliminan");
  });

  test("orden no ascendente y capítulo sin número", () => {
    const r = analyzeImportFile(novelMd(["Capítulo 2 — A", "Capítulo 1 — B", "Capítulo final — C"]), { fileName: "x.md" });
    assert.ok(has(r, "W_ORDER"));
    assert.ok(has(r, "W_NO_NUMBER"));
  });

  test("informe de la numeración existente (solo informativo)", () => {
    const existing = [
      ...Array.from({ length: 35 }, (_, i) => ({ index: i, title: `Capítulo ${i + 1} — X${i}` })),
      ...Array.from({ length: 3 }, (_, i) => ({ index: 35 + i, title: `Capítulo ${37 + i} — Y${i}` })),
      { index: 38, title: "El Nuevo Horizonte" },
    ];
    const ex = analyzeExistingNumbering(existing);
    const gap = ex.issues.find((i) => i.code === "I_EXISTING_GAP");
    assert.ok(gap && /36/.test(gap.message) && /error en el título/.test(gap.message));
    assert.ok(ex.issues.some((i) => i.code === "I_EXISTING_NO_NUMBER"));
    assert.equal(ex.lastNumber, 39);
    assert.ok(ex.issues.every((i) => i.level === "info"));
  });
});

describe("comparación con la novela elegida", () => {
  const existing = [
    { index: 0, title: "Capítulo 1 — Inicio", content: "Texto uno." },
    { index: 1, title: "Capítulo 2 — Medio", content: "Texto dos." },
  ];
  test("continuidad correcta: sin avisos de solapamiento", () => {
    const r = analyzeImportFile(`## Capítulo 3 — Nuevo\n${words(10)}\n`, { fileName: "x.md", existingChapters: existing });
    assert.equal(r.existing.nextExpected, 3);
    assert.ok(!has(r, "W_EXISTS_NUMBER") && !has(r, "W_CONTINUITY"));
  });
  test("número ya existente, texto idéntico y salto de continuidad", () => {
    const md = "## Capítulo 2 — Otra versión\nTexto dos.\n\n## Capítulo 5 — Lejos\nAlgo.\n";
    const r = analyzeImportFile(md, { fileName: "x.md", existingChapters: existing });
    assert.ok(r.issues.some((i) => i.code === "W_EXISTS_NUMBER" && /Medio/.test(i.message)));
    assert.ok(has(r, "W_DUPLICATE_EXISTING"));
    assert.ok(has(r, "W_GAP"));
  });
  test("salto respecto a lo publicado", () => {
    const r = analyzeImportFile(`## Capítulo 6 — X\nTexto.\n`, { fileName: "x.md", existingChapters: existing });
    assert.ok(r.issues.some((i) => i.code === "W_CONTINUITY" && /se esperaba el 3/.test(i.message)));
  });
});

describe("contenido posiblemente incompleto", () => {
  test("final sin cerrar la frase", () => {
    assert.equal(looksTruncated("Ella abrió la puerta y entonces"), true);
    assert.equal(looksTruncated("Fin de la escena."), false);
    assert.equal(looksTruncated("—No puede ser…"), false);
    assert.equal(looksTruncated("—¿Quién eres? —"), false);
    assert.equal(looksTruncated("Todo terminó.\n\n***"), false);
    assert.equal(looksTruncated("**Fin.**"), false);
  });
  test("capítulo corto (¿resumen?) y largo (¿dos capítulos?)", () => {
    const md = [1, 2, 3, 4].map((n) => `## Capítulo ${n}\n${words(n === 2 ? 40 : n === 4 ? 9000 : 1500)}\n`).join("\n");
    const r = analyzeImportFile(md, { fileName: "x.md" });
    assert.ok(r.issues.some((i) => i.code === "W_SHORT" && i.chapterKey === "c2"));
    assert.ok(r.issues.some((i) => i.code === "W_LONG" && i.chapterKey === "c4"));
  });
  test("marcas de texto omitido", () => {
    const r = analyzeImportFile("## Capítulo 1\nEmpieza bien.\n[continúa igual que en la versión anterior]\nY termina.\n", { fileName: "x.md" });
    assert.ok(has(r, "W_FILLER"));
  });
  test("recuento de palabras", () => {
    assert.equal(countWords("—¿Dónde estás? —preguntó Kael-Ren, el rey."), 6);
  });
});

describe("JSON v1", () => {
  const base = () => JSON.parse(fs.readFileSync("docs/ejemplos/temporada-ejemplo.json", "utf8"));

  test("el ejemplo documentado: sin errores, contenido exacto y memoria contada", () => {
    const raw = fs.readFileSync("docs/ejemplos/temporada-ejemplo.json", "utf8");
    const r = analyzeImportFile(raw, { fileName: "t.json" });
    assert.equal(r.format, "json-v1");
    assert.equal(r.stats.errors, 0);
    assert.equal(r.stats.warnings, 0);
    assert.equal(r.chapters[1].content, base().chapters[1].content);
    assert.deepEqual(r.memory.groups, { canon: 13, pending: 1, planned: 3 });
  });

  test("JSON roto indica línea y columna", () => {
    const r = analyzeImportFile('{\n  "format": "app-novelas.season",\n  "version": 1,\n  "chapters": [ { "title": "A", } ]\n}', { fileName: "t.json" });
    const e = r.issues[0];
    assert.equal(e.code, "E_JSON_INVALID");
    assert.equal(e.line, 4);
  });

  test("formato o versión desconocidos", () => {
    assert.equal(analyzeImportFile(JSON.stringify({ ...base(), format: "otro" }), { fileName: "t.json" }).issues[0].code, "E_FORMAT_UNKNOWN");
    assert.equal(analyzeImportFile(JSON.stringify({ ...base(), version: 2 }), { fileName: "t.json" }).issues[0].code, "E_VERSION");
  });

  test("errores por capítulo, seasonOrder, título/número y marcado incompleto", () => {
    const d = base();
    d.chapters[1].number = 5; // título dice 1
    d.chapters[2].complete = false;
    d.chapters[2].wordCount = 500;
    d.chapters.push({ kind: "raro", title: "", content: 3 });
    const r = analyzeImportFile(JSON.stringify(d), { fileName: "t.json" });
    for (const c of ["W_TITLE_NUMBER_MISMATCH", "W_MARKED_INCOMPLETE", "W_WORDCOUNT_MISMATCH", "E_SCHEMA", "E_DECLARED_COUNT_MISMATCH"]) assert.ok(has(r, c), c);
    const d2 = base();
    d2.chapters[2].seasonOrder = 1;
    assert.ok(has(analyzeImportFile(JSON.stringify(d2), { fileName: "t.json" }), "E_SEASON_ORDER"));
  });

  test("se ordena por seasonOrder y el contenido no se toca (\\r, espacios, rayas)", () => {
    const d = base();
    d.chapters.reverse();
    d.chapters[0].content = "  Línea con espacios  \r\n\r\n—Raya — y *cursiva*\t";
    const r = analyzeImportFile(JSON.stringify(d), { fileName: "t.json" });
    assert.deepEqual(r.chapters.map((c) => c.kind), ["prologue", "chapter", "chapter"]);
    assert.equal(r.chapters[2].content, "  Línea con espacios  \r\n\r\n—Raya — y *cursiva*\t");
  });

  test("detección de formato sin extensión", () => {
    assert.equal(analyzeImportFile(JSON.stringify(base()), { fileName: "sin-extension" }).format, "json-v1");
    assert.equal(analyzeImportFile("## Capítulo 1\nHola.", { fileName: "pegado" }).format, "markdown-flexible");
  });
});

describe("rendimiento y límites", () => {
  test("200 capítulos de ~3.000 palabras en menos de 3 s", () => {
    const md = Array.from({ length: 200 }, (_, i) => `## Capítulo ${i + 1} — Título ${i + 1}\n\n${words(3000, "texto")}\n`).join("\n");
    const t0 = Date.now();
    const r = analyzeImportFile(md, { fileName: "grande.md" });
    const ms = Date.now() - t0;
    assert.equal(r.chapters.length, 200);
    assert.equal(r.stats.errors, 0);
    assert.ok(ms < 3000, `${ms} ms`);
  });
  test("archivo demasiado grande → error sin analizar", () => {
    const r = analyzeImportFile("x".repeat(30 * 1024 * 1024 + 1), { fileName: "x.md" });
    assert.equal(r.issues[0].code, "E_TOO_LARGE");
  });
});

describe("plantillas e instrucciones para ChatGPT", () => {
  test("coinciden con docs/ejemplos y se analizan sin errores", async () => {
    const t = await import("../lib/import/templates.js");
    const md = fs.readFileSync("docs/ejemplos/temporada-ejemplo.md", "utf8").replace(/\r\n/g, "\n");
    const js = fs.readFileSync("docs/ejemplos/temporada-ejemplo.json", "utf8").replace(/\r\n/g, "\n");
    assert.equal(t.MARKDOWN_TEMPLATE, md);
    assert.equal(t.JSON_TEMPLATE, js);
    assert.equal(analyzeImportFile(t.MARKDOWN_TEMPLATE, { fileName: "t.md" }).stats.errors, 0);
    assert.equal(analyzeImportFile(t.JSON_TEMPLATE, { fileName: "t.json" }).stats.errors, 0);
    assert.match(t.CHATGPT_INSTRUCTIONS, /<!-- falta: capitulo N -->/);
    assert.match(t.CHATGPT_INSTRUCTIONS, /NO lo inventes ni lo resumas/);
  });

  test("<!-- falta: capitulo N --> se avisa y no se convierte en capítulo", () => {
    const r = analyzeImportFile("## Capítulo 1\nUno.\n<!-- fin: capitulo 1 -->\n<!-- falta: capitulo 2 -->\n## Capítulo 3\nTres.\n<!-- fin: capitulo 3 -->\n", { fileName: "x.md" });
    assert.deepEqual(r.chapters.map((c) => c.number), [1, 3]);
    assert.ok(r.issues.some((i) => i.code === "W_DECLARED_MISSING" && i.line === 4));
  });
});

describe("archivo de demostración con problemas reales", () => {
  test("detecta los 7 elementos y todos los problemas, sin alterar el texto", () => {
    const raw = fs.readFileSync("docs/ejemplos/chat-pegado-con-problemas.md", "utf8");
    const r = analyzeImportFile(raw, {
      fileName: "chat.md",
      existingChapters: [5, 6, 7].map((n, index) => ({ index, title: `Capítulo ${n} — X`, content: `Texto ${n}.` })),
    });
    assert.deepEqual(r.chapters.map((c) => [c.kind, c.number]), [
      ["prologue", null], ["chapter", 7], ["chapter", 8], ["chapter", 8], ["chapter", 10], ["chapter", 12], ["epilogue", null],
    ]);
    for (const code of ["W_PREAMBLE", "E_DUPLICATE_NUMBER", "W_GAP", "W_TRUNCATED", "W_FILLER", "W_DECLARED_MISSING", "W_EXISTS_NUMBER", "I_NUMBER_CONVERTED", "I_SEPARATORS"]) {
      assert.ok(r.issues.some((i) => i.code === code), code);
    }
    const norm = raw.replace(/\r\n/g, "\n");
    for (const c of r.chapters) assert.ok(norm.includes(c.content), `texto literal de ${c.title}`);
    assert.ok(!r.issues.some((i) => i.code === "W_SHORT"), "sin falsos avisos de capítulo corto");
  });
});

describe("comentario final de ChatGPT tras el separador", () => {
  test("no se importa como texto del último capítulo y se avisa", () => {
    const md = "Aquí tienes la temporada:\n\n**Capítulo 1 — A**\n\nTexto uno.\n\n---\n\n**Capítulo 2 — B**\n\nTexto dos.\n\n**CONTINUARÁ...**\n\n---\n\n¿Quieres que prepare también el resumen de la temporada para continuar en un nuevo chat?\n";
    const r = analyzeImportFile(md, { fileName: "x.md" });
    assert.equal(r.chapters[1].content, "Texto dos.\n\n**CONTINUARÁ...**");
    assert.ok(r.issues.some((i) => i.code === "W_STRAY_TEXT" && /resumen de la temporada/.test(i.message)));
  });
  test("si la pregunta NO va tras un separador, se queda en el texto y se avisa como relleno", () => {
    const r = analyzeImportFile("## Capítulo 1\nTexto.\n¿Te gustaría que escriba el siguiente capítulo?\n", { fileName: "x.md" });
    assert.ok(r.chapters[0].content.includes("¿Te gustaría"));
    assert.ok(r.issues.some((i) => i.code === "W_FILLER"));
  });
  test("una pregunta narrativa tras un separador de escena NO se aparta", () => {
    const r = analyzeImportFile("## Capítulo 1\nTexto.\n\n---\n\n¿Quieres que te cuente un secreto? —dijo Liria.\n", { fileName: "x.md" });
    assert.ok(r.chapters[0].content.includes("un secreto"));
  });
});
