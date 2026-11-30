// lib/auth/rateLimit.js
// Límite de intentos de login guardado en MongoDB (colección `loginattempts`),
// porque en Vercel cada función es independiente y un contador en memoria no
// sirve. Las claves son hashes: no se guarda el usuario ni la IP en claro.

import {
  IP_LOCK_MS,
  IP_MAX_FAILURES,
  LOGIN_WINDOW_MS,
  USER_IP_LOCK_MS,
  USER_IP_MAX_FAILURES,
} from "./constants.js";
import { sha256 } from "./tokens.js";

const ms = (d) => (d ? new Date(d).getTime() : 0);
const norm = (u) => String(u ?? "").trim().toLowerCase();

export function attemptKeys(username, ip) {
  return {
    userIp: sha256(`login:u:${norm(username)}|ip:${ip}`),
    ip: sha256(`login:ip:${ip}`),
    user: sha256(`login:u:${norm(username)}`),
  };
}

export function createLoginRateLimiter({ LoginAttempt, now = () => Date.now() }) {
  const rules = (k) => [
    { key: k.userIp, kind: "user-ip", max: USER_IP_MAX_FAILURES, lock: USER_IP_LOCK_MS, userHash: k.user },
    { key: k.ip, kind: "ip", max: IP_MAX_FAILURES, lock: IP_LOCK_MS, userHash: null },
  ];

  return {
    async check({ username, ip }) {
      const k = attemptKeys(username, ip);
      const docs = await LoginAttempt.find({ key: { $in: [k.userIp, k.ip] } }).lean();
      const t = now();
      const until = Math.max(0, ...docs.map((d) => ms(d.lockedUntil)).filter((u) => u > t));
      return until ? { allowed: false, retryAfterSec: Math.ceil((until - t) / 1000) } : { allowed: true };
    },

    /** Registra un fallo; devuelve lockedNow=true si este fallo provoca un bloqueo. */
    async recordFailure({ username, ip }) {
      const t = now();
      let lockedNow = false;
      for (const r of rules(attemptKeys(username, ip))) {
        const doc = await LoginAttempt.findOne({ key: r.key }).lean();
        const wasLocked = doc && ms(doc.lockedUntil) > t;
        const fresh =
          !doc || t - ms(doc.firstFailureAt) > LOGIN_WINDOW_MS || (doc.lockedUntil && !wasLocked);
        const failures = fresh ? 1 : (doc.failures || 0) + 1;
        const firstFailureAt = fresh ? t : ms(doc.firstFailureAt);
        const lockedUntil = failures >= r.max ? t + r.lock : null;
        if (lockedUntil && !wasLocked) lockedNow = true;
        await LoginAttempt.updateOne(
          { key: r.key },
          {
            $set: {
              key: r.key,
              kind: r.kind,
              userHash: r.userHash,
              failures,
              firstFailureAt: new Date(firstFailureAt),
              lockedUntil: lockedUntil ? new Date(lockedUntil) : null,
              expiresAt: new Date(Math.max(firstFailureAt + LOGIN_WINDOW_MS, lockedUntil || 0)),
            },
          },
          { upsert: true }
        );
      }
      return { lockedNow };
    },

    async recordSuccess({ username, ip }) {
      await LoginAttempt.deleteOne({ key: attemptKeys(username, ip).userIp });
    },
  };
}
