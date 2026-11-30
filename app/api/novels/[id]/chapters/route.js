import { connectToDB } from "@/lib/mongodb";
import { Novel } from "@/models/Novel";
import { getChapterIndex } from "@/lib/novelQueries";

// Índice ligero de capítulos (solo títulos, sin contenido).
export async function GET(req, ctx) {
  try {
    const { id } = await ctx.params;
    await connectToDB();
    const { status, body } = await getChapterIndex(Novel, id);
    return Response.json(body, { status });
  } catch (error) {
    console.error("❌ Error GET /api/novels/[id]/chapters:", error);
    return Response.json({ error: "Error al obtener el índice" }, { status: 500 });
  }
}
