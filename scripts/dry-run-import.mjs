// Prueba en seco de una importación REAL contra la BASE DE PRUEBAS (nunca producción).
//
//   1) docker start app-novelas-mongo-test   (o la base de pruebas que configuraste)
//   2) npm run dev:test                       (servidor en http://localhost:3100)
//   3) node scripts/dry-run-import.mjs <archivo.md|.json|.txt> [--existing N] [--keep]
//
// Crea un usuario y una novela FICTICIOS en la base de pruebas. Con --existing N,
// la novela empieza con los N primeros capítulos del archivo (para comprobar que
// los duplicados no se importan). Después importa como borrador, verifica,
// publica, lee y navega todo, y comprueba el guardado del admin.
// Al terminar borra todo, salvo con --keep (para revisarlo en el navegador).

import fs from "node:fs";
import path from "node:path";
import { createHash, randomBytes } from "node:crypto";
import mongoose from "mongoose";
import { connectTarget } from "./lib/db.mjs";
import { analyzeImportFile } from "../lib/import/index.js";
import { CHAPTER_BLOCKING } from "../lib/import/plan.js";
import User from "../models/User.js";
import Session from "../models/Session.js";
import SecurityEvent from "../models/SecurityEvent.js";
import LoginAttempt from "../models/LoginAttempt.js";
import ImportRecord from "../models/ImportRecord.js";
import { Novel } from "../models/Novel.js";

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith("--") && !/^\d+$/.test(a));
const existingN = Number(args[args.indexOf("--existing") + 1]) || 0;
const keep = args.includes("--keep");
const BASE = "http://localhost:3100";
if (!file) {
  console.error("Uso: node scripts/dry-run-import.mjs <archivo> [--existing N] [--keep]");
  process.exit(1);
}

let checks = 0;
let failures = 0;
const check = (cond, msg) => {
  checks++;
  if (!cond) failures++;
  console.log(`  ${cond ? "✔" : "✖"} ${msg}`);
};
const sha = (t) => createHash("sha256").update(t, "utf8").digest("hex");
const RUN = randomBytes(4).toString("hex");
const user = { username: `dryrun-${RUN}@example.test`, password: `Pw-${randomBytes(9).toString("base64url")}` };

const text = fs.readFileSync(file, "utf8");
const fileName = path.basename(file);
const local = analyzeImportFile(text, { fileName });
console.log(`\nArchivo: ${fileName} · ${(Buffer.byteLength(text) / 1024).toFixed(0)} KB · formato ${local.format}`);
console.log(`Detectados: ${local.stats.chapters} (${Object.entries(local.stats.byKind).map(([k, n]) => `${n} ${k}`).join(", ")}) · numeración ${local.stats.firstNumber}–${local.stats.lastNumber} · ${local.stats.words} palabras`);
for (const i of local.issues.filter((x) => x.level !== "info")) console.log(`  ${i.level === "error" ? "✖" : "⚠"} ${i.message}`);

