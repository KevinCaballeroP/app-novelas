// models/SecurityEvent.js
// Registro de eventos de seguridad. Nunca contiene contraseñas, tokens ni cookies.
import mongoose from "mongoose";
import { SECURITY_EVENT_TTL_SECONDS } from "../lib/auth/constants.js";

const SecurityEventSchema = new mongoose.Schema(
  {
    type: { type: String, required: true },
    username: { type: String, default: null },
    ipPrefix: { type: String, default: null },
    userAgent: { type: String, default: null },
    method: { type: String, default: null },
    path: { type: String, default: null },
    status: { type: Number, default: null },
    requestId: { type: String, default: null },
    detail: { type: String, default: null },
    createdAt: { type: Date, required: true },
  },
  { collection: "securityevents", autoCreate: false, autoIndex: false, versionKey: false }
);

SecurityEventSchema.index({ createdAt: 1 }, { expireAfterSeconds: SECURITY_EVENT_TTL_SECONDS });
SecurityEventSchema.index({ type: 1, createdAt: -1 });

export default mongoose.models.SecurityEvent || mongoose.model("SecurityEvent", SecurityEventSchema);
