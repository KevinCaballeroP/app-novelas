// Flujo completo de login → ruta protegida → logout con modelos falsos y
// Requests reales (sin base de datos ni servidor).
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import { fakeModel, makeRequest, silentOut } from "./helpers/fakeModel.js";
import { createWithAuth } from "../lib/auth/guardCore.js";
import {
  createLoginHandler,
  createLogoutHandler,
  createMeHandler,
  createUpdateProfileHandler,
  getSessionFromCookieStore,
} from "../lib/auth/handlers.js";
import { createSessionStore } from "../lib/auth/session.js";
import { createLoginRateLimiter } from "../lib/auth/rateLimit.js";
import { createSecurityLogger } from "../lib/auth/securityLog.js";
import { SESSION_IDLE_MS } from "../lib/auth/constants.js";

const PASSWORD = "Contraseña-Existente-1";

async function setup() {
  const c = { t: Date.UTC(2026, 10, 30) };
  const now = () => c.t;
  const User = fakeModel([
    { _id: "a".repeat(24), username: "autor@example.test", password: await bcrypt.hash(PASSWORD, 10) },
    { _id: "b".repeat(24), username: "otra@example.test", password: await bcrypt.hash("otra-clave-123", 10), displayName: "Otra" },
  ]);
  User.docs[0]._id = "a".repeat(24);
  User.docs[1]._id = "b".repeat(24);
  const Session = fakeModel();
  const LoginAttempt = fakeModel();
  const SecurityEvent = fakeModel();
  const deps = {
    User,
    connect: async () => {},
    sessions: createSessionStore({ Session, now }),
    limiter: createLoginRateLimiter({ LoginAttempt, now }),
    logger: createSecurityLogger({ SecurityEvent, now, out: silentOut }),
    prod: false,
  };
  const getDeps = async () => deps;
  const withAuth = createWithAuth(getDeps);
  const login = createLoginHandler(getDeps);
  const protectedEcho = withAuth(async (_req, _ctx, auth) => Response.json({ user: auth.session.username }));
  return { c, deps, User, Session, LoginAttempt, SecurityEvent, getDeps, withAuth, login, protectedEcho };
}

const loginReq = (body, opts = {}) => makeRequest("/api/login", { method: "POST", body, ...opts });
const cookieOf = (res) => (res.headers.get("set-cookie") || "").split(";")[0];

describe("login", () => {
  test("usuario existente con su contraseña de siempre → cookie de sesión", async () => {
    const s = await setup();
    const res = await s.login(loginReq({ username: "autor@example.test", password: PASSWORD }));
    assert.equal(res.status, 200);
    const setCookie = res.headers.get("set-cookie");
    assert.match(setCookie, /^spt_session=[A-Za-z0-9_-]{43}; Path=\/; HttpOnly; SameSite=Lax; Max-Age=2592000$/);
    const body = await res.json();
    assert.deepEqual(body, { message: "Login ok", username: "autor@example.test" });
    assert.equal(s.Session.docs.length, 1);
    assert.equal(s.User.calls.some(([op]) => op === "updateOne"), false, "no modifica el usuario ni su contraseña");
    assert.deepEqual(s.SecurityEvent.docs.map((e) => e.type), ["login_ok"]);
  });

  test("contraseña incorrecta y usuario inexistente → mismo 401 genérico", async () => {
    const s = await setup();
    const wrong = await s.login(loginReq({ username: "autor@example.test", password: "mal" }));
    const ghost = await s.login(loginReq({ username: "nadie@example.test", password: "mal" }));
    assert.equal(wrong.status, 401);
    assert.equal(ghost.status, 401);
    assert.equal((await wrong.json()).error, (await ghost.json()).error);
    assert.equal(wrong.headers.get("set-cookie"), null);
    const fails = s.SecurityEvent.docs.filter((e) => e.type === "login_fail");
    assert.deepEqual(fails.map((e) => e.username), ["autor@example.test", null], "no se guarda lo escrito si el usuario no existe");
  });

  test("operadores de MongoDB, cuerpos raros y JSON roto → 400 sin consultar usuarios", async () => {
    const s = await setup();
    for (const body of [{ username: { $ne: null }, password: "x" }, { username: "a" }, [], "{roto"]) {
      const res = await s.login(loginReq(body));
      assert.equal(res.status, 400, JSON.stringify(body));
    }
    assert.equal(s.User.calls.filter(([op]) => op === "findOne").length, 0);
  });

  test("desde otro origen → 403", async () => {
    const s = await setup();
    const res = await s.login(loginReq({ username: "autor@example.test", password: PASSWORD }, { origin: "https://malo.example" }));
    assert.equal(res.status, 403);
  });

  test("bloqueo tras 5 fallos, incluso con la contraseña correcta", async () => {
    const s = await setup();
    const h = { "x-forwarded-for": "203.0.113.10" };
    for (let i = 0; i < 5; i++) await s.login(loginReq({ username: "autor@example.test", password: "mal" }, { headers: h }));
    const res = await s.login(loginReq({ username: "autor@example.test", password: PASSWORD }, { headers: h }));
    assert.equal(res.status, 429);
    assert.ok(Number(res.headers.get("retry-after")) > 0);
    assert.ok(s.SecurityEvent.docs.some((e) => e.type === "login_locked"));
    const other = await s.login(loginReq({ username: "autor@example.test", password: PASSWORD }, { headers: { "x-forwarded-for": "203.0.113.11" } }));
    assert.equal(other.status, 200, "otra IP sigue pudiendo entrar");
  });

  test("ningún evento ni documento guarda la contraseña o el token", async () => {
    const s = await setup();
    const res = await s.login(loginReq({ username: "autor@example.test", password: PASSWORD }));
    const token = cookieOf(res).split("=")[1];
    await s.login(loginReq({ username: "autor@example.test", password: "Otra-Clave-Mal" }));
    const all = JSON.stringify([s.SecurityEvent.docs, s.Session.docs, s.LoginAttempt.docs]);
    for (const secret of [PASSWORD, "Otra-Clave-Mal", token]) assert.ok(!all.includes(secret), secret);
  });
});