const conn = await connectTarget("test", { write: true });
const db = mongoose.connection.db;
let novelId = null;
try {
  for (const M of [Session, LoginAttempt, SecurityEvent, ImportRecord]) {
    await M.createCollection().catch((e) => {
      if (e?.codeName !== "NamespaceExists") throw e;
    });
    await M.createIndexes();
  }
  const bcrypt = (await import("bcryptjs")).default;
  await User.create({ username: user.username, password: await bcrypt.hash(user.password, 10), displayName: "Prueba en seco" });
  const seed = local.chapters.slice(0, existingN).map((c) => ({ _id: new mongoose.Types.ObjectId(), title: c.title, content: c.content }));
  const now = new Date();
  ({ insertedId: novelId } = await db.collection("novels").insertOne({
    title: `Prueba en seco ${RUN}`, description: "Novela ficticia de la base de pruebas", author: user.username, genres: [], chapters: seed, createdAt: now, updatedAt: now,
  }));
  const id = String(novelId);
  console.log(`\nNovela ficticia creada en la base de pruebas con ${seed.length} capítulo(s) previos.`);

  const loginRes = await fetch(`${BASE}/api/login`, { method: "POST", headers: { Origin: BASE, "Content-Type": "application/json" }, body: JSON.stringify(user) });
  const cookie = (loginRes.headers.get("set-cookie") || "").split(";")[0];
  check(loginRes.status === 200, "login de la cuenta ficticia");
  const api = async (method, p, body) => {
    const r = await fetch(BASE + p, { method, headers: { Origin: BASE, Cookie: cookie, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, json: await r.json().catch(() => null), text: "" };
  };
  const pub = async (p) => {
    const r = await fetch(BASE + p);
    return { status: r.status, json: await r.json().catch(() => null) };
  };

  // Selección igual que la pantalla: sin conflictos; de dos números iguales, el primero.
  const existing = seed.map((c, index) => ({ index, title: c.title, content: c.content }));
  const analysis = analyzeImportFile(text, { fileName, existingChapters: existing });
  const blocked = new Set(analysis.issues.filter((i) => i.chapterKey && CHAPTER_BLOCKING.has(i.code)).map((i) => i.chapterKey));
  const nums = new Set();
  const selected = analysis.chapters.filter((c) => {
    if (blocked.has(c.key)) return false;
    if (c.kind === "chapter" && c.number !== null) {
      if (nums.has(c.number)) return false;
      nums.add(c.number);
    }
    return true;
  });
  console.log(`\nSeleccionados para importar: ${selected.length} · descartados por duplicado o conflicto: ${analysis.chapters.length - selected.length}`);

  console.log("\nImportación como borrador");
  const version = (await Novel.findById(novelId).select("updatedAt").lean()).updatedAt;
  const imp = await api("POST", `/api/admin/novels/${id}/imports`, {
    importId: randomBytes(12).toString("hex"),
    expectedUpdatedAt: version.toISOString(),
    fileName,
    text,
    selectedKeys: selected.map((c) => c.key),
    publish: false,
    acknowledgeWarnings: true,
  });
  check(imp.status === 201, `respuesta ${imp.status}${imp.json?.error ? " · " + imp.json.error : ""}`);
  const doc = await Novel.findById(novelId).lean();
  const added = doc.chapters.slice(seed.length);
  check(added.length === selected.length, `se añadieron ${added.length} de ${selected.length} capítulos seleccionados`);
  check(local.stats.chapters === analysis.chapters.length, `el servidor detectó los mismos ${local.stats.chapters} capítulos que el navegador`);
  check(added.every((c, i) => c.content === selected[i].content && c.title === selected[i].title), "texto y título de cada capítulo idénticos al archivo");
  const norm = text.replace(/^﻿/, "").replace(/\r\n?/g, "\n");
  check(local.format === "json-v1" || added.every((c) => norm.includes(c.content)), "cada texto guardado aparece literalmente en el archivo (no se perdió ni añadió nada)");
  check(added.every((c) => c.contentHash === sha(c.content) && c.status === "draft"), "huellas correctas y todos en borrador");
  check(doc.chapters.slice(0, seed.length).every((c, i) => c.content === seed[i].content && c.status === undefined), "los capítulos previos siguen intactos");

  console.log("\nDuplicados");
  if (existingN) {
    const dupKeys = analysis.chapters.slice(0, existingN).map((c) => c.key);
    const dup = await api("POST", `/api/admin/novels/${id}/imports`, {
      importId: randomBytes(12).toString("hex"), expectedUpdatedAt: doc.updatedAt.toISOString(), fileName, text, selectedKeys: dupKeys, acknowledgeWarnings: true,
    });
    check(dup.status === 422, `forzar los ${existingN} capítulos ya existentes → ${dup.status} (rechazado)`);
  }
  const again = analyzeImportFile(text, { fileName, existingChapters: doc.chapters.map((c, index) => ({ index, title: c.title, content: c.content })) });
  const stillImportable = again.chapters.filter((c) => !again.issues.some((i) => i.chapterKey === c.key && CHAPTER_BLOCKING.has(i.code)));
  check(stillImportable.length === 0, `volver a subir el mismo archivo: ${stillImportable.length} capítulos importables (todo detectado como duplicado)`);

  console.log("\nBorradores ocultos");
  const idx0 = await pub(`/api/novels/${id}/chapters`);
  check(idx0.json.total === seed.length, `índice público: ${idx0.json.total} capítulos (los ${added.length} borradores no aparecen)`);
  if (added.length) check((await pub(`/api/novels/${id}/chapters/${seed.length}`)).status === 404, "abrir un borrador por URL → 404");

  console.log("\nPublicar, leer y navegar");
  const pubRes = await api("POST", `/api/admin/novels/${id}/publish`, { chapterIds: added.map((c) => String(c._id)) });
  check(pubRes.status === 200 && pubRes.json.published === added.length, `publicados ${pubRes.json?.published}`);
  const idx = (await pub(`/api/novels/${id}/chapters`)).json;
  check(idx.total === doc.chapters.length, `índice público: ${idx.total} capítulos`);
  let cur = idx.chapters[0]?.index;
  let steps = 0;
  let allEqual = true;
  const finalDoc = await Novel.findById(novelId).lean();
  while (cur !== undefined && cur !== null && steps <= idx.total) {
    const r = (await pub(`/api/novels/${id}/chapters/${cur}`)).json;
    if (r.chapter.content !== finalDoc.chapters[cur].content || r.position !== steps + 1) allEqual = false;
    steps++;
    cur = r.next?.index ?? null;
  }
  check(steps === idx.total, `navegando con «siguiente» se recorren los ${steps} capítulos en orden`);
  check(allEqual, "cada capítulo leído tiene su texto exacto y su posición correcta");
  const lastIdx = idx.chapters[idx.chapters.length - 1].index;
  check((await fetch(`${BASE}/novel/${id}/${lastIdx}`)).status === 200, "la página del lector del último capítulo responde");

  console.log("\nGuardado normal del admin");
  const admin = (await api("GET", "/api/admin/content")).json.novels.find((n) => n._id === id);
  const save = await api("PUT", `/api/novels/${id}`, {
    title: admin.title, description: admin.description, chapters: admin.chapters.map((c) => ({ _id: c._id, title: c.title, content: c.content })), expectedUpdatedAt: admin.updatedAt,
  });
  const afterSave = await Novel.findById(novelId).lean();
  check(save.status === 200, "guardar la novela desde el admin → 200");
  check(afterSave.chapters.every((c, i) => String(c.importId ?? "") === String(finalDoc.chapters[i].importId ?? "") && (c.number ?? null) === (finalDoc.chapters[i].number ?? null) && (c.status ?? null) === (finalDoc.chapters[i].status ?? null) && c.content === finalDoc.chapters[i].content), "el guardado conserva estado, número, importación y texto de todos los capítulos");

  if (keep) {
    console.log(`\n--keep: datos conservados en la base de pruebas.\n  Usuario: ${user.username}\n  Contraseña: (generada; vuelve a ejecutar sin --keep para borrarlo todo)\n  Novela: ${BASE}/novel/${id}`);
  }
} finally {
  if (!keep) {
    if (novelId) await db.collection("novels").deleteOne({ _id: novelId });
    await ImportRecord.deleteMany({ author: user.username });
    await Session.deleteMany({ username: user.username });
    await SecurityEvent.deleteMany({ username: user.username });
    await LoginAttempt.deleteMany({});
    await User.deleteMany({ username: user.username });
    const left = await db.collection("novels").countDocuments({ title: { $regex: RUN } });
    check(left === 0, "limpieza de la base de pruebas");
  }
  await conn.disconnect();
}
console.log(`\n${checks - failures}/${checks} comprobaciones correctas`);
process.exit(failures ? 1 : 0);
