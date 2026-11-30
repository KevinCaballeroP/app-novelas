// POST /api/admin/novels/[id]/imports — importa capítulos al final de la novela (M1).
// GET  /api/admin/novels/[id]/imports — historial de importaciones de la novela.
import { withAuth } from "@/lib/auth/guard";
import { jsonError, jsonResponse, readJson } from "@/lib/httpErrors";
import { applyImport, listImports } from "@/lib/chapterImport";
import { importDeps } from "@/lib/importDeps";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = withAuth(async (req, ctx, auth) => {
  const { id } = await ctx.params;
  const body = await readJson(req);
  if (body === undefined) return jsonError(400, "JSON no válido", { requestId: auth.requestId });
  const { status, body: out } = await applyImport(importDeps(), { novelId: id, username: auth.session.username, body });
  if (status === 403) return auth.forbid(`import:novel:${id}`);
  if (status === 201) await auth.audit("content_imported", { status, detail: `import:${out.import.importId}:${out.added}` });
  if (status === 409) await auth.audit("conflict", { status, detail: `import:novel:${id}` });
  return jsonResponse(out, { status });
});

export const GET = withAuth(async (_req, ctx, auth) => {
  const { id } = await ctx.params;
  const { status, body } = await listImports(importDeps(), { novelId: id, username: auth.session.username });
  if (status === 403) return auth.forbid(`import:novel:${id}`);
  return jsonResponse(body, { status });
});
