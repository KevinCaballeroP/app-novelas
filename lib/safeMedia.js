// lib/safeMedia.js
// Descarga segura de imágenes, vídeos y audios para la generación de vídeo y
// voz (protección contra SSRF).
//
// Orígenes permitidos, según los flujos reales de la aplicación:
//   - "user": URLs que llegan en la petición (imágenes de paneles, vídeos
//     manuales). Hoy todas son de la cuenta propia de Cloudinary
//     (https://res.cloudinary.com/<CLOUDINARY_CLOUD_NAME>/...). También se
//     aceptan data: URLs, pero solo de tipos multimedia y con tamaño máximo.
//   - "ai-server": audio_url que devuelve el servidor FastAPI local
//     (AI_SERVER_URL, por defecto http://localhost:8000), solo bajo /static/.
//     Nunca procede directamente de la petición del navegador.
//
// Además: https obligatorio para "user", redirecciones revalidadas una a una
// (máx. 3), rechazo de direcciones internas tras resolver DNS, comprobación
// de Content-Type y límite de tamaño durante la descarga.

import fs from "node:fs";
import { lookup as dnsLookup } from "node:dns/promises";
import { isIP } from "node:net";

const MB = 1024 * 1024;
export const MEDIA_LIMITS = { image: 20 * MB, video: 200 * MB, audio: 50 * MB };
const DATA_TYPES = {
  image: ["image/png", "image/jpeg", "image/jpg", "image/webp", "image/gif"],
  video: ["video/mp4", "video/webm", "video/quicktime"],
  audio: ["audio/mpeg", "audio/mp3", "audio/wav", "audio/x-wav", "audio/ogg", "audio/webm"],
};
const MAX_REDIRECTS = 3;
const TIMEOUT_MS = 20000;

export class MediaPolicyError extends Error {
  constructor(message) {
    super(message);
    this.name = "MediaPolicyError";
  }
}

export function aiServerOrigin(env = process.env) {
  try {
    return new URL(env.AI_SERVER_URL || "http://localhost:8000").origin;
  } catch {
    return "http://localhost:8000";
  }
}

/** true para loopback, redes privadas, link-local, CGNAT, multicast, etc. */
export function isPrivateAddress(ip) {
  const v = isIP(ip);
  if (v === 4) {
    const [a, b] = ip.split(".").map(Number);
    return (
      a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0) ||
      (a === 198 && (b === 18 || b === 19))
    );
  }
  if (v === 6) {
    const x = ip.toLowerCase();
    if (x === "::" || x === "::1") return true;
    if (x.startsWith("::ffff:")) return isPrivateAddress(x.slice(7));
    return /^(fc|fd|fe8|fe9|fea|feb|ff)/.test(x);
  }
  return true; // lo que no es una IP válida se trata como no seguro
}

/** Valida una URL contra la política. Devuelve el objeto URL o lanza MediaPolicyError. */
export function checkUrlPolicy(raw, { policy, env = process.env }) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new MediaPolicyError("URL de medio no válida");
  }
  if (url.username || url.password) throw new MediaPolicyError("URL con credenciales no permitida");

  if (policy === "user") {
    if (url.protocol !== "https:" || url.hostname !== "res.cloudinary.com" || (url.port && url.port !== "443")) {
      throw new MediaPolicyError("Origen de medio no permitido (solo Cloudinary)");
    }
    const cloud = env.CLOUDINARY_CLOUD_NAME;
    if (cloud && url.pathname.split("/")[1] !== cloud) {
      throw new MediaPolicyError("Origen de medio no permitido (otra cuenta de Cloudinary)");
    }
    return url;
  }
  if (policy === "ai-server") {
    if (url.origin !== aiServerOrigin(env) || !url.pathname.startsWith("/static/") || url.pathname.includes("..")) {
      throw new MediaPolicyError("Origen de audio no permitido");
    }
    return url;
  }
  throw new MediaPolicyError("Política de medios desconocida");
}

