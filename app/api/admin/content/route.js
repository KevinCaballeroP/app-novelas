// GET /api/admin/content — novelas y mangas del usuario de la sesión, completos
// (con capítulos), para el panel de administración. Filtrado en el servidor.
import { withAuth } from "@/lib/auth/guard";
import { jsonResponse } from "@/lib/httpErrors";
import { Novel } from "@/models/Novel";
import Manga from "@/models/Manga";
import User from "@/models/User";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = withAuth(async (_req, _ctx, { session }) => {
  const [novels, mangas, user] = await Promise.all([
    Novel.find({ author: session.username }).lean(),
    Manga.find({ author: session.username }).sort({ createdAt: -1 }).lean(),
    User.findById(session.userId).select("username displayName").lean(),
  ]);
  return jsonResponse({
    user: { username: session.username, displayName: user?.displayName ?? null },
    novels,
    mangas,
  });
});
