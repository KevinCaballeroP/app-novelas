// Prueba de humo de seguridad SIN ESCRITURAS contra un servidor en marcha.
// Puede ejecutarse aunque el servidor esté conectado a la base real: solo
// hace peticiones que se rechazan antes de escribir (sin sesión, origen
// ajeno, cuerpo inválido) y lecturas públicas. No intenta logins con
// contraseña (eso escribe contadores) ni modifica datos.
//
// Uso: node scripts/smoke-auth.mjs [http://localhost:3000]

const BASE = (process.argv[2] || "http://localhost:3000").replace(/\/$/, "");
const ORIGIN = new URL(BASE).origin;
let checks = 0;
let failures = 0;
const check = (cond, msg) => {
  checks++;
  if (!cond) {
    failures++;
    console.error("  ✖", msg);
  }
};

async function req(method, path, { origin = ORIGIN, cookie, body, headers = {} } = {}) {
  const h = { ...headers };
  if (origin) h.Origin = origin;
  if (cookie) h.Cookie = cookie;
  if (body !== undefined) h["Content-Type"] = "application/json";
  const res = await fetch(BASE + path, {
    method,
    headers: h,
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: "manual",
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {}
  return { status: res.status, headers: res.headers, text, json };
}

const novels = (await req("GET", "/api/novels")).json;
const mangas = (await req("GET", "/api/mangas")).json;
check(Array.isArray(novels) && novels.length > 0, "GET /api/novels responde con novelas");
const novelId = novels?.[0]?._id ?? "000000000000000000000000";
const mangaId = mangas?.[0]?._id ?? "000000000000000000000000";

// 1. Escrituras protegidas: sin sesión → 401; origen ajeno → 403; sin Origin → 403
const PROTECTED = [
  ["POST", "/api/novels", { title: "x", description: "x" }],
  ["PUT", `/api/novels/${novelId}`, { title: "x" }],
  ["DELETE", `/api/novels/${novelId}`],
  ["POST", "/api/mangas", { title: "x" }],
  ["PUT", `/api/mangas/${mangaId}`, { title: "x" }],
  ["DELETE", `/api/mangas/${mangaId}`],
  ["POST", `/api/mangas/${mangaId}/pages`, { panels: [] }],
  ["POST", "/api/upload"],
  ["POST", "/api/upload-video"],
  ["POST", "/api/ai/generate-chapter", {}],
  ["POST", "/api/ai/generate-manga", {}],
  ["POST", "/api/ai/generate-video", {}],
  ["POST", "/api/ai/generate-voice", {}],
  ["POST", "/api/manga/storyboard", {}],
  ["POST", "/api/manga/generate-panel-image", {}],
  ["POST", "/api/publish/tiktok", {}],
  ["POST", "/api/publish/youtube", {}],
  ["POST", "/api/autor/style", {}],
  ["POST", "/api/autor/train", {}],
  ["POST", "/api/auth/logout"],
  ["PATCH", "/api/auth/me", { displayName: "x" }],
];
const FAKE_SESSION = "spt_session=" + "A".repeat(43) + "; __Host-spt_session=" + "A".repeat(43);

for (const [method, path, body] of PROTECTED) {
  const noSession = await req(method, path, { body });
  check(noSession.status === 401 && noSession.json?.code === "AUTH_REQUIRED", `${method} ${path} sin sesión → 401 (fue ${noSession.status})`);
  const fake = await req(method, path, { body, cookie: FAKE_SESSION });
  check(fake.status === 401, `${method} ${path} con cookie inventada → 401 (fue ${fake.status})`);
  const evil = await req(method, path, { body, origin: "https://sitio-malicioso.example" });
  check(evil.status === 403 && evil.json?.code === "BAD_ORIGIN", `${method} ${path} origen ajeno → 403 (fue ${evil.status})`);
  const noOrigin = await req(method, path, { body, origin: null });
  check(noOrigin.status === 403, `${method} ${path} sin Origin → 403 (fue ${noOrigin.status})`);
}

for (const path of ["/api/admin/content", "/api/auth/me"]) {
  const r = await req("GET", path);
  check(r.status === 401, `GET ${path} sin sesión → 401 (fue ${r.status})`);
}

// 2. Registro cerrado y login (sin intentos con contraseña)
check((await req("POST", "/api/register", { body: { username: "x", password: "y" } })).status === 403, "registro público cerrado → 403");
check((await req("POST", "/api/login", { body: { username: { $ne: null }, password: "x" } })).status === 400, "login con operador MongoDB → 400");
check((await req("POST", "/api/login", { body: {} })).status === 400, "login sin datos → 400");
check((await req("POST", "/api/login", { body: { username: "a", password: "b" }, origin: "https://sitio-malicioso.example" })).status === 403, "login desde otro origen → 403");

// 3. Panel sin sesión → redirección a /login
const admin = await req("GET", "/admin", { origin: null });
check([307, 308].includes(admin.status) && /\/login$/.test(admin.headers.get("location") || ""), `GET /admin sin sesión → /login (fue ${admin.status})`);
check((await req("GET", "/login", { origin: null })).status === 200, "GET /login responde");

// 4. Lecturas públicas sin el usuario de acceso
const publicReads = [
  "/api/novels",
  "/api/novels?view=summary",
  `/api/novels/${novelId}`,
  "/api/mangas",
  `/api/mangas/${mangaId}`,
];
for (const path of publicReads) {
  const r = await req("GET", path, { origin: null });
  check(r.status === 200, `GET ${path} → 200`);
  check(!r.text.includes('"author":'), `GET ${path} no incluye el usuario de acceso`);
}
check((await req("GET", `/api/novels/${novelId}/chapters`, { origin: null })).status === 200, "índice de capítulos público");
check((await req("GET", `/novel/${novelId}`, { origin: null })).status === 200, "página de novela pública");

// 5. Cabeceras de seguridad
const home = await req("GET", "/", { origin: null });
check(home.headers.get("x-content-type-options") === "nosniff", "cabecera nosniff");
check(home.headers.get("x-frame-options") === "SAMEORIGIN", "cabecera X-Frame-Options");
check(!home.headers.get("x-powered-by"), "sin X-Powered-By");

console.log(`\n${checks - failures}/${checks} comprobaciones correctas`);
process.exit(failures ? 1 : 0);
