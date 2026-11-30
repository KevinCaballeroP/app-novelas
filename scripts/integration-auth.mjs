// Pruebas de integración de seguridad CON ESCRITURAS, solo contra la base de
// pruebas (MONGODB_URI_TEST de .env.test). Nunca contra producción.
//
//   1) npm run dev:test            (servidor en http://localhost:3100 con la base de pruebas)
//   2) npm run test:integration    (en otra terminal)
//
// Crea usuarios y novelas sintéticos (sin datos personales), ejecuta los
// flujos y al terminar borra todo lo que creó.

import { randomBytes } from "node:crypto";
import { connectTarget } from "./lib/db.mjs";
import User from "../models/User.js";
import Session from "../models/Session.js";
import LoginAttempt from "../models/LoginAttempt.js";
import SecurityEvent from "../models/SecurityEvent.js";
import { Novel } from "../models/Novel.js";
import Manga from "../models/Manga.js";
import { hashNewPassword } from "../lib/auth/password.js";

const BASE = (process.argv.find((a) => a.startsWith("http")) || "http://localhost:3100").replace(/\/$/, "");
const ORIGIN = new URL(BASE).origin;
const RUN = randomBytes(4).toString("hex");
const A = { username: `it-a-${RUN}@example.test`, password: `Pw-${randomBytes(9).toString("base64url")}` };
const B = { username: `it-b-${RUN}@example.test`, password: `Pw-${randomBytes(9).toString("base64url")}` };
const IP_A = `198.51.100.${(parseInt(RUN.slice(0, 2), 16) % 200) + 1}`; // rango de documentación
let checks = 0;
let failures = 0;
const check = (cond, msg) => {
  checks++;
  if (!cond) {
    failures++;
    console.error("  ✖", msg);
  } else console.log("  ✔", msg);
};

