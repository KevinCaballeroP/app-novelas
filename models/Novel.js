import mongoose from "mongoose";

const ChapterSchema = new mongoose.Schema({
  title: String,
  content: String,
  // Campos OPCIONALES (importación M1). Los capítulos existentes no los tienen y
  // se consideran publicados. Sin valores por defecto: no se escribe nada en
  // documentos antiguos.
  status: { type: String, enum: ["draft", "published"] },
  kind: { type: String, enum: ["chapter", "prologue", "epilogue", "interlude", "special", "extra"] },
  number: { type: Number },
  contentHash: { type: String },
  importId: { type: mongoose.Schema.Types.ObjectId },
  importedAt: { type: Date },
  publishedAt: { type: Date }, // última vez que se publicó (impide deshacer una importación ya leída)
});

const NovelSchema = new mongoose.Schema(
  {
    title: {
      type: String,
      required: true,
    },
    author: {
      type: String,   // 👈 EMAIL, no objectId
      required: true,
    },
    description: {
      type: String,
      required: true,
    },
    cover: {
      type: String,
      default: "",
    },
    genres: {
      type: [String],
      default: [],
    },
    publishedYear: {
      type: Number,
      default: null,
    },
    chapters: [ChapterSchema],
  },
  {
    timestamps: true,
  }
);

// 👇 Fuerza a Mongoose a regenerar el modelo
if (mongoose.models.Novel) {
  delete mongoose.models.Novel;
}

export const Novel = mongoose.model("Novel", NovelSchema);
