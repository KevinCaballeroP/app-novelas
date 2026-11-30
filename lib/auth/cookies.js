// lib/auth/cookies.js
// Cookie de sesión: HttpOnly, SameSite=Lax y, en producción, Secure con el
// prefijo __Host- (obliga a Secure, Path=/ y sin Domain).

import { TOKEN_RE } from "./tokens.js";

export const isProduction = (env = process.env) => env.NODE_ENV === "production";

export function sessionCookieName(prod = isProduction()) {
  return prod ? "__Host-spt_session" : "spt_session";
}

export function serializeSessionCookie(token, { maxAgeSec, prod = isProduction() }) {
  const parts = [
    `${sessionCookieName(prod)}=${token}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${Math.max(0, Math.floor(maxAgeSec))}`,
  ];
  if (prod) parts.push("Secure");
  return parts.join("; ");
}

export function serializeClearCookie({ prod = isProduction() } = {}) {
  const parts = [
    `${sessionCookieName(prod)}=`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    "Max-Age=0",
    "Expires=Thu, 01 Jan 1970 00:00:00 GMT",
  ];
  if (prod) parts.push("Secure");
  return parts.join("; ");
}

export function parseCookieHeader(header) {
  const out = new Map();
  if (typeof header !== "string") return out;
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i < 1) continue;
    const name = part.slice(0, i).trim();
    if (!out.has(name)) out.set(name, part.slice(i + 1).trim());
  }
  return out;
}

/**
 * Lee el token de sesión de una Request o de un almacén de cookies de Next
 * (objeto con get(name)). Devuelve null si falta o tiene un formato inválido.
 */
export function readSessionToken(source, prod = isProduction()) {
  const name = sessionCookieName(prod);
  let value = null;
  if (source?.headers?.get) {
    value = parseCookieHeader(source.headers.get("cookie")).get(name) ?? null;
  } else if (typeof source?.get === "function") {
    value = source.get(name)?.value ?? null;
  }
  return typeof value === "string" && TOKEN_RE.test(value) ? value : null;
}
