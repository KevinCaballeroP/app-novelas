// POST /api/admin/novels/[id]/hide — «Ocultar»: pasa capítulos publicados a borrador
// { chapterIds: [...] }. No cambia el texto ni la posición: ninguna URL se mueve.
import { withAuth } from "@/lib/auth/guard";
import { jsonError, jsonResponse, readJson } from "@/lib/httpErrors";
import { hideChapters } from "@/lib/chapterImport";
import { importDeps } from "@/lib/importDeps";

export const runtime = "nodejs";

export const POST = withAuth(async (req, ctx, auth) => {
  const { id } = await ctx.params;
  const body = await readJson(req);
  if (!body || typeof body !== "object") return jsonError(400, "JSON no válido", { requestId: auth.requestId });
  const { status, body: out } = await hideChapters(importDeps(), { novelId: id, username: auth.session.username, chapterIds: body.chapterIds });
  if (status === 403) return auth.forbid(`hide:novel:${id}`);
  if (status === 200 && out.hidden) await auth.audit("content_hidden", { status, detail: `hide:novel:${id}:${out.hidden}` });
  return jsonResponse(out, { status });
});
