import { connectToDB } from "@/lib/mongodb";
import { Novel } from "@/models/Novel";
import { getChapterByIndex } from "@/lib/novelQueries";

// Un solo capítulo por posición (la misma que usan las URL /novel/[id]/[n]).
export async function GET(req, ctx) {
  try {
    const { id, index } = await ctx.params;
    await connectToDB();
    const { status, body } = await getChapterByIndex(Novel, id, index);
    return Response.json(body, { status });
  } catch (error) {
    console.error("❌ Error GET /api/novels/[id]/chapters/[index]:", error);
    return Response.json({ error: "Error al obtener el capítulo" }, { status: 500 });
  }
}