describe("rutas protegidas", () => {
  test("acceso autorizado", async () => {
    const s = await setup();
    const cookie = cookieOf(await s.login(loginReq({ username: "autor@example.test", password: PASSWORD })));
    const res = await s.protectedEcho(makeRequest("/api/novels", { method: "POST", cookie, body: {} }), {});
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { user: "autor@example.test" });
  });

  test("sin sesión → 401 AUTH_REQUIRED (también en GET protegidos)", async () => {
    const s = await setup();
    for (const method of ["POST", "PUT", "PATCH", "DELETE", "GET"]) {
      const res = await s.protectedEcho(makeRequest("/api/x", { method }), {});
      assert.equal(res.status, 401, method);
      assert.equal((await res.json()).code, "AUTH_REQUIRED");
    }
  });

  test("sessionStorage manipulado no sirve: solo cuenta la cookie del servidor", async () => {
    const s = await setup();
    const res = await s.protectedEcho(
      makeRequest("/api/novels/x", { method: "DELETE", cookie: "adminAuth=true; adminUser=autor@example.test" }),
      {}
    );
    assert.equal(res.status, 401);
  });

  test("cookie con token inventado → 401", async () => {
    const s = await setup();
    const res = await s.protectedEcho(makeRequest("/api/x", { method: "POST", cookie: `spt_session=${"A".repeat(43)}` }), {});
    assert.equal(res.status, 401);
  });

  test("origen ajeno con sesión válida → 403 (CSRF)", async () => {
    const s = await setup();
    const cookie = cookieOf(await s.login(loginReq({ username: "autor@example.test", password: PASSWORD })));
    const res = await s.protectedEcho(makeRequest("/api/x", { method: "DELETE", cookie, origin: "https://malo.example" }), {});
    assert.equal(res.status, 403);
    assert.equal((await res.json()).code, "BAD_ORIGIN");
  });

  test("sesión caducada → 401 SESSION_EXPIRED y se borra la cookie", async () => {
    const s = await setup();
    const cookie = cookieOf(await s.login(loginReq({ username: "autor@example.test", password: PASSWORD })));
    s.c.t += SESSION_IDLE_MS + 1;
    const res = await s.protectedEcho(makeRequest("/api/x", { method: "POST", cookie }), {});
    assert.equal(res.status, 401);
    assert.equal((await res.json()).code, "SESSION_EXPIRED");
    assert.match(res.headers.get("set-cookie"), /Max-Age=0/);
    assert.ok(s.SecurityEvent.docs.some((e) => e.type === "session_expired"));
  });

  test("errores internos → 500 genérico sin detalles", async () => {
    const s = await setup();
    const cookie = cookieOf(await s.login(loginReq({ username: "autor@example.test", password: PASSWORD })));
    const boom = s.withAuth(async () => {
      throw new Error("MongoServerError: detalle interno secreto");
    });
    const orig = console.error;
    console.error = () => {};
    try {
      const res = await boom(makeRequest("/api/x", { method: "POST", cookie }), {});
      const body = await res.json();
      assert.equal(res.status, 500);
      assert.equal(body.error, "Error interno del servidor");
      assert.ok(body.requestId);
      assert.ok(!JSON.stringify(body).includes("secreto"));
    } finally {
      console.error = orig;
    }
  });

  test("forbid registra el intento y responde 403", async () => {
    const s = await setup();
    const cookie = cookieOf(await s.login(loginReq({ username: "autor@example.test", password: PASSWORD })));
    const h = s.withAuth(async (_r, _c, auth) => auth.forbid("novel:123"));
    const res = await h(makeRequest("/api/x", { method: "PUT", cookie }), {});
    assert.equal(res.status, 403);
    const ev = s.SecurityEvent.docs.find((e) => e.type === "forbidden");
    assert.equal(ev.username, "autor@example.test");
    assert.equal(ev.detail, "novel:123");
  });
});

