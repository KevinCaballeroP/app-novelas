// POST /api/admin/novels/[id]/imports/[importId]/undo — deshace una importación
// solo si es seguro (sus capítulos son los últimos, siguen en borrador y sin editar).
import { withAuth } from "@/lib/auth/guard";
import { jsonResponse } from "@/lib/httpErrors";
import { undoImport } from "@/lib/chapterImport";
import { importDeps } from "@/lib/importDeps";

export const runtime = "nodejs";

export const POST = withAuth(async (_req, ctx, auth) => {
  const { id, importId } = await ctx.params;
  const { status, body } = await undoImport(importDeps(), { novelId: id, username: auth.session.username, importId });
  if (status === 403) return auth.forbid(`import:${importId}`);
  if (status === 200) await auth.audit("import_undone", { status, detail: `undo-import:${importId}:${body.undone}` });
  return jsonResponse(body, { status });
});
