// POST /api/admin/novels/[id]/publish — publica borradores concretos { chapterIds: [...] }.
import { withAuth } from "@/lib/auth/guard";
import { jsonError, jsonResponse, readJson } from "@/lib/httpErrors";
import { publishChapters } from "@/lib/chapterImport";
import { importDeps } from "@/lib/importDeps";

export const runtime = "nodejs";

export const POST = withAuth(async (req, ctx, auth) => {
  const { id } = await ctx.params;
  const body = await readJson(req);
  if (!body || typeof body !== "object") return jsonError(400, "JSON no válido", { requestId: auth.requestId });
  const { status, body: out } = await publishChapters(importDeps(), { novelId: id, username: auth.session.username, chapterIds: body.chapterIds });
  if (status === 403) return auth.forbid(`publish:novel:${id}`);
  if (status === 200 && out.published) await auth.audit("content_published", { status, detail: `publish:novel:${id}:${out.published}` });
  return jsonResponse(out, { status });
});