describe("cierre de sesión y perfil", () => {
  test("logout invalida la sesión y borra la cookie", async () => {
    const s = await setup();
    const cookie = cookieOf(await s.login(loginReq({ username: "autor@example.test", password: PASSWORD })));
    const logout = s.withAuth(createLogoutHandler(s.getDeps));
    const res = await logout(makeRequest("/api/auth/logout", { method: "POST", cookie }), {});
    assert.equal(res.status, 200);
    assert.match(res.headers.get("set-cookie"), /Max-Age=0/);
    const after = await s.protectedEcho(makeRequest("/api/x", { method: "POST", cookie }), {});
    assert.equal(after.status, 401);
  });

  test("logout ?all=1 cierra todas las sesiones del usuario", async () => {
    const s = await setup();
    const c1 = cookieOf(await s.login(loginReq({ username: "autor@example.test", password: PASSWORD })));
    const c2 = cookieOf(await s.login(loginReq({ username: "autor@example.test", password: PASSWORD })));
    const logout = s.withAuth(createLogoutHandler(s.getDeps));
    await logout(makeRequest("/api/auth/logout?all=1", { method: "POST", cookie: c1 }), {});
    assert.equal((await s.protectedEcho(makeRequest("/api/x", { method: "POST", cookie: c2 }), {})).status, 401);
  });

  test("me y nombre público (validado, sin correos)", async () => {
    const s = await setup();
    const cookie = cookieOf(await s.login(loginReq({ username: "autor@example.test", password: PASSWORD })));
    const me = s.withAuth(createMeHandler(s.getDeps));
    const patch = s.withAuth(createUpdateProfileHandler(s.getDeps));
    assert.deepEqual(await (await me(makeRequest("/api/auth/me", { cookie }), {})).json(), {
      username: "autor@example.test",
      displayName: null,
    });
    const bad = await patch(makeRequest("/api/auth/me", { method: "PATCH", cookie, body: { displayName: "yo@correo.com" } }), {});
    assert.equal(bad.status, 400);
    const ok = await patch(makeRequest("/api/auth/me", { method: "PATCH", cookie, body: { displayName: "  Kevin   C.  " } }), {});
    assert.equal(ok.status, 200);
    assert.equal(s.User.docs[0].displayName, "Kevin C.");
    assert.equal(s.User.docs[0].password.startsWith("$2"), true, "la contraseña no cambia");
  });

  test("server component: sesión desde el almacén de cookies", async () => {
    const s = await setup();
    const token = cookieOf(await s.login(loginReq({ username: "autor@example.test", password: PASSWORD }))).split("=")[1];
    const store = { get: (n) => (n === "spt_session" ? { value: token } : undefined) };
    assert.equal((await getSessionFromCookieStore(store, s.deps)).username, "autor@example.test");
    assert.equal(await getSessionFromCookieStore({ get: () => undefined }, s.deps), null);
  });
});
