// Pruebas de integración de la IMPORTACIÓN (M1), solo contra la base de pruebas
// (MONGODB_URI_TEST de .env.test). Nunca contra producción.
//
//   1) npm run dev:test                (servidor en http://localhost:3100 con la base de pruebas)
//   2) npm run test:integration-import (en otra terminal)
//
// Crea usuarios y novelas sintéticos, importa 1, 10, 30 y 50 capítulos, prueba
// duplicados, avisos, borradores, publicación, navegación, guardado del admin,
// deshacer y límite de tamaño, y al terminar borra todo lo que creó.

import { createHash, randomBytes } from "node:crypto";
import mongoose from "mongoose";
import { connectTarget } from "./lib/db.mjs";
import User from "../models/User.js";
import Session from "../models/Session.js";
import LoginAttempt from "../models/LoginAttempt.js";
import SecurityEvent from "../models/SecurityEvent.js";
import ImportRecord from "../models/ImportRecord.js";
import { Novel } from "../models/Novel.js";

const BASE = (process.argv.find((a) => a.startsWith("http")) || "http://localhost:3100").replace(/\/$/, "");
const ORIGIN = new URL(BASE).origin;
const RUN = randomBytes(4).toString("hex");
const A = { username: `imp-a-${RUN}@example.test`, password: `Pw-${randomBytes(9).toString("base64url")}` };
const B = { username: `imp-b-${RUN}@example.test`, password: `Pw-${randomBytes(9).toString("base64url")}` };
const sha = (t) => createHash("sha256").update(t, "utf8").digest("hex");
const newId = () => randomBytes(12).toString("hex");
let checks = 0;
let failures = 0;
const check = (cond, msg) => {
  checks++;
  if (!cond) {
    failures++;
    console.error("  ✖", msg);
  } else console.log("  ✔", msg);
};

