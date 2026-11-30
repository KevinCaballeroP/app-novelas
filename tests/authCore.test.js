import { test, describe } from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import { fakeModel, makeRequest, silentOut } from "./helpers/fakeModel.js";
import { createSessionStore } from "../lib/auth/session.js";
import { generateToken, hashToken, TOKEN_RE } from "../lib/auth/tokens.js";
import {
  parseCookieHeader,
  readSessionToken,
  serializeClearCookie,
  serializeSessionCookie,
  sessionCookieName,
} from "../lib/auth/cookies.js";
import { verifyPassword, isBcryptHash } from "../lib/auth/password.js";
import { createLoginRateLimiter } from "../lib/auth/rateLimit.js";
import { createSecurityLogger, sanitizeEvent } from "../lib/auth/securityLog.js";
import { checkSameOrigin, getClientIp, ipPrefix } from "../lib/auth/request.js";
import {
  MAX_SESSIONS_PER_USER,
  SESSION_ABSOLUTE_MS,
  SESSION_IDLE_MS,
  SESSION_TOUCH_MS,
} from "../lib/auth/constants.js";

const DAY = 24 * 3600 * 1000;
const clock = (start = Date.UTC(2026, 10, 30)) => {
  const c = { t: start, now: () => c.t, advance: (ms) => (c.t += ms) };
  return c;
};
const user = { _id: "a".repeat(24), username: "autor@example.test" };

describe("tokens", () => {
  test("aleatorios, 43 caracteres base64url y hash distinto del token", () => {
    const a = generateToken();
    const b = generateToken();
    assert.notEqual(a, b);
    assert.match(a, TOKEN_RE);
    assert.equal(hashToken(a).length, 64);
    assert.ok(!hashToken(a).includes(a));
  });
});

describe("cookies", () => {
  test("producción: __Host-, HttpOnly, SameSite=Lax y Secure", () => {
    const c = serializeSessionCookie("tok", { maxAgeSec: 100, prod: true });
    assert.match(c, /^__Host-spt_session=tok; /);
    for (const part of ["Path=/", "HttpOnly", "SameSite=Lax", "Max-Age=100", "Secure"]) assert.ok(c.includes(part), part);
    assert.ok(!/Domain=/i.test(c));
  });
  test("desarrollo: sin Secure ni prefijo", () => {
    const c = serializeSessionCookie("tok", { maxAgeSec: 100, prod: false });
    assert.match(c, /^spt_session=tok; /);
    assert.ok(!c.includes("Secure"));
    assert.equal(sessionCookieName(false), "spt_session");
  });
  test("borrado de cookie", () => {
    assert.match(serializeClearCookie({ prod: true }), /__Host-spt_session=; .*Max-Age=0/);
  });
  test("lectura solo de tokens con formato válido", () => {
    const tok = generateToken();
    const req = makeRequest("/", { cookie: `otra=1; spt_session=${tok}` });
    assert.equal(readSessionToken(req, false), tok);
    assert.equal(readSessionToken(makeRequest("/", { cookie: "spt_session=abc" }), false), null);
    assert.equal(readSessionToken(makeRequest("/", { cookie: `spt_session=${tok}` }), true), null, "en producción solo vale __Host-");
    assert.equal(readSessionToken({ get: (n) => (n === "spt_session" ? { value: tok } : undefined) }, false), tok);
    assert.equal(parseCookieHeader("a=1; b=2=3").get("b"), "2=3");
  });
});

describe("contraseñas existentes (bcrypt coste 10)", () => {
  test("se verifican sin modificarlas", async () => {
    const hash = await bcrypt.hash("Secreta-123", 10);
    assert.ok(isBcryptHash(hash));
    assert.equal(await verifyPassword("Secreta-123", hash), true);
    assert.equal(await verifyPassword("otra", hash), false);
  });
  test("usuario inexistente o hash inválido → false (con comparación ficticia)", async () => {
    assert.equal(await verifyPassword("x", undefined), false);
    assert.equal(await verifyPassword("x", "texto-plano"), false);
    assert.equal(await verifyPassword(undefined, null), false);
  });
});

