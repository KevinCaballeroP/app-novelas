// POST /api/login — inicio de sesión con cookie HttpOnly.
// Pública, pero con comprobación de origen, validación y límite de intentos.
import { createLoginHandler } from "@/lib/auth/handlers";
import { getAuthDeps } from "@/lib/auth/guard";

export const runtime = "nodejs";

export const POST = createLoginHandler(async () => getAuthDeps());
