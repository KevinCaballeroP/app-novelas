// models/LoginAttempt.js
// Contadores de intentos fallidos de login. Claves = hashes (sin usuario ni IP en claro).
import mongoose from "mongoose";

const LoginAttemptSchema = new mongoose.Schema(
  {
    key: { type: String, required: true },
    kind: { type: String, enum: ["user-ip", "ip"], required: true },
    userHash: { type: String, default: null },
    failures: { type: Number, default: 0 },
    firstFailureAt: { type: Date, required: true },
    lockedUntil: { type: Date, default: null },
    expiresAt: { type: Date, required: true },
  },
  { collection: "loginattempts", autoCreate: false, autoIndex: false, versionKey: false }
);

LoginAttemptSchema.index({ key: 1 }, { unique: true });
LoginAttemptSchema.index({ userHash: 1 });
LoginAttemptSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export default mongoose.models.LoginAttempt || mongoose.model("LoginAttempt", LoginAttemptSchema);
