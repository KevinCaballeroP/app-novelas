// GET /api/auth/me — cuenta actual.  PATCH — cambia el nombre público de autor.
import { withAuth, getAuthDeps } from "@/lib/auth/guard";
import { createMeHandler, createUpdateProfileHandler } from "@/lib/auth/handlers";

export const runtime = "nodejs";

export const GET = withAuth(createMeHandler(async () => getAuthDeps()));
export const PATCH = withAuth(createUpdateProfileHandler(async () => getAuthDeps()));
