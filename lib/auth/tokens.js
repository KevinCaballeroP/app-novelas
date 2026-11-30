// lib/auth/tokens.js
import { createHash, randomBytes } from "node:crypto";

export const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/; // 32 bytes en base64url

/** Token de sesión opaco (32 bytes aleatorios). Solo lo conoce el navegador. */
export function generateToken() {
  return randomBytes(32).toString("base64url");
}

export function sha256(text) {
  return createHash("sha256").update(String(text)).digest("hex");
}

/** En la base de datos solo se guarda el hash del token, nunca el token. */
export const hashToken = (token) => sha256(`session:${token}`);
