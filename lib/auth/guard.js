// lib/auth/guard.js
// Conecta guardCore y los manejadores con los modelos reales de MongoDB.
import { connectToDB } from "@/lib/mongodb";
import User from "@/models/User";
import Session from "@/models/Session";
import LoginAttempt from "@/models/LoginAttempt";
import SecurityEvent from "@/models/SecurityEvent";
import { createWithAuth } from "./guardCore.js";
import { createSessionStore } from "./session.js";
import { createLoginRateLimiter } from "./rateLimit.js";
import { createSecurityLogger } from "./securityLog.js";
import { getSessionFromCookieStore } from "./handlers.js";
import { isProduction } from "./cookies.js";

let deps;
export function getAuthDeps() {
  deps ??= {
    connect: connectToDB,
    User,
    sessions: createSessionStore({ Session }),
    limiter: createLoginRateLimiter({ LoginAttempt }),
    logger: createSecurityLogger({ SecurityEvent }),
    prod: isProduction(),
  };
  return deps;
}

export const withAuth = createWithAuth(async () => getAuthDeps());

/** Para server components (layout del admin): sesión válida o null. */
export async function getServerSession() {
  const { cookies } = await import("next/headers");
  return getSessionFromCookieStore(await cookies(), getAuthDeps());
}