/** Decodifica un data: URL comprobando tipo y tamaño. */
export function decodeDataUrl(raw, kind) {
  const m = /^data:([a-z0-9.+/-]+)(;[a-z0-9=.+-]+)*;base64,/i.exec(raw.slice(0, 200));
  if (!m) throw new MediaPolicyError("data: URL no válida (se requiere base64)");
  const type = m[1].toLowerCase();
  if (!DATA_TYPES[kind]?.includes(type)) throw new MediaPolicyError(`Tipo ${type} no permitido para ${kind}`);
  const b64 = raw.slice(m[0].length);
  if (Math.floor((b64.length * 3) / 4) > MEDIA_LIMITS[kind]) throw new MediaPolicyError("Archivo demasiado grande");
  return Buffer.from(b64, "base64");
}

async function assertPublicHost(hostname, lookup) {
  const addrs = isIP(hostname) ? [{ address: hostname }] : await lookup(hostname, { all: true });
  if (!addrs.length || addrs.some((a) => isPrivateAddress(a.address))) {
    throw new MediaPolicyError("El destino resuelve a una dirección interna");
  }
}

function contentTypeOk(type, kind) {
  const t = String(type || "").split(";")[0].trim().toLowerCase();
  return t.startsWith(`${kind}/`) || t === "application/octet-stream" || (kind === "audio" && t === "video/mp4");
}

/**
 * Descarga un medio a outputPath aplicando la política.
 * @param {{policy:"user"|"ai-server", kind:"image"|"video"|"audio"}} opts
 */
export async function fetchMediaToFile(raw, outputPath, opts) {
  const { policy, kind, fetchImpl = fetch, lookup = dnsLookup, env = process.env, retries = 3 } = opts;
  if (!MEDIA_LIMITS[kind]) throw new MediaPolicyError("Tipo de medio desconocido");
  if (typeof raw !== "string" || !raw) throw new Error("El archivo está vacío");

  if (raw.startsWith("data:")) {
    if (policy !== "user") throw new MediaPolicyError("data: no permitido en este flujo");
    fs.writeFileSync(outputPath, decodeDataUrl(raw, kind));
    return;
  }

  let lastError;
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      await downloadOnce(raw, outputPath, { policy, kind, fetchImpl, lookup, env });
      return;
    } catch (err) {
      if (err instanceof MediaPolicyError) throw err; // no se reintenta
      lastError = err;
      console.error(`❌ Intento ${attempt} falló descargando ${kind}:`, err?.message);
      if (attempt < retries) await new Promise((r) => setTimeout(r, 400 * attempt));
    }
  }
  throw new Error(`No se pudo descargar ${kind} después de ${retries} intentos. ${lastError?.message || ""}`);
}

async function downloadOnce(raw, outputPath, { policy, kind, fetchImpl, lookup, env }) {
  let current = raw;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const url = checkUrlPolicy(current, { policy, env });
    if (policy === "user") await assertPublicHost(url.hostname, lookup);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const res = await fetchImpl(url.href, { redirect: "manual", signal: controller.signal, cache: "no-store" });

      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get("location");
        if (!location) throw new Error(`Redirección ${res.status} sin destino`);
        current = new URL(location, url).href; // se revalida en la siguiente vuelta
        continue;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status} al descargar archivo`);
      if (!contentTypeOk(res.headers.get("content-type"), kind)) {
        throw new MediaPolicyError(`Tipo de contenido inesperado para ${kind}`);
      }
      const declared = Number(res.headers.get("content-length") || 0);
      if (declared > MEDIA_LIMITS[kind]) throw new MediaPolicyError("Archivo demasiado grande");

      const chunks = [];
      let total = 0;
      for await (const chunk of res.body) {
        total += chunk.length;
        if (total > MEDIA_LIMITS[kind]) {
          controller.abort();
          throw new MediaPolicyError("Archivo demasiado grande");
        }
        chunks.push(chunk);
      }
      fs.writeFileSync(outputPath, Buffer.concat(chunks));
      return;
    } finally {
      clearTimeout(timer);
    }
  }
  throw new MediaPolicyError("Demasiadas redirecciones");
}
