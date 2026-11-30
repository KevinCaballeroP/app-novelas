// lib/auth/guardCore.js
// Envoltorio para rutas protegidas. Por cada petición:
//   1. métodos que modifican datos → comprobación de origen (CSRF)
//   2. cookie de sesión → sesión válida en MongoDB (si no, 401)
//   3. ejecuta el manejador con { session, requestId, logger, forbid }
//   4. cualquier excepción → 500 genérico con requestId (detalle solo en el log)
//
// No importa Mongoose ni Next: las dependencias llegan por getDeps() para
// poder probarlo sin base de datos.

import { serializeClearCookie } from "./cookies.js";
import { readSessionToken } from "./cookies.js";
import { checkSameOrigin, isSafeMethod, requestInfo } from "./request.js";
import { internalError, jsonError, newRequestId } from "../httpErrors.js";

export function createWithAuth(getDeps) {
  return function withAuth(handler) {
    return async function guarded(req, ctx) {
      const requestId = newRequestId();
      const info = requestInfo(req);
      let deps;
      try {
        deps = await getDeps();
      } catch (err) {
        return internalError(err, requestId, "withAuth:getDeps");
      }
      const { logger, prod } = deps;

      if (!isSafeMethod(req.method)) {
        const origin = checkSameOrigin(req);
        if (!origin.ok) {
          await logger.log({ type: "csrf_blocked", ...info, status: 403, requestId, detail: origin.reason });
          return jsonError(403, "Origen de la petición no permitido", { code: "BAD_ORIGIN", requestId });
        }
      }

      const token = readSessionToken(req, prod);
      if (!token) {
        await logger.log({ type: "unauthorized", ...info, status: 401, requestId });
        return jsonError(401, "Debes iniciar sesión", { code: "AUTH_REQUIRED", requestId });
      }

      try {
        await deps.connect();
        const v = await deps.sessions.validate(token);
        if (v.status !== "valid") {
          const expired = v.status === "expired";
          await logger.log({
            type: expired ? "session_expired" : "unauthorized",
            ...info,
            username: v.session?.username,
            status: 401,
            requestId,
          });
          return jsonError(401, expired ? "Tu sesión ha caducado" : "Debes iniciar sesión", {
            code: expired ? "SESSION_EXPIRED" : "AUTH_REQUIRED",
            requestId,
            headers: { "Set-Cookie": serializeClearCookie({ prod }) },
          });
        }

        const session = v.session;
        const forbid = async (detail) => {
          await logger.log({ type: "forbidden", ...info, username: session.username, status: 403, requestId, detail });
          return jsonError(403, "No tienes permiso para esta acción", { code: "FORBIDDEN", requestId });
        };
        const audit = (type, extra = {}) =>
          logger.log({ type, ...info, username: session.username, requestId, ...extra });

        return await handler(req, ctx, { session, requestId, logger, forbid, audit, token });
      } catch (err) {
        return internalError(err, requestId, `${info.method} ${info.path}`);
      }
    };
  };
}
