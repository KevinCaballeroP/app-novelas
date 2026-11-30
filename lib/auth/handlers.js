// lib/auth/handlers.js
// Lógica de login, logout y perfil, con dependencias inyectadas para las
// pruebas. Las rutas de app/api/auth/* y app/api/login solo la conectan.

import { readSessionToken, serializeClearCookie, serializeSessionCookie } from "./cookies.js";
import { verifyPassword } from "./password.js";
import { checkSameOrigin, getClientIp, requestInfo } from "./request.js";
import { internalError, jsonError, jsonResponse, newRequestId, readJson } from "../httpErrors.js";
import { validateCredentials, validateDisplayName } from "../validation.js";

const BAD_LOGIN = "Usuario o contraseña incorrectos";

export function createLoginHandler(getDeps) {
  return async function login(req) {
    const requestId = newRequestId();
    const info = requestInfo(req);
    try {
      const { User, sessions, limiter, logger, connect, prod } = await getDeps();

      const origin = checkSameOrigin(req);
      if (!origin.ok) {
        await logger.log({ type: "csrf_blocked", ...info, status: 403, requestId, detail: origin.reason });
        return jsonError(403, "Origen de la petición no permitido", { code: "BAD_ORIGIN", requestId });
      }

      const creds = validateCredentials(await readJson(req));
      if (!creds.ok) return jsonError(400, "Datos de inicio de sesión inválidos", { requestId });

      await connect();
      const ip = getClientIp(req);
      const gate = await limiter.check({ username: creds.username, ip });
      if (!gate.allowed) {
        await logger.log({ type: "login_blocked", ...info, status: 429, requestId });
        return jsonError(429, "Demasiados intentos. Espera unos minutos e inténtalo de nuevo.", {
          code: "RATE_LIMITED",
          requestId,
          headers: { "Retry-After": String(gate.retryAfterSec) },
        });
      }

      // username siempre es texto (validado): no admite operadores de MongoDB.
      const user = await User.findOne({ username: creds.username }).select("_id username password").lean();
      const ok = await verifyPassword(creds.password, user?.password);

      if (!ok) {
        const { lockedNow } = await limiter.recordFailure({ username: creds.username, ip });
        // Si el usuario no existe no se guarda lo escrito (podría ser una contraseña).
        const username = user ? user.username : null;
        await logger.log({ type: "login_fail", ...info, username, status: 401, requestId });
        if (lockedNow) await logger.log({ type: "login_locked", ...info, username, status: 429, requestId });
        return jsonError(401, BAD_LOGIN, { requestId });
      }

      await limiter.recordSuccess({ username: creds.username, ip });
      const { token, maxAgeSec } = await sessions.create({ user, userAgent: info.userAgent });
      await logger.log({ type: "login_ok", ...info, username: user.username, status: 200, requestId });
      return jsonResponse(
        { message: "Login ok", username: user.username },
        { headers: { "Set-Cookie": serializeSessionCookie(token, { maxAgeSec, prod }) } }
      );
    } catch (err) {
      return internalError(err, requestId, "POST /api/login");
    }
  };
}

/** Cierra la sesión actual (o todas con ?all=1). Requiere withAuth. */
export function createLogoutHandler(getDeps) {
  return async function logout(req, _ctx, auth) {
    const { sessions, prod } = await getDeps();
    const all = new URL(req.url).searchParams.get("all") === "1";
    if (all) await sessions.destroyAllForUser(auth.session.userId);
    else await sessions.destroy(auth.token);
    await auth.audit(all ? "logout_all" : "logout", { status: 200 });
    return jsonResponse({ ok: true }, { headers: { "Set-Cookie": serializeClearCookie({ prod }) } });
  };
}

/** GET: datos de la cuenta actual. Requiere withAuth. */
export function createMeHandler(getDeps) {
  return async function me(_req, _ctx, auth) {
    const { User } = await getDeps();
    const user = await User.findById(auth.session.userId).select("username displayName").lean();
    if (!user) return jsonError(401, "Debes iniciar sesión", { code: "AUTH_REQUIRED" });
    return jsonResponse({ username: user.username, displayName: user.displayName ?? null });
  };
}

/** PATCH: cambia el nombre público de autor. Requiere withAuth. */
export function createUpdateProfileHandler(getDeps) {
  return async function updateProfile(req, _ctx, auth) {
    const { User } = await getDeps();
    const body = await readJson(req);
    if (!body || typeof body !== "object" || !("displayName" in body)) {
      return jsonError(400, "Falta displayName", { requestId: auth.requestId });
    }
    const v = validateDisplayName(body.displayName);
    if (!v.ok) return jsonError(400, v.error, { requestId: auth.requestId });
    const update = v.value === null ? { $unset: { displayName: 1 } } : { $set: { displayName: v.value } };
    await User.updateOne({ _id: auth.session.userId }, update);
    await auth.audit("profile_updated", { status: 200 });
    return jsonResponse({ username: auth.session.username, displayName: v.value });
  };
}

/** Utilidad para server components: sesión válida o null. */
export async function getSessionFromCookieStore(cookieStore, deps) {
  const token = readSessionToken(cookieStore, deps.prod);
  if (!token) return null;
  await deps.connect();
  const v = await deps.sessions.validate(token);
  return v.status === "valid" ? v.session : null;
}