describe("sesiones", () => {
  test("crear y validar; en la base solo se guarda el hash", async () => {
    const Session = fakeModel();
    const c = clock();
    const store = createSessionStore({ Session, now: c.now });
    const { token, maxAgeSec } = await store.create({ user, userAgent: "UA" });
    assert.equal(maxAgeSec, SESSION_ABSOLUTE_MS / 1000);
    assert.ok(!JSON.stringify(Session.docs).includes(token));
    assert.equal(Session.docs[0].tokenHash, hashToken(token));
    const v = await store.validate(token);
    assert.equal(v.status, "valid");
    assert.equal(v.session.username, user.username);
  });

  test("token desconocido o vacío → invalid", async () => {
    const store = createSessionStore({ Session: fakeModel() });
    assert.equal((await store.validate(generateToken())).status, "invalid");
    assert.equal((await store.validate(null)).status, "invalid");
  });

  test("caduca tras 7 días sin uso y se borra", async () => {
    const Session = fakeModel();
    const c = clock();
    const store = createSessionStore({ Session, now: c.now });
    const { token } = await store.create({ user });
    c.advance(SESSION_IDLE_MS + 1);
    const v = await store.validate(token);
    assert.equal(v.status, "expired");
    assert.equal(v.session.username, user.username);
    assert.equal(Session.docs.length, 0);
  });

  test("el uso renueva el plazo, pero nunca más de 30 días desde el login", async () => {
    const Session = fakeModel();
    const c = clock();
    const store = createSessionStore({ Session, now: c.now });
    const { token } = await store.create({ user });
    for (let i = 0; i < 5; i++) {
      c.advance(5 * DAY);
      assert.equal((await store.validate(token)).status, "valid", `día ${(i + 1) * 5}`);
    }
    c.advance(4 * DAY); // día 29: aún válida
    assert.equal((await store.validate(token)).status, "valid");
    c.advance(2 * DAY); // día 31: superado el máximo absoluto
    assert.equal((await store.validate(token)).status, "expired");
  });

  test("no escribe en cada petición (renovación cada 10 min)", async () => {
    const Session = fakeModel();
    const c = clock();
    const store = createSessionStore({ Session, now: c.now });
    const { token } = await store.create({ user });
    Session.calls.length = 0;
    c.advance(SESSION_TOUCH_MS - 1000);
    await store.validate(token);
    assert.equal(Session.calls.filter(([op]) => op === "updateOne").length, 0);
    c.advance(2000);
    await store.validate(token);
    assert.equal(Session.calls.filter(([op]) => op === "updateOne").length, 1);
  });

  test("cerrar sesión y cerrar todas", async () => {
    const Session = fakeModel();
    const store = createSessionStore({ Session });
    const s1 = await store.create({ user });
    const s2 = await store.create({ user });
    assert.equal((await store.destroy(s1.token)).username, user.username);
    assert.equal((await store.validate(s1.token)).status, "invalid");
    assert.equal((await store.validate(s2.token)).status, "valid");
    assert.equal(await store.destroyAllForUser(user._id), 1);
    assert.equal((await store.validate(s2.token)).status, "invalid");
  });

  test(`como máximo ${MAX_SESSIONS_PER_USER} sesiones por usuario`, async () => {
    const Session = fakeModel();
    const c = clock();
    const store = createSessionStore({ Session, now: c.now });
    const first = await store.create({ user });
    for (let i = 0; i < MAX_SESSIONS_PER_USER; i++) {
      c.advance(1000);
      await store.create({ user });
    }
    assert.equal(Session.docs.length, MAX_SESSIONS_PER_USER);
    assert.equal((await store.validate(first.token)).status, "invalid", "se borra la más antigua");
  });
});

describe("límite de intentos de login", () => {
  test("5 fallos del mismo usuario e IP bloquean 15 min", async () => {
    const LoginAttempt = fakeModel();
    const c = clock();
    const rl = createLoginRateLimiter({ LoginAttempt, now: c.now });
    const who = { username: "Autor@Example.test", ip: "203.0.113.5" };
    for (let i = 1; i <= 4; i++) assert.equal((await rl.recordFailure(who)).lockedNow, false);
    assert.equal((await rl.check(who)).allowed, true);
    assert.equal((await rl.recordFailure(who)).lockedNow, true);
    const gate = await rl.check(who);
    assert.equal(gate.allowed, false);
    assert.ok(gate.retryAfterSec > 0 && gate.retryAfterSec <= 900);
    assert.equal((await rl.check({ ...who, ip: "203.0.113.6" })).allowed, true, "otra IP no queda bloqueada");
    c.advance(15 * 60 * 1000 + 1);
    assert.equal((await rl.check(who)).allowed, true, "el bloqueo expira");
  });

  test("las claves son hashes y el éxito limpia el contador", async () => {
    const LoginAttempt = fakeModel();
    const rl = createLoginRateLimiter({ LoginAttempt });
    const who = { username: "autor@example.test", ip: "203.0.113.5" };
    await rl.recordFailure(who);
    const dump = JSON.stringify(LoginAttempt.docs);
    assert.ok(!dump.includes("autor@example.test") && !dump.includes("203.0.113.5"));
    await rl.recordSuccess(who);
    assert.equal(LoginAttempt.docs.filter((d) => d.kind === "user-ip").length, 0);
  });

  test("20 fallos desde una IP la bloquean aunque cambie el usuario", async () => {
    const rl = createLoginRateLimiter({ LoginAttempt: fakeModel() });
    for (let i = 0; i < 20; i++) await rl.recordFailure({ username: `u${i}`, ip: "203.0.113.9" });
    assert.equal((await rl.check({ username: "nuevo", ip: "203.0.113.9" })).allowed, false);
  });

  test("los fallos antiguos (fuera de la ventana) no cuentan", async () => {
    const c = clock();
    const rl = createLoginRateLimiter({ LoginAttempt: fakeModel(), now: c.now });
    const who = { username: "u", ip: "203.0.113.5" };
    for (let i = 0; i < 4; i++) await rl.recordFailure(who);
    c.advance(16 * 60 * 1000);
    assert.equal((await rl.recordFailure(who)).lockedNow, false);
  });
});

