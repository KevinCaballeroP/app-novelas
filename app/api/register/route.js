// POST /api/register — registro público CERRADO.
// Las cuentas nuevas se crean con el procedimiento administrativo
// `node scripts/accounts.mjs create <usuario>` (ver docs/seguridad.md).
import { jsonError, newRequestId } from "@/lib/httpErrors";
import { requestInfo } from "@/lib/auth/request";

export async function POST(req) {
  const requestId = newRequestId();
  console.info(`[security] ${JSON.stringify({ type: "register_blocked", ...requestInfo(req), ip: undefined, requestId })}`);
  return jsonError(403, "El registro público está desactivado.", { code: "REGISTRATION_CLOSED", requestId });
}
