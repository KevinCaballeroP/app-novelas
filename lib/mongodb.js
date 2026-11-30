import mongoose from "mongoose";
import { resolveMongoUri } from "./dbTarget.js";

// Fuera de la vista previa de Vercel se mantiene el comportamiento de siempre:
// sin MONGODB_URI la aplicación no arranca. En vista previa la URI se resuelve
// al conectar (ver lib/dbTarget.js): sin una base aislada, no hay conexión.
if (process.env.VERCEL_ENV !== "preview" && !process.env.MONGODB_URI) {
  throw new Error("❌ MONGODB_URI no está definido en .env");
}

let cached = global.mongoose;

if (!cached) {
  cached = global.mongoose = { conn: null, promise: null };
}

export async function connectToDB() {
  if (cached.conn) return cached.conn;

  if (!cached.promise) {
    const uri = resolveMongoUri(process.env);
    cached.promise = mongoose
      .connect(uri, {
        bufferCommands: false,
      })
      .then((mongoose) => mongoose)
      .catch((err) => {
        cached.promise = null; // permitir reintentar tras un fallo
        throw err;
      });
  }
  cached.conn = await cached.promise;
  return cached.conn;
}