describe("registro de eventos", () => {
  test("solo campos de la lista blanca; IP recortada", () => {
    const e = sanitizeEvent({ type: "login_fail", username: "u", ip: "203.0.113.77", password: "x", token: "t", cookie: "c", body: {} });
    assert.deepEqual(Object.keys(e).sort(), ["createdAt", "detail", "ipPrefix", "method", "path", "requestId", "status", "type", "userAgent", "username"].sort());
    assert.equal(e.ipPrefix, "203.0.113.0/24");
  });
  test("los rechazos anónimos no se guardan en la base", async () => {
    const SecurityEvent = fakeModel();
    const log = createSecurityLogger({ SecurityEvent, out: silentOut });
    await log.log({ type: "unauthorized" });
    await log.log({ type: "csrf_blocked" });
    await log.log({ type: "login_ok", username: "u" });
    assert.deepEqual(SecurityEvent.docs.map((d) => d.type), ["login_ok"]);
  });
  test("un fallo al guardar no rompe la petición", async () => {
    const log = createSecurityLogger({ SecurityEvent: { create: async () => { throw new Error("db"); } }, out: silentOut });
    await assert.doesNotReject(() => log.log({ type: "login_ok" }));
  });
  test("prefijos de IP", () => {
    assert.equal(ipPrefix("::ffff:10.1.2.3"), "10.1.2.0/24");
    assert.equal(ipPrefix("2001:db8:abcd:12::1"), "2001:db8:abcd::/48");
    assert.equal(ipPrefix("basura"), "unknown");
  });
});

describe("origen de la petición (CSRF)", () => {
  const req = (method, headers) => new Request("http://localhost:3000/api/x", { method, headers: { host: "localhost:3000", ...headers } });
  test("GET no se comprueba", () => assert.equal(checkSameOrigin(req("GET", {})).ok, true));
  test("mismo origen → ok", () => assert.equal(checkSameOrigin(req("POST", { origin: "http://localhost:3000" })).ok, true));
  test("origen ajeno, 'null' o inválido → rechazo", () => {
    assert.equal(checkSameOrigin(req("POST", { origin: "https://malo.example" })).ok, false);
    assert.equal(checkSameOrigin(req("DELETE", { origin: "null" })).ok, false);
    assert.equal(checkSameOrigin(req("PUT", { origin: "::" })).ok, false);
  });
  test("sin Origin: solo con Sec-Fetch-Site same-origin", () => {
    assert.equal(checkSameOrigin(req("POST", { "sec-fetch-site": "same-origin" })).ok, true);
    assert.equal(checkSameOrigin(req("POST", { "sec-fetch-site": "cross-site" })).ok, false);
    assert.equal(checkSameOrigin(req("POST", {})).ok, false);
  });
  test("detrás de proxy (x-forwarded-host)", () => {
    assert.equal(checkSameOrigin(req("POST", { host: "interno:3000", "x-forwarded-host": "app-novelas.vercel.app", origin: "https://app-novelas.vercel.app" })).ok, true);
  });
  test("IP del cliente", () => {
    assert.equal(getClientIp(req("GET", { "x-forwarded-for": "203.0.113.1, 10.0.0.1" })), "203.0.113.1");
    assert.equal(getClientIp(req("GET", { "x-forwarded-for": "no-ip" })), "unknown");
  });
});
