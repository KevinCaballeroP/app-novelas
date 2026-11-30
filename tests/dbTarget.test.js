// La vista previa de Vercel nunca debe conectarse a la base de producción.
import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveMongoUri } from "../lib/dbTarget.js";

const PROD = "mongodb+srv://u:p@cluster0.abcde.mongodb.net/novelasDB?retryWrites=true";

test("producción y local usan MONGODB_URI como siempre", () => {
  assert.equal(resolveMongoUri({ MONGODB_URI: PROD }), PROD);
  assert.equal(resolveMongoUri({ VERCEL_ENV: "production", MONGODB_URI: PROD, MONGODB_URI_PREVIEW: "mongodb://x/y" }), PROD);
  assert.throws(() => resolveMongoUri({}), /MONGODB_URI/);
});

test("vista previa sin base propia → conexión bloqueada (aunque MONGODB_URI exista)", () => {
  assert.throws(() => resolveMongoUri({ VERCEL_ENV: "preview", MONGODB_URI: PROD }), /MONGODB_URI_PREVIEW/);
});

test("vista previa con la misma base que producción → bloqueada", () => {
  assert.throws(() => resolveMongoUri({ VERCEL_ENV: "preview", MONGODB_URI: PROD, MONGODB_URI_PREVIEW: PROD }), /misma base/);
  assert.throws(
    () => resolveMongoUri({ VERCEL_ENV: "preview", MONGODB_URI: PROD, MONGODB_URI_PREVIEW: "mongodb+srv://otro:clave@CLUSTER0.abcde.mongodb.net/novelasDB" }),
    /misma base/
  );
});

test("vista previa con base aislada → la usa (nunca MONGODB_URI)", () => {
  const preview = "mongodb+srv://prev:clave@cluster-preview.xyz.mongodb.net/app_novelas_preview";
  assert.equal(resolveMongoUri({ VERCEL_ENV: "preview", MONGODB_URI: PROD, MONGODB_URI_PREVIEW: preview }), preview);
  const sameClusterOtherDb = "mongodb+srv://prev:clave@cluster0.abcde.mongodb.net/app_novelas_preview";
  assert.equal(resolveMongoUri({ VERCEL_ENV: "preview", MONGODB_URI: PROD, MONGODB_URI_PREVIEW: sameClusterOtherDb }), sameClusterOtherDb);
});

test("URI de vista previa inválida → bloqueada", () => {
  assert.throws(() => resolveMongoUri({ VERCEL_ENV: "preview", MONGODB_URI_PREVIEW: "no es una uri" }), /válida/);
});
