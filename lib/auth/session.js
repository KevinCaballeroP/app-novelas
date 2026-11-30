// lib/auth/session.js
// Sesiones guardadas en el servidor (colección `sessions`). El modelo y el
// reloj se inyectan para poder probarlo sin MongoDB.

import {
  MAX_SESSIONS_PER_USER,
  SESSION_ABSOLUTE_MS,
  SESSION_IDLE_MS,
  SESSION_TOUCH_MS,
} from "./constants.js";
import { generateToken, hashToken } from "./tokens.js";

const ms = (d) => (d instanceof Date ? d.getTime() : new Date(d).getTime());
const truncate = (s, n) => (typeof s === "string" ? s.slice(0, n) : "");

export function createSessionStore({ Session, now = () => Date.now() }) {
  return {
    async create({ user, userAgent }) {
      const token = generateToken();
      const t = now();
      const absolute = t + SESSION_ABSOLUTE_MS;
      await Session.create({
        tokenHash: hashToken(token),
        userId: user._id,
        username: user.username,
        createdAt: new Date(t),
        lastSeenAt: new Date(t),
        expiresAt: new Date(Math.min(t + SESSION_IDLE_MS, absolute)),
        absoluteExpiresAt: new Date(absolute),
        userAgent: truncate(userAgent, 200),
      });

      // Como máximo MAX_SESSIONS_PER_USER sesiones; se borran las más antiguas.
      const all = await Session.find({ userId: user._id }).select("_id createdAt").lean();
      if (all.length > MAX_SESSIONS_PER_USER) {
        const old = all
          .sort((a, b) => ms(b.createdAt) - ms(a.createdAt))
          .slice(MAX_SESSIONS_PER_USER)
          .map((s) => s._id);
        await Session.deleteMany({ _id: { $in: old } });
      }

      return { token, maxAgeSec: SESSION_ABSOLUTE_MS / 1000 };
    },

    /**
     * @returns {{status:"valid", session}|{status:"invalid"}|{status:"expired", session}}
     */
    async validate(token) {
      if (!token) return { status: "invalid" };
      const doc = await Session.findOne({ tokenHash: hashToken(token) }).lean();
      if (!doc) return { status: "invalid" };

      const t = now();
      const session = { id: String(doc._id), userId: String(doc.userId), username: doc.username };
      if (ms(doc.expiresAt) <= t || ms(doc.absoluteExpiresAt) <= t) {
        await Session.deleteOne({ _id: doc._id });
        return { status: "expired", session };
      }

      if (t - ms(doc.lastSeenAt) >= SESSION_TOUCH_MS) {
        const expiresAt = Math.min(t + SESSION_IDLE_MS, ms(doc.absoluteExpiresAt));
        await Session.updateOne(
          { _id: doc._id },
          { $set: { lastSeenAt: new Date(t), expiresAt: new Date(expiresAt) } }
        );
      }
      return { status: "valid", session };
    },

    /** Borra la sesión del token; devuelve el usuario si existía. */
    async destroy(token) {
      if (!token) return null;
      const doc = await Session.findOneAndDelete({ tokenHash: hashToken(token) }).lean();
      return doc ? { userId: String(doc.userId), username: doc.username } : null;
    },

    async destroyAllForUser(userId) {
      const r = await Session.deleteMany({ userId });
      return r?.deletedCount ?? 0;
    },
  };
}
