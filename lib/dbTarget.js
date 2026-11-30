// lib/dbTarget.js
// Decide a qué MongoDB se conecta la aplicación según el entorno.
//
// - Producción y desarrollo local: MONGODB_URI (como siempre).
// - Vista previa de Vercel (VERCEL_ENV=preview): SOLO MONGODB_URI_PREVIEW, una
//   base aislada. Si falta, o si apunta a la misma base que MONGODB_URI, NO se
//   conecta (falla de forma segura) para que una vista previa nunca escriba en
//   la base de producción, aunque MONGODB_URI esté compartida entre entornos.

export function describeMongoUri(uri) {
  try {
    const u = new URL(uri);
    return { host: u.hostname.toLowerCase(), dbName: decodeURIComponent(u.pathname.replace(/^\//, "")) || "test" };
  } catch {
    return null;
  }
}

export function resolveMongoUri(env = process.env) {
  if (env.VERCEL_ENV === "preview") {
    const uri = env.MONGODB_URI_PREVIEW;
    if (!uri) {
      throw new Error("Vista previa sin MONGODB_URI_PREVIEW: conexión bloqueada para no usar la base de producción.");
    }
    const a = describeMongoUri(uri);
    const b = env.MONGODB_URI ? describeMongoUri(env.MONGODB_URI) : null;
    if (!a) throw new Error("MONGODB_URI_PREVIEW no es una URI válida.");
    if (b && a.host === b.host && a.dbName === b.dbName) {
      throw new Error("MONGODB_URI_PREVIEW apunta a la misma base que producción: conexión bloqueada.");
    }
    return uri;
  }
  if (!env.MONGODB_URI) throw new Error("❌ MONGODB_URI no está definido en .env");
  return env.MONGODB_URI;
}
