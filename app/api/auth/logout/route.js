// POST /api/auth/logout — cierra la sesión actual (?all=1 cierra todas).
import { withAuth, getAuthDeps } from "@/lib/auth/guard";
import { createLogoutHandler } from "@/lib/auth/handlers";

export const runtime = "nodejs";

export const POST = withAuth(createLogoutHandler(async () => getAuthDeps()));
