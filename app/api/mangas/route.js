import { NextResponse } from "next/server";
import { connectToDB } from "@/lib/mongodb";
import Manga from "@/models/Manga";
import User from "@/models/User";
import { withAuth } from "@/lib/auth/guard";
import { withPublicAuthors } from "@/lib/authorNames";
import { checkMangaPayload } from "@/lib/validation";
import { jsonError, readJson } from "@/lib/httpErrors";

export async function GET() {
  try {
    await connectToDB();

    const mangas = await Manga.find().sort({ createdAt: -1 }).lean();
    // Público: se sustituye el usuario de acceso por el nombre público.
    return NextResponse.json(await withPublicAuthors(User, mangas));
  } catch (error) {
    console.error("GET /api/mangas error:", error);
    return NextResponse.json({ error: "Error interno del servidor" }, { status: 500 });
  }
}

export const POST = withAuth(async (req, _ctx, auth) => {
  try {
    await connectToDB();
    const body = await readJson(req);
    const invalid = checkMangaPayload(body);
    if (invalid) return jsonError(400, invalid, { requestId: auth.requestId });

    const manga = await Manga.create({
      title: body.title,
      description: body.description || "",
      author: auth.session.username, // siempre el usuario de la sesión
      coverUrl: body.coverUrl || "",
      genres: body.genres || [],
      chapters: body.chapters || [],
      pages: body.pages || [], // compatibilidad vieja
      published: body.published ?? false,
      visibility: body.visibility || "draft",
      aiGenerated: body.aiGenerated ?? true,
      sourceChapters: body.sourceChapters || [],
    });

    await auth.audit("content_created", { status: 201, detail: `manga:${manga._id}` });
    return NextResponse.json({ ok: true, manga }, { status: 201 });
  } catch (error) {
    console.error("POST /api/mangas error:", error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
});
