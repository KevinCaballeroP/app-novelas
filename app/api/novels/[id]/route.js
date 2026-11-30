import { connectToDB } from "@/lib/mongodb";
import { Novel } from "@/models/Novel";
import User from "@/models/User";
import { NextResponse } from "next/server";
import { isValidNovelId, withPublicChapters } from "@/lib/novelQueries";
import { withPublicAuthor } from "@/lib/authorNames";
import { withAuth } from "@/lib/auth/guard";
import { deleteNovel, updateNovel } from "@/lib/novelMutations";
import { internalError, jsonError, newRequestId, readJson } from "@/lib/httpErrors";

// Obtener una novela por ID (público, sin el usuario de acceso del autor)
export async function GET(req, ctx) {
  try {
    const { id } = await ctx.params;
    if (!isValidNovelId(id)) {
      return NextResponse.json({ error: "ID no válido" }, { status: 400 });
    }
    await connectToDB();
    const novel = await Novel.findById(id).lean();
    if (!novel) {
      return NextResponse.json({ error: "Novela no encontrada" }, { status: 404 });
    }
    return NextResponse.json(await withPublicAuthor(User, withPublicChapters(novel)));
  } catch (error) {
    return internalError(error, newRequestId(), "GET /api/novels/[id]");
  }
}

// Actualizar novela (dueño + control de versión)
export const PUT = withAuth(async (req, ctx, auth) => {
  const { id } = await ctx.params;
  const body = await readJson(req);
  if (body === undefined) return jsonError(400, "JSON no válido", { requestId: auth.requestId });
  const { status, body: out } = await updateNovel(Novel, id, body, auth.session.username);
  if (status === 403) return auth.forbid(`novel:${id}`);
  if (status === 409) await auth.audit("conflict", { status, detail: `novel:${id}` });
  return NextResponse.json(out, { status });
});

// Eliminar novela (dueño)
export const DELETE = withAuth(async (_req, ctx, auth) => {
  const { id } = await ctx.params;
  const { status, body: out } = await deleteNovel(Novel, id, auth.session.username);
  if (status === 403) return auth.forbid(`novel:${id}`);
  if (status === 200) await auth.audit("content_deleted", { status, detail: `novel:${id}` });
  return NextResponse.json(out, { status });
});
