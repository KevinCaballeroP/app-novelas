import { connectToDB } from "@/lib/mongodb";
import { Novel } from "@/models/Novel";
import User from "@/models/User";
import { NextResponse } from "next/server";
import { getNovelSummaries, withPublicChapters } from "@/lib/novelQueries";
import { withPublicAuthors } from "@/lib/authorNames";
import { withAuth } from "@/lib/auth/guard";
import { createNovel } from "@/lib/novelMutations";
import { internalError, jsonError, newRequestId, readJson } from "@/lib/httpErrors";

// GET público. El usuario de acceso (author) se sustituye por el nombre
// público (authorName). El administrador usa /api/admin/content.
export async function GET(req) {
  try {
    await connectToDB();

    // ?view=summary → listado ligero para la portada (sin texto de capítulos).
    if (req?.nextUrl?.searchParams.get("view") === "summary") {
      const { status, body } = await getNovelSummaries(Novel);
      const out = status === 200 ? await withPublicAuthors(User, body) : body;
      return NextResponse.json(out, { status });
    }

    const novels = (await Novel.find().lean()).map(withPublicChapters);
    return NextResponse.json(await withPublicAuthors(User, novels));
  } catch (error) {
    return internalError(error, newRequestId(), "GET /api/novels");
  }
}

// POST protegido: el autor siempre es el usuario de la sesión.
export const POST = withAuth(async (req, _ctx, auth) => {
  const body = await readJson(req);
  if (body === undefined) return jsonError(400, "JSON no válido", { requestId: auth.requestId });
  const { status, body: out } = await createNovel(Novel, body, auth.session.username);
  if (status === 200) await auth.audit("content_created", { status, detail: `novel:${out._id}` });
  return NextResponse.json(out, { status });
});
