// models/Session.js
// Sesiones de administración. Solo se guarda el hash SHA-256 del token.
// autoCreate/autoIndex desactivados: la colección y sus índices se crean con
// la migración reversible scripts/migrations/2026-11-auth-collections.mjs.
import mongoose from "mongoose";

const SessionSchema = new mongoose.Schema(
  {
    tokenHash: { type: String, required: true },
    userId: { type: mongoose.Schema.Types.ObjectId, required: true },
    username: { type: String, required: true },
    createdAt: { type: Date, required: true },
    lastSeenAt: { type: Date, required: true },
    expiresAt: { type: Date, required: true },
    absoluteExpiresAt: { type: Date, required: true },
    userAgent: { type: String, default: "" },
  },
  { collection: "sessions", autoCreate: false, autoIndex: false, versionKey: false }
);

SessionSchema.index({ tokenHash: 1 }, { unique: true });
SessionSchema.index({ userId: 1 });
SessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export default mongoose.models.Session || mongoose.model("Session", SessionSchema);