async function http(method, path, { cookie, body, origin = ORIGIN } = {}) {
  const headers = { "x-forwarded-for": "198.51.100.77" };
  if (origin) headers.Origin = origin;
  if (cookie) headers.Cookie = cookie;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const res = await fetch(BASE + path, { method, headers, redirect: "manual", body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {}
  return { status: res.status, json, text };
}
const login = async (u) => {
  const r = await fetch(BASE + "/api/login", { method: "POST", headers: { Origin: ORIGIN, "Content-Type": "application/json", "x-forwarded-for": "198.51.100.77" }, body: JSON.stringify(u) });
  return (r.headers.get("set-cookie") || "").split(";")[0];
};

// Texto de capítulo realista y distinto en cada caso (≈ 2.000 palabras)
const prose = (n, tag) =>
  Array.from({ length: 40 }, (_, p) => `${p % 3 === 0 ? "—" : ""}Párrafo ${p + 1} del capítulo ${n} (${tag}): ` + "la niebla cubría la ciudad y nadie recordaba su nombre ".repeat(5).trim() + ".").join("\n\n");
const mdFile = (nums, tag, extra = "") => nums.map((n) => `## Capítulo ${n} — Título ${n}\n\n${prose(n, tag)}\n`).join("\n") + extra;
const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
const keysOf = (n) => Array.from({ length: n }, (_, i) => `c${i + 1}`);

const mongooseConn = await connectTarget("test", { write: true });
const createdNovels = [];

try {
  for (const M of [Session, LoginAttempt, SecurityEvent, ImportRecord]) {
    await M.createCollection().catch((e) => {
      if (e?.codeName !== "NamespaceExists") throw e;
    });
    await M.createIndexes();
  }
  const bcrypt = (await import("bcryptjs")).default;
  await User.create({ username: A.username, password: await bcrypt.hash(A.password, 10) });
  await User.create({ username: B.username, password: await bcrypt.hash(B.password, 10) });

  // Novela "existente" con 3 capítulos antiguos (sin campos nuevos, como en producción)
  const legacy = [1, 2, 3].map((n) => ({ _id: new mongoose.Types.ObjectId(), title: `Capítulo ${n} — Antiguo ${n}`, content: `  Texto antiguo ${n}.\n\n—Diálogo ${n} —dijo.\n\n***\n\nFinal ${n}.  ` }));
  const now = new Date();
  const { insertedId: novelId } = await mongoose.connection.db.collection("novels").insertOne({
    title: `IMP ${RUN}`, description: "Ficticia", author: A.username, genres: [], chapters: legacy, createdAt: now, updatedAt: now,
  });
  createdNovels.push(novelId);
  const id = String(novelId);
  const legacyHashes = legacy.map((c) => sha(JSON.stringify({ t: c.title, c: c.content })));
  const legacyIntact = async () => {
    const n = await Novel.findById(novelId).lean();
    return n.chapters.slice(0, 3).every((c, i) => sha(JSON.stringify({ t: c.title, c: c.content })) === legacyHashes[i] && c.status === undefined && String(c._id) === String(legacy[i]._id));
  };
  const version = async () => (await Novel.findById(novelId).select("updatedAt").lean()).updatedAt.toISOString();

  const a = await login(A);
  const b = await login(B);
  check(a && b, "login de las cuentas sintéticas");

  const doImport = (body, cookie = a) => http("POST", `/api/admin/novels/${id}/imports`, { cookie, body });

  console.log("\nImportaciones de 1, 10, 30 y 50 capítulos (borrador por defecto)");
  let next = 4;
  const sizes = [1, 10, 30, 50];
  const importIds = [];
  for (const size of sizes) {
    const nums = range(next, next + size - 1);
    const text = mdFile(nums, `lote${size}`);
    const importId = newId();
    importIds.push(importId);
    const before = (await Novel.findById(novelId).lean()).chapters.length;
    const t0 = Date.now();
    const r = await doImport({ importId, expectedUpdatedAt: await version(), fileName: `lote-${size}.md`, text, selectedKeys: keysOf(size) });
    const ms = Date.now() - t0;
    const doc = await Novel.findById(novelId).lean();
    const added = doc.chapters.slice(before);
    check(r.status === 201 && r.json.added === size, `${size} capítulo(s) → 201 (${ms} ms, ${(Buffer.byteLength(text) / 1024).toFixed(0)} KB)`);
    check(added.length === size && added.every((c) => c.status === "draft" && String(c.importId) === importId), `  ${size}: añadidos al final como borrador`);
    check(added.every((c, i) => c.number === nums[i] && c.kind === "chapter" && c.contentHash === sha(c.content)), `  ${size}: número, tipo y huella correctos`);
    const src = text.split(/^## /m).filter(Boolean).map((blk) => blk.slice(blk.indexOf("\n") + 1).replace(/^\n+|\n+$/g, ""));
    check(added.every((c, i) => c.content === src[i]), `  ${size}: texto idéntico al del archivo`);
    next += size;
  }
  check(await legacyIntact(), "los 3 capítulos antiguos siguen idénticos (texto, _id y sin campos nuevos)");

  console.log("\nIdempotencia y concurrencia");
  const repeat = await doImport({ importId: importIds[0], expectedUpdatedAt: await version(), fileName: "lote-1.md", text: mdFile([4], "lote1"), selectedKeys: ["c1"] });
  check(repeat.status === 200 && repeat.json.alreadyApplied, "repetir la misma importación → 200 sin duplicar");
  const countNow = (await Novel.findById(novelId).lean()).chapters.length;
  check(countNow === 3 + 91, `total ${countNow} capítulos (3 antiguos + 91 importados)`);
  const raceId = newId();
  const raceBody = { importId: raceId, expectedUpdatedAt: await version(), fileName: "race.md", text: mdFile([95, 96], "race"), selectedKeys: ["c1", "c2"] };
  const [r1, r2] = await Promise.all([doImport(raceBody), doImport(raceBody)]);
  const raceAdded = (await Novel.findById(novelId).lean()).chapters.filter((c) => String(c.importId) === raceId).length;
  check(raceAdded === 2 && [r1.status, r2.status].includes(201), `dos envíos simultáneos → se añade una sola vez (${r1.status}/${r2.status})`);

  console.log("\nVersión, duplicados y conflictos (no se añade nada)");
  const total0 = (await Novel.findById(novelId).lean()).chapters.length;
  const stale = await doImport({ importId: newId(), expectedUpdatedAt: "2020-01-01T00:00:00.000Z", fileName: "x.md", text: mdFile([97], "x"), selectedKeys: ["c1"] });
  check(stale.status === 409, "versión antigua → 409");
  const dupNum = await doImport({ importId: newId(), expectedUpdatedAt: await version(), fileName: "dup.md", text: mdFile([10], "otro-texto"), selectedKeys: ["c1"], acknowledgeWarnings: true });
  check(dupNum.status === 422 && dupNum.json.blocking.some((x) => x.code === "W_EXISTS_NUMBER"), "número ya existente → 422 (no sobrescribe)");
  const legacyText = `## Capítulo 97 — Copia\n\n${legacy[0].content.trim()}\n`;
  const dupText = await doImport({ importId: newId(), expectedUpdatedAt: await version(), fileName: "dup2.md", text: legacyText, selectedKeys: ["c1"], acknowledgeWarnings: true });
  check(dupText.status === 422 && dupText.json.blocking.some((x) => x.code === "W_DUPLICATE_EXISTING"), "texto idéntico a uno existente → 422");
  const twoEights = await doImport({ importId: newId(), expectedUpdatedAt: await version(), fileName: "8.md", text: mdFile([97, 97], "dos"), selectedKeys: ["c1", "c2"], acknowledgeWarnings: true });
  check(twoEights.status === 422, "dos capítulos con el mismo número seleccionados → 422");
  check((await Novel.findById(novelId).lean()).chapters.length === total0, "ninguno de los rechazos añadió capítulos");

  console.log("\nArchivos con huecos y textos incompletos");
  const messy = mdFile([97], "m") + "\n## Capítulo 99 — Cortado\n\nEl guardián abrió la puerta y entonces\n\n## Capítulo 100 — Relleno\n\nTexto.\n\n¿Quieres que continúe?\n";
  const noAck = await doImport({ importId: newId(), expectedUpdatedAt: await version(), fileName: "messy.md", text: messy, selectedKeys: ["c1", "c2", "c3"] });
  check(noAck.status === 428 && ["W_GAP", "W_TRUNCATED", "W_FILLER"].every((c) => noAck.json.warnings.includes(c)), "sin confirmar los avisos → 428 (hueco, cortado, relleno)");
  const okAck = await doImport({ importId: newId(), expectedUpdatedAt: await version(), fileName: "messy.md", text: messy, selectedKeys: ["c1", "c2", "c3"], acknowledgeWarnings: true });
  check(okAck.status === 201 && okAck.json.added === 3, "con «He revisado los avisos» → 201");
  const missing = await doImport({ importId: newId(), expectedUpdatedAt: await version(), fileName: "json-roto.json", text: '{"format":"app-novelas.season",', selectedKeys: ["c1"], acknowledgeWarnings: true });
  check(missing.status === 422, "JSON roto → 422");

  console.log("\nPermisos y CSRF");
  check((await doImport({ importId: newId(), expectedUpdatedAt: await version(), fileName: "x.md", text: mdFile([101], "b"), selectedKeys: ["c1"] }, b)).status === 403, "otro usuario → 403");
  check((await http("POST", `/api/admin/novels/${id}/imports`, { body: {} })).status === 401, "sin sesión → 401");
  check((await http("POST", `/api/admin/novels/${id}/imports`, { cookie: a, body: {}, origin: "https://malo.example" })).status === 403, "desde otro origen → 403");
  check((await http("POST", `/api/admin/novels/${id}/publish`, { cookie: b, body: { chapterIds: [String(legacy[0]._id)] } })).status === 403, "publicar en novela ajena → 403");

  console.log("\nBorradores invisibles para el público");
  const pubIndex = await http("GET", `/api/novels/${id}/chapters`, { origin: null });
  check(pubIndex.json.total === 3 && pubIndex.json.chapters.map((c) => c.index).join() === "0,1,2", "índice público: solo los 3 publicados");
  const draftIdx = 3;
  check((await http("GET", `/api/novels/${id}/chapters/${draftIdx}`, { origin: null })).status === 404, "API de un borrador → 404");
  check((await http("GET", `/novel/${id}/${draftIdx}`, { origin: null })).status === 404, "lector de un borrador → 404");
  const novelPage = await http("GET", `/novel/${id}`, { origin: null });
  check(novelPage.status === 200 && !novelPage.text.includes("Título 4") && novelPage.text.includes("Antiguo 3"), "página de la novela sin borradores");
  const full = await http("GET", `/api/novels/${id}`, { origin: null });
  check(full.json.chapters.length === 3 && !full.text.includes('"draft"'), "GET público completo sin borradores");
  const summary = (await http("GET", "/api/novels?view=summary", { origin: null })).json.find((n) => n._id === id);
  check(summary.chapterCount === 3, "portada: chapterCount cuenta solo publicados");
  const last = await http("GET", `/api/novels/${id}/chapters/2`, { origin: null });
  check(last.json.next === null && last.json.total === 3, "el último publicado no enlaza a borradores");

  console.log("\nPublicación y navegación (borradores en medio)");
  const doc1 = await Novel.findById(novelId).lean();
  const lote10 = doc1.chapters.filter((c) => String(c.importId) === importIds[1]).map((c) => String(c._id));
  const pub = await http("POST", `/api/admin/novels/${id}/publish`, { cookie: a, body: { chapterIds: lote10 } });
  check(pub.status === 200 && pub.json.published === 10, "publicar el lote de 10 → 200");
  // Ahora: 0-2 antiguos, 3 borrador (lote 1), 4-13 publicados (lote 10), 14+ borradores
  const idx2 = (await http("GET", `/api/novels/${id}/chapters`, { origin: null })).json;
  check(idx2.total === 13 && idx2.chapters[3].index === 4 && idx2.chapters[3].position === 4, "índice: el borrador 3 se salta y los índices reales se conservan");
  const c2 = (await http("GET", `/api/novels/${id}/chapters/2`, { origin: null })).json;
  check(c2.next?.index === 4, "«siguiente» del capítulo 3 abre el índice 4 (salta el borrador)");
  const c4 = (await http("GET", `/api/novels/${id}/chapters/4`, { origin: null })).json;
  check(c4.prev?.index === 2 && c4.position === 4 && c4.total === 13, "«anterior» del índice 4 vuelve al 2; posición 4 de 13");
  check(c4.chapter.content === doc1.chapters[4].content, "se lee el capítulo correcto con su texto exacto");
  check((await http("GET", `/novel/${id}/4`, { origin: null })).status === 200, "página del lector del capítulo publicado → 200");
  check((await http("GET", `/api/novels/${id}/chapters/3`, { origin: null })).status === 404, "el borrador intermedio sigue oculto");
  const pubAgain = await http("POST", `/api/admin/novels/${id}/publish`, { cookie: a, body: { chapterIds: lote10 } });
  check(pubAgain.status === 200 && pubAgain.json.published === 0, "publicar de nuevo no cambia nada");

  console.log("\nGuardado normal del admin");
  const adminNovel = (await http("GET", "/api/admin/content", { cookie: a })).json.novels.find((n) => n._id === id);
  check(adminNovel.chapters.some((c) => c.status === "draft"), "el admin ve los borradores");
  // Cliente antiguo: envía solo _id/título/texto (sin status ni importId) y edita un borrador
  const stripped = adminNovel.chapters.map((c) => ({ _id: c._id, title: c.title, content: c.content }));
  const draftPos = adminNovel.chapters.findIndex((c, i) => c.status === "draft" && i > 13);
  stripped[draftPos].content += "\n\nLínea añadida en el admin.";
  const save = await http("PUT", `/api/novels/${id}`, { cookie: a, body: { title: adminNovel.title, description: adminNovel.description, chapters: stripped, expectedUpdatedAt: adminNovel.updatedAt } });
  check(save.status === 200, "guardar la novela desde el admin → 200");
  const afterSave = await Novel.findById(novelId).lean();
  check(afterSave.chapters.filter((c) => c.status === "draft").length === adminNovel.chapters.filter((c) => c.status === "draft").length, "ningún borrador se publicó al guardar");
  check(afterSave.chapters.every((c, i) => String(c.importId ?? "") === String(adminNovel.chapters[i].importId ?? "") && (c.number ?? null) === (adminNovel.chapters[i].number ?? null)), "importId y número se conservan");
  check(afterSave.chapters[draftPos].contentHash === sha(afterSave.chapters[draftPos].content), "la huella se recalcula al editar");
  check(await legacyIntact(), "los capítulos antiguos siguen intactos tras guardar");

  console.log("\nDeshacer");
  const hist = (await http("GET", `/api/admin/novels/${id}/imports`, { cookie: a })).json.imports;
  const byId = new Map(hist.map((h) => [h.importId, h]));
  check(hist.length >= 6, `historial con ${hist.length} importaciones`);
  check(byId.get(importIds[1]).canUndo === false && /publicado|Después/.test(byId.get(importIds[1]).undoReason), "no se puede deshacer una importación ya publicada");
  check(byId.get(importIds[0]).canUndo === false, "no se puede deshacer una importación con otras detrás");
  const lastImport = hist[0];
  check(lastImport.canUndo === true, "la última importación (borradores, al final) sí se puede deshacer");
  const before = (await Novel.findById(novelId).lean()).chapters.length;
  const undo = await http("POST", `/api/admin/novels/${id}/imports/${lastImport.importId}/undo`, { cookie: a });
  const afterUndo = await Novel.findById(novelId).lean();
  check(undo.status === 200 && afterUndo.chapters.length === before - lastImport.chapters.length, `deshacer retira ${lastImport.chapters.length} capítulo(s)`);
  check((await ImportRecord.findById(lastImport.importId).lean()).status === "undone", "el registro queda como «deshecha» con copia de lo retirado");
  check((await http("POST", `/api/admin/novels/${id}/imports/${lastImport.importId}/undo`, { cookie: a })).status === 409, "deshacer dos veces → 409");
  const editedUndo = (await http("GET", `/api/admin/novels/${id}/imports`, { cookie: a })).json.imports.find((h) => h.status === "applied" && h.chapterIds.includes(String(afterSave.chapters[draftPos]._id)));
  check(editedUndo && editedUndo.canUndo === false, "no se puede deshacer si un capítulo se editó o hay otros detrás");
  check(await legacyIntact(), "los capítulos antiguos siguen intactos tras deshacer");

  console.log("\nProtección de las URL: Ocultar, quitar y reordenar");
  // Mapa URL → texto de todos los capítulos públicos antes de tocar nada
  const urlMap = async () => {
    const idx = (await http("GET", `/api/novels/${id}/chapters`, { origin: null })).json;
    const m = new Map();
    for (const c of idx.chapters) m.set(c.index, (await http("GET", `/api/novels/${id}/chapters/${c.index}`, { origin: null })).json.chapter.content);
    return m;
  };
  const before0 = await urlMap();
  const hideIdx = 5; // capítulo publicado intermedio (lote de 10)
  const docH = await Novel.findById(novelId).lean();
  const hide = await http("POST", `/api/admin/novels/${id}/hide`, { cookie: a, body: { chapterIds: [String(docH.chapters[hideIdx]._id)] } });
  check(hide.status === 200 && hide.json.hidden === 1, "«Ocultar» un capítulo intermedio publicado → 200");
  const afterHide = await urlMap();
  check(!afterHide.has(hideIdx) && (await http("GET", `/api/novels/${id}/chapters/${hideIdx}`, { origin: null })).status === 404, "el capítulo oculto deja de verse (404)");
  check([...afterHide].every(([i, text]) => before0.get(i) === text) && afterHide.size === before0.size - 1, "las URL de TODOS los demás capítulos siguen mostrando el mismo texto");
  const nav4 = (await http("GET", `/api/novels/${id}/chapters/4`, { origin: null })).json;
  check(nav4.next?.index === 6, "«siguiente» salta el capítulo oculto");
  const hiddenDoc = (await Novel.findById(novelId).lean()).chapters[hideIdx];
  check(hiddenDoc.status === "draft" && hiddenDoc.content === docH.chapters[hideIdx].content && String(hiddenDoc._id) === String(docH.chapters[hideIdx]._id) && hiddenDoc.publishedAt, "el oculto conserva texto, _id y metadatos");
  check((await http("POST", `/api/admin/novels/${id}/hide`, { cookie: b, body: { chapterIds: [String(docH.chapters[4]._id)] } })).status === 403, "ocultar en novela ajena → 403");
  const republish = await http("POST", `/api/admin/novels/${id}/publish`, { cookie: a, body: { chapterIds: [String(docH.chapters[hideIdx]._id)] } });
  const afterRepublish = await urlMap();
  check(republish.status === 200 && afterRepublish.get(hideIdx) === before0.get(hideIdx) && afterRepublish.size === before0.size, "volver a publicarlo lo devuelve a la MISMA URL");

  const cur = (await http("GET", "/api/admin/content", { cookie: a })).json.novels.find((n) => n._id === id);
  const base = cur.chapters.map((c) => ({ _id: c._id, title: c.title, content: c.content }));
  const put = (chapters, extra = {}) => http("PUT", `/api/novels/${id}`, { cookie: a, body: { title: cur.title, description: cur.description, chapters, expectedUpdatedAt: cur.updatedAt, ...extra } });
  const swapped = [...base];
  [swapped[1], swapped[2]] = [swapped[2], swapped[1]];
  check((await put(swapped)).status === 409, "reordenar capítulos → 409");
  check((await put(base.filter((_, i) => i !== 4), { confirmChapterRemoval: true })).status === 409, "quitar un capítulo intermedio (aunque se confirme) → 409");
  check((await put([...base.slice(0, 2), { title: "Nuevo", content: "Insertado" }, ...base.slice(2)])).status === 409, "insertar un capítulo en medio → 409");
  check((await put(base.slice(0, -1))).status === 400, "quitar el último sin confirmar → 400");
  const unchanged = await urlMap();
  check([...unchanged].every(([i, t]) => afterRepublish.get(i) === t) && unchanged.size === afterRepublish.size, "tras los intentos rechazados nada cambió");
  const removeLast = await put(base.slice(0, -1), { confirmChapterRemoval: true });
  check(removeLast.status === 200, "quitar el ÚLTIMO capítulo con confirmación → 200");
  const afterRemove = await Novel.findById(novelId).lean();
  check(afterRemove.chapters.length === base.length - 1 && afterRemove.chapters.every((c, i) => String(c._id) === String(base[i]._id) && c.content === base[i].content), "los demás conservan posición, _id y texto");
  const afterRemoveMap = await urlMap();
  check([...afterRemoveMap].every(([i, t]) => afterRepublish.get(i) === t), "ninguna URL existente cambió de capítulo (el progreso guardado sigue siendo válido)");
  check(await legacyIntact(), "los capítulos antiguos siguen intactos");

  console.log("\nLímite real de tamaño BSON");
  const big = "x".repeat(1024 * 1024);
  const bigChapters = Array.from({ length: 15 }, (_, i) => ({ _id: new mongoose.Types.ObjectId(), title: `Capítulo ${i + 1}`, content: big + i }));
  const { insertedId: bigId } = await mongoose.connection.db.collection("novels").insertOne({ title: `BIG ${RUN}`, description: "x", author: A.username, chapters: bigChapters, createdAt: now, updatedAt: now });
  createdNovels.push(bigId);
  const bigRes = await http("POST", `/api/admin/novels/${bigId}/imports`, { cookie: a, body: { importId: newId(), expectedUpdatedAt: now.toISOString(), fileName: "x.md", text: `## Capítulo 16 — Grande\n\n${"y".repeat(1024 * 1024)}.\n`, selectedKeys: ["c1"] } });
  check(bigRes.status === 413 && /MB/.test(bigRes.json.error), `novela de ~15 MB + 1 MB → 413 sin escribir (${bigRes.json.error?.slice(0, 60)}…)`);
  check((await Novel.findById(bigId).lean()).chapters.length === 15, "la novela grande no cambió");

  console.log("\nRegistro de seguridad");
  const ev = await SecurityEvent.find({ username: A.username }).lean();
  check(["content_imported", "content_published", "import_undone"].every((t) => ev.some((e) => e.type === t)), "se registran importar, publicar y deshacer");
} finally {
  await Novel.deleteMany({ _id: { $in: createdNovels } });
  await ImportRecord.deleteMany({ author: { $in: [A.username, B.username] } });
  await Session.deleteMany({ username: { $in: [A.username, B.username] } });
  await SecurityEvent.deleteMany({ $or: [{ username: { $in: [A.username, B.username] } }, { ipPrefix: "198.51.100.0/24" }] });
  await LoginAttempt.deleteMany({});
  await User.deleteMany({ username: { $in: [A.username, B.username] } });
  const left = {
    novels: await Novel.countDocuments({ title: { $regex: RUN } }),
    imports: await ImportRecord.countDocuments({ author: { $regex: RUN } }),
    users: await User.countDocuments({ username: { $regex: RUN } }),
  };
  check(Object.values(left).every((n) => n === 0), `limpieza completa ${JSON.stringify(left)}`);
  await mongooseConn.disconnect();
}

console.log(`\n${checks - failures}/${checks} comprobaciones correctas`);
process.exit(failures ? 1 : 0);
