// lib/auth/request.js
// Utilidades sobre la petición: IP del cliente y comprobación de origen (CSRF).

import { isIP } from "node:net";
import { SAFE_METHODS } from "./constants.js";

/** IP del cliente. En Vercel, x-forwarded-for la fija la plataforma. */
export function getClientIp(req) {
  const xff = req.headers.get("x-forwarded-for");
  const candidates = [xff ? xff.split(",")[0] : null, req.headers.get("x-real-ip")];
  for (const c of candidates) {
    const ip = c?.trim();
    if (ip && isIP(ip)) return ip;
  }
  return "unknown";
}

/** IP recortada para el registro: /24 en IPv4, /48 en IPv6. */
export function ipPrefix(ip) {
  if (typeof ip !== "string") return "unknown";
  const v4 = ip.startsWith("::ffff:") ? ip.slice(7) : ip;
  if (isIP(v4) === 4) return v4.split(".").slice(0, 3).join(".") + ".0/24";
  if (isIP(ip) === 6) {
    const head = ip.split("::")[0].split(":").filter(Boolean).slice(0, 3);
    while (head.length < 3) head.push("0");
    return head.join(":") + "::/48";
  }
  return "unknown";
}

export const isSafeMethod = (method) => SAFE_METHODS.has(String(method).toUpperCase());

/**
 * Protección CSRF para métodos que modifican datos: la petición debe venir de
 * la propia aplicación. Se exige Origin igual al host; si el navegador no
 * envía Origin, se acepta Sec-Fetch-Site: same-origin. Sin ninguna → rechazo.
 */
export function checkSameOrigin(req) {
  if (isSafeMethod(req.method)) return { ok: true };
  const hosts = new Set(
    [req.headers.get("host"), req.headers.get("x-forwarded-host")]
      .filter(Boolean)
      .flatMap((h) => h.split(","))
      .map((h) => h.trim().toLowerCase())
  );
  const origin = req.headers.get("origin");
  if (origin) {
    if (origin === "null") return { ok: false, reason: "origin-null" };
    try {
      const host = new URL(origin).host.toLowerCase();
      return hosts.has(host) ? { ok: true } : { ok: false, reason: "origin-mismatch" };
    } catch {
      return { ok: false, reason: "origin-invalid" };
    }
  }
  if (req.headers.get("sec-fetch-site") === "same-origin") return { ok: true };
  return { ok: false, reason: "origin-missing" };
}

export function requestInfo(req) {
  let path = "";
  try {
    path = new URL(req.url).pathname;
  } catch {}
  return {
    method: req.method,
    path: path.slice(0, 200),
    ip: getClientIp(req),
    userAgent: (req.headers.get("user-agent") || "").slice(0, 200),
  };
}
