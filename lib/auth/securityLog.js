// lib/auth/securityLog.js
// Registro básico de eventos de seguridad. Nunca guarda contraseñas, tokens,
// cookies ni cuerpos de petición: solo los campos de la lista blanca.
//
// Solo se guardan en MongoDB los eventos ligados a una cuenta o a un intento
// de login; los rechazos anónimos (sin sesión, origen ajeno) van solo al log
// del servidor para que nadie pueda llenar la base de datos con peticiones.

import { ipPrefix } from "./request.js";

export const PERSISTED_EVENTS = new Set([
  "login_ok",
  "login_fail",
  "login_locked",
  "logout",
  "logout_all",
  "session_expired",
  "forbidden",
  "conflict",
  "content_created",
  "content_deleted",
  "profile_updated",
  "content_imported",
  "content_published",
  "import_undone",
  "content_hidden",
]);

const str = (v, n) => (typeof v === "string" && v ? v.slice(0, n) : null);

export function sanitizeEvent(evt = {}, now = Date.now()) {
  return {
    type: str(evt.type, 40) || "unknown",
    username: str(evt.username, 254),
    ipPrefix: ipPrefix(evt.ip),
    userAgent: str(evt.userAgent, 200),
    method: str(evt.method, 10),
    path: str(evt.path, 200),
    status: Number.isInteger(evt.status) ? evt.status : null,
    requestId: str(evt.requestId, 40),
    detail: str(evt.detail, 200),
    createdAt: new Date(now),
  };
}

export function createSecurityLogger({ SecurityEvent, now = () => Date.now(), out = console } = {}) {
  return {
    async log(evt) {
      const doc = sanitizeEvent(evt, now());
      try {
        out.info?.(`[security] ${JSON.stringify({ ...doc, createdAt: undefined })}`);
      } catch {}
      if (!SecurityEvent || !PERSISTED_EVENTS.has(doc.type)) return;
      try {
        await SecurityEvent.create(doc);
      } catch (err) {
        out.error?.("[security] no se pudo guardar el evento", err?.message);
      }
    },
  };
}