async function http(method, path, { cookie, body, origin = ORIGIN, ip = IP_A } = {}) {
  const headers = { "x-forwarded-for": ip };
  if (origin) headers.Origin = origin;
  if (cookie) headers.Cookie = cookie;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const res = await fetch(BASE + path, {
    method,
    headers,
    redirect: "manual",
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {}
  return { status: res.status, headers: res.headers, json, text };
}

const cookieFrom = (res) => (res.headers.get("set-cookie") || "").split(";")[0];

async function login(user, ip = IP_A) {
  const r = await http("POST", "/api/login", { body: user, ip });
  return { ...r, cookie: cookieFrom(r) };
}

const mongoose = await connectTarget("test", { write: true });
const created = { novels: [], mangas: [] };

try {
  // Colecciones e índices de autenticación en la base de pruebas
  for (const M of [Session, LoginAttempt, SecurityEvent]) {
    await M.createCollection().catch((e) => {
      if (e?.codeName !== "NamespaceExists") throw e;
    });
    await M.createIndexes();
  }
  // Usuarios sintéticos con hash bcrypt (A con coste 10 como las cuentas existentes)
  const bcrypt = (await import("bcryptjs")).default;
  await User.create({ username: A.username, password: await bcrypt.hash(A.password, 10) });
  await User.create({ username: B.username, password: await hashNewPassword(B.password), displayName: "Autora B" });

  console.log("\nLogin y sesión");
  const bad = await login({ username: A.username, password: "incorrecta" });
  check(bad.status === 401 && !bad.cookie, "contraseña incorrecta → 401 sin cookie");
  const ghost = await login({ username: `nadie-${RUN}@example.test`, password: "x" });
  check(ghost.status === 401 && ghost.json?.error === bad.json?.error, "usuario inexistente → mismo mensaje");
  const a = await login(A);
  check(a.status === 200 && a.cookie.startsWith("spt_session="), "login correcto (hash bcrypt coste 10) → cookie");
  const setCookie = a.headers.get("set-cookie") || "";
  check(/HttpOnly/i.test(setCookie) && /SameSite=Lax/i.test(setCookie), "cookie HttpOnly y SameSite=Lax");
  check(!a.text.includes(a.cookie.split("=")[1]), "el token no aparece en el cuerpo de la respuesta");
  const sessionDoc = await Session.findOne({ username: A.username }).lean();
  check(sessionDoc && !JSON.stringify(sessionDoc).includes(a.cookie.split("=")[1]), "en la base solo se guarda el hash del token");
  const me = await http("GET", "/api/auth/me", { cookie: a.cookie });
  check(me.status === 200 && me.json?.username === A.username, "/api/auth/me devuelve la cuenta");
  const adminPage = await http("GET", "/admin", { cookie: a.cookie, origin: null });
  check(adminPage.status === 200, "/admin con sesión → 200");
  const b = await login(B);
  check(b.status === 200, "login de la cuenta B (hash coste 12)");

  console.log("\nNovelas: crear, permisos, validación y versiones");
  const create = await http("POST", "/api/novels", {
    cookie: a.cookie,
    body: { title: `IT ${RUN}`, description: "Prueba", author: B.username, chapters: [{ title: "Uno", content: "  Texto\n\n—Diálogo  " }, { title: "Dos", content: "B" }] },
  });
  check(create.status === 200, "POST /api/novels con sesión → 200");
  const novelId = create.json?._id;
  created.novels.push(novelId);
  const stored = await Novel.findById(novelId).lean();
  check(stored?.author === A.username, "el autor sale de la sesión, no del cuerpo");
  check(stored?.chapters?.[0]?.content === "  Texto\n\n—Diálogo  ", "el texto del capítulo se guarda sin cambios");

  const pub = await http("GET", `/api/novels/${novelId}`, { origin: null });
  check(pub.status === 200 && !("author" in pub.json) && pub.json.authorName === null, "GET público sin usuario de acceso");

  const v1 = stored.updatedAt.toISOString();
  const forbidden = await http("PUT", `/api/novels/${novelId}`, { cookie: b.cookie, body: { title: "robo", expectedUpdatedAt: v1 } });
  check(forbidden.status === 403, "otro usuario no puede editar → 403");
  const forbiddenDel = await http("DELETE", `/api/novels/${novelId}`, { cookie: b.cookie });
  check(forbiddenDel.status === 403, "otro usuario no puede borrar → 403");
  const inject = await http("PUT", `/api/novels/${novelId}`, { cookie: a.cookie, body: { $set: { author: B.username }, expectedUpdatedAt: v1 } });
  check(inject.status === 400, "operadores MongoDB en el cuerpo → 400");
  const noVersion = await http("PUT", `/api/novels/${novelId}`, { cookie: a.cookie, body: { title: "x" } });
  check(noVersion.status === 400 && noVersion.json?.code === "MISSING_VERSION", "PUT sin versión → 400");
  const ok = await http("PUT", `/api/novels/${novelId}`, { cookie: a.cookie, body: { title: `IT ${RUN} v2`, expectedUpdatedAt: v1 } });
  check(ok.status === 200, "PUT con la versión actual → 200");
  const stale = await http("PUT", `/api/novels/${novelId}`, { cookie: a.cookie, body: { title: "viejo", expectedUpdatedAt: v1 } });
  check(stale.status === 409, "PUT con versión antigua → 409 (no sobrescribe)");
  const v2 = ok.json.updatedAt;
  const shrink = await http("PUT", `/api/novels/${novelId}`, { cookie: a.cookie, body: { chapters: [stored.chapters[0]].map((c) => ({ ...c, _id: String(c._id) })), expectedUpdatedAt: v2 } });
  check(shrink.status === 400 && shrink.json?.code === "CHAPTER_REMOVAL_NOT_CONFIRMED", "quitar capítulos sin confirmar → 400");
  check((await Novel.findById(novelId).lean()).chapters.length === 2, "los capítulos siguen intactos");
  const shrinkOk = await http("PUT", `/api/novels/${novelId}`, {
    cookie: a.cookie,
    body: { chapters: [stored.chapters[0]].map((c) => ({ ...c, _id: String(c._id) })), expectedUpdatedAt: v2, confirmChapterRemoval: true },
  });
  check(shrinkOk.status === 200 && (await Novel.findById(novelId).lean()).chapters.length === 1, "quitar capítulos con confirmación → 200");
  const addChapter = await http("PUT", `/api/novels/${novelId}`, {
    cookie: a.cookie,
    body: { chapters: [...shrinkOk.json.chapters, { title: "Tres", content: "Nuevo" }], expectedUpdatedAt: shrinkOk.json.updatedAt },
  });
  check(addChapter.status === 200 && addChapter.json.chapters.length === 2, "añadir un capítulo → 200 sin confirmación");

  console.log("\nCSRF con sesión válida");
  const before = JSON.stringify(await Novel.findById(novelId).lean());
  const evilPut = await http("PUT", `/api/novels/${novelId}`, { cookie: a.cookie, origin: "https://sitio-malicioso.example", body: { title: "CSRF", expectedUpdatedAt: addChapter.json.updatedAt } });
  check(evilPut.status === 403 && evilPut.json?.code === "BAD_ORIGIN", "PUT desde otro origen con cookie válida → 403");
  const evilDel = await http("DELETE", `/api/novels/${novelId}`, { cookie: a.cookie, origin: "https://sitio-malicioso.example" });
  check(evilDel.status === 403, "DELETE desde otro origen con cookie válida → 403");
  const noOrigin = await http("DELETE", `/api/novels/${novelId}`, { cookie: a.cookie, origin: null });
  check(noOrigin.status === 403, "DELETE sin Origin ni Sec-Fetch-Site → 403");
  const evilLogout = await http("POST", "/api/auth/logout", { cookie: a.cookie, origin: "https://sitio-malicioso.example" });
  check(evilLogout.status === 403, "logout forzado desde otro origen → 403");
  check(JSON.stringify(await Novel.findById(novelId).lean()) === before, "la novela no cambió tras los intentos CSRF");
  check((await http("GET", "/api/auth/me", { cookie: a.cookie })).status === 200, "la sesión sigue activa tras los intentos CSRF");

  console.log("\nMangas: crear, editar, permisos y borrar");
  const mCreate = await http("POST", "/api/mangas", { cookie: a.cookie, body: { title: `IT manga ${RUN}`, author: B.username, chapters: [] } });
  check(mCreate.status === 201, "POST /api/mangas con sesión → 201");
  const mangaId = mCreate.json?.manga?._id;
  created.mangas.push(mangaId);
  check((await Manga.findById(mangaId).lean())?.author === A.username, "el autor del manga sale de la sesión");
  check((await http("POST", "/api/mangas", { body: { title: "x" } })).status === 401, "POST /api/mangas sin sesión → 401");
  const mEdit = await http("PUT", `/api/mangas/${mangaId}`, { cookie: a.cookie, body: { title: `IT manga ${RUN} v2`, author: B.username, chapters: [] } });
  check(mEdit.status === 200 && (await Manga.findById(mangaId).lean()).author === A.username, "PUT por el dueño → 200 y no cambia el autor");
  check((await http("PUT", `/api/mangas/${mangaId}`, { cookie: b.cookie, body: { title: "robo" } })).status === 403, "PUT de otro usuario → 403");
  check((await http("DELETE", `/api/mangas/${mangaId}`, { cookie: b.cookie })).status === 403, "DELETE de otro usuario → 403");
  check((await http("POST", `/api/mangas/${mangaId}/pages`, { cookie: b.cookie, body: { panels: [] } })).status === 403, "añadir páginas a un manga ajeno → 403");
  check((await http("PUT", `/api/mangas/${mangaId}`, { cookie: a.cookie, body: { title: "x", chapters: [{ $where: "1" }] } })).status === 400, "operadores en el manga → 400");
  const mPublic = await http("GET", `/api/mangas/${mangaId}`, { origin: null });
  check(mPublic.status === 200 && !("author" in mPublic.json), "GET público del manga sin usuario de acceso");
  const mDel = await http("DELETE", `/api/mangas/${mangaId}`, { cookie: a.cookie });
  check(mDel.status === 200 && !(await Manga.findById(mangaId).lean()), "DELETE por el dueño → 200");

  console.log("\nOtras rutas protegidas sin sesión");
  for (const [m, path] of [["POST", "/api/upload"], ["POST", "/api/ai/generate-video"], ["POST", "/api/ai/generate-voice"], ["POST", "/api/autor/train"], ["GET", "/api/admin/content"]]) {
    check((await http(m, path, { body: m === "GET" ? undefined : {} })).status === 401, `${m} ${path} sin sesión → 401`);
  }
  check((await http("POST", "/api/register", { body: { username: `nuevo-${RUN}@example.test`, password: "x".repeat(12) } })).status === 403, "registro público → 403");
  check(!(await User.exists({ username: `nuevo-${RUN}@example.test` })), "el registro no creó la cuenta");

  console.log("\nPerfil público");
  const prof = await http("PATCH", "/api/auth/me", { cookie: a.cookie, body: { displayName: "Autor A" } });
  check(prof.status === 200, "PATCH nombre público → 200");
  const pub2 = await http("GET", `/api/novels/${novelId}`, { origin: null });
  check(pub2.json?.authorName === "Autor A", "el público ve el nombre público");
  check((await http("PATCH", "/api/auth/me", { cookie: a.cookie, body: { displayName: "a@b.com" } })).status === 400, "no admite un correo como nombre público");

  console.log("\nSesión caducada y cierre de sesión");
  await Session.updateOne({ username: A.username }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
  const expired = await http("GET", "/api/auth/me", { cookie: a.cookie });
  check(expired.status === 401 && expired.json?.code === "SESSION_EXPIRED", "sesión caducada → 401 SESSION_EXPIRED");
  const a2 = await login(A);
  const logout = await http("POST", "/api/auth/logout", { cookie: a2.cookie });
  check(logout.status === 200 && /Max-Age=0/.test(logout.headers.get("set-cookie") || ""), "logout borra la cookie");
  check((await http("GET", "/api/auth/me", { cookie: a2.cookie })).status === 401, "la sesión cerrada ya no sirve");
  check((await http("GET", "/admin", { cookie: a2.cookie, origin: null })).status === 307, "/admin tras logout → redirección");

  console.log("\nBorrado por el dueño y límite de intentos");
  const a3 = await login(A);
  const del = await http("DELETE", `/api/novels/${novelId}`, { cookie: a3.cookie });
  check(del.status === 200 && !(await Novel.findById(novelId).lean()), "el dueño puede borrar su novela");
  const ipLock = "198.51.100.250";
  let last;
  for (let i = 0; i < 5; i++) last = await login({ username: B.username, password: "incorrecta" }, ipLock);
  check(last.status === 401, "5 fallos → 401");
  const locked = await login(B, ipLock);
  check(locked.status === 429 && locked.headers.get("retry-after"), "6.º intento bloqueado (429) aunque la contraseña sea correcta");
  check((await login(B, "198.51.100.251")).status === 200, "desde otra IP la cuenta sigue accesible");

  console.log("\nRegistro de eventos");
  const events = await SecurityEvent.find({ username: { $in: [A.username, B.username] } }).lean();
  const dump = JSON.stringify(events);
  check(events.some((e) => e.type === "login_ok") && events.some((e) => e.type === "forbidden"), "se registran login_ok y forbidden");
  check(![A.password, B.password, a.cookie.split("=")[1]].some((s) => dump.includes(s)), "ningún evento contiene contraseñas ni tokens");
} finally {
  // Limpieza: solo lo creado por esta ejecución
  await Novel.deleteMany({ _id: { $in: created.novels.filter(Boolean) } });
  await Manga.deleteMany({ _id: { $in: created.mangas.filter(Boolean) } });
  await Session.deleteMany({ username: { $in: [A.username, B.username] } });
  await SecurityEvent.deleteMany({
    $or: [{ username: { $in: [A.username, B.username] } }, { ipPrefix: "198.51.100.0/24" }],
  });
  await LoginAttempt.deleteMany({});
  await User.deleteMany({ username: { $in: [A.username, B.username] } });

  // Verificación de la limpieza: no debe quedar nada de esta ejecución.
  const leftovers = {
    users: await User.countDocuments({ username: { $regex: RUN } }),
    novels: await Novel.countDocuments({ title: { $regex: RUN } }),
    mangas: await Manga.countDocuments({ title: { $regex: RUN } }),
    sessions: await Session.countDocuments({ username: { $regex: RUN } }),
    loginattempts: await LoginAttempt.countDocuments({}),
    securityevents: await SecurityEvent.countDocuments({ $or: [{ username: { $regex: RUN } }, { ipPrefix: "198.51.100.0/24" }] }),
  };
  const clean = Object.values(leftovers).every((n) => n === 0);
  check(clean, `limpieza completa ${JSON.stringify(leftovers)}`);
  await mongoose.disconnect();
}

console.log(`\n${checks - failures}/${checks} comprobaciones correctas`);
process.exit(failures ? 1 : 0);
