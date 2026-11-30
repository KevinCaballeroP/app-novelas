// models/ImportRecord.js
// Historial de importaciones de capítulos (M1). El _id es el identificador de
// importación que genera el navegador al confirmar: repetir la misma petición
// no puede crear una segunda importación.
// autoCreate/autoIndex desactivados: la colección y su índice se crean con
// scripts/migrations/2026-12-imports.mjs (reversible).
import mongoose from "mongoose";

const ImportRecordSchema = new mongoose.Schema(
  {
    _id: { type: mongoose.Schema.Types.ObjectId, required: true },
    novelId: { type: mongoose.Schema.Types.ObjectId, required: true },
    author: { type: String, required: true },
    fileName: { type: String, default: "" },
    fileSha256: { type: String, default: "" },
    format: { type: String, default: "" },
    status: { type: String, enum: ["pending", "applied", "failed", "undone"], required: true },
    publishOnImport: { type: Boolean, default: false },
    chapterIds: { type: [mongoose.Schema.Types.ObjectId], default: [] },
    chapters: {
      type: [{ _id: false, index: Number, title: String, kind: String, number: Number, contentHash: String, words: Number }],
      default: [],
    },
    acknowledgedWarnings: { type: [String], default: [] },
    error: { type: String, default: null },
    // Copia de seguridad de lo retirado al deshacer (solo borradores de esta importación).
    undoneChapters: { type: [mongoose.Schema.Types.Mixed], default: undefined },
    createdAt: { type: Date, required: true },
    appliedAt: { type: Date, default: null },
    undoneAt: { type: Date, default: null },
  },
  { collection: "imports", autoCreate: false, autoIndex: false, versionKey: false }
);

ImportRecordSchema.index({ novelId: 1, createdAt: -1 });

export default mongoose.models.ImportRecord || mongoose.model("ImportRecord", ImportRecordSchema);
