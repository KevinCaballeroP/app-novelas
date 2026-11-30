import { NextResponse } from "next/server";
import { connectToDB } from "@/lib/mongodb";
import Manga from "@/models/Manga";
import User from "@/models/User";
import { withAuth } from "@/lib/auth/guard";
import { withPublicAuthor } from "@/lib/authorNames";
import { loadOwned } from "@/lib/novelMutations";
import { checkMangaPayload } from "@/lib/validation";
import { jsonError } from "@/lib/httpErrors";

// Comprueba que el manga existe y pertenece al usuario de la sesión.
async function denyUnlessOwner(id, auth) {
  const owned = await loadOwned(Manga, id, auth.session.username);
  if (owned.status === 403) return auth.forbid(`manga:${id}`);
  if (owned.status !== 200) return NextResponse.json(owned.body, { status: owned.status });
  return null;
}

export async function GET(req, context) {
  try {
    await connectToDB();

    const { id } = await context.params;
    const manga = await Manga.findById(id).lean();

    if (!manga) {
      return NextResponse.json({ error: "Manga no encontrado" }, { status: 404 });
    }

    return NextResponse.json(await withPublicAuthor(User, manga));
  } catch (error) {
    console.error("GET /api/mangas/[id] error:", error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

export const PUT = withAuth(async (req, context, auth) => {
  try {
    await connectToDB();

    const { id } = await context.params;
    const denied = await denyUnlessOwner(id, auth);
    if (denied) return denied;

    const body = await req.json();
    const invalid = checkMangaPayload(body);
    if (invalid) return jsonError(400, invalid, { requestId: auth.requestId });

    const cleanPanels = (panels = []) =>
      panels.map((panel) => ({
        ...panel,

        // No guardar base64 pesado en Mongo
        generatedFrames: [],

        // Guardar solo datos ligeros de debug
        renderMeta: panel.renderMeta
          ? {
              steps: panel.renderMeta.steps,
              guidance: panel.renderMeta.guidance,
              lora_scale: panel.renderMeta.lora_scale,
              worldMode: panel.renderMeta.worldMode,
              sceneFocus: panel.renderMeta.sceneFocus,
            }
          : null,
      }));

    const cleanPages = (pages = []) =>
      pages.map((page) => ({
        ...page,
        panels: cleanPanels(page.panels || []),
      }));

    const cleanChapters = (chapters = []) =>
      chapters.map((chapter) => ({
        ...chapter,
        pages: cleanPages(chapter.pages || []),
      }));

    const manga = await Manga.findByIdAndUpdate(
      id,
      {
        $set: {
          title: body.title,
          description: body.description || "",
          author: auth.session.username, // no se puede transferir a otro usuario
          coverUrl: body.coverUrl || "",
          genres: body.genres || [],
          chapters: cleanChapters(body.chapters || []),
          pages: cleanPages(body.pages || []),
          published: body.published ?? false,
          visibility: body.visibility || "draft",
          aiGenerated: body.aiGenerated ?? true,
          sourceChapters: body.sourceChapters || [],
        },
      },
      {
        new: true,
        runValidators: true,
      }
    );

    if (!manga) {
      return NextResponse.json({ error: "Manga no encontrado" }, { status: 404 });
    }

    return NextResponse.json({ ok: true, manga });
  } catch (error) {
    console.error("PUT /api/mangas/[id] error:", error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
});

export const DELETE = withAuth(async (req, context, auth) => {
  try {
    await connectToDB();

    const { id } = await context.params;
    const denied = await denyUnlessOwner(id, auth);
    if (denied) return denied;

    const manga = await Manga.findOneAndDelete({ _id: id, author: auth.session.username });

    if (!manga) {
      return NextResponse.json({ error: "Manga no encontrado" }, { status: 404 });
    }

    await auth.audit("content_deleted", { status: 200, detail: `manga:${id}` });
    return NextResponse.json({ ok: true, message: "Manga eliminado" });
  } catch (error) {
    console.error("DELETE /api/mangas/[id] error:", error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
});
