// lib/httpErrors.js
// Respuestas de error uniformes. Al cliente solo le llegan mensajes genéricos
// y un identificador de petición; el detalle técnico se queda en el log del
// servidor con ese mismo identificador.

import { randomUUID } from "node:crypto";

export const newRequestId = () => randomUUID().slice(0, 8);

const NO_STORE = { "Cache-Control": "no-store" };

export function jsonResponse(body, { status = 200, headers = {} } = {}) {
  return Response.json(body, { status, headers: { ...NO_STORE, ...headers } });
}

export function jsonError(status, error, { code, requestId, headers, extra } = {}) {
  const body = { error };
  if (code) body.code = code;
  if (requestId) body.requestId = requestId;
  if (extra) Object.assign(body, extra);
  return jsonResponse(body, { status, headers });
}

export function internalError(err, requestId, where = "") {
  console.error(`[${requestId}] ${where}`, err);
  return jsonError(500, "Error interno del servidor", { requestId });
}

/** Lee el cuerpo JSON; devuelve undefined si no es JSON válido. */
export async function readJson(req) {
  try {
    return await req.json();
  } catch {
    return undefined;
  }
}
