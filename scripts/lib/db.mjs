// scripts/lib/db.mjs
// Conexión de los scripts administrativos a una base de datos concreta.
//
//   --target test  → usa MONGODB_URI_TEST de .env.test. Se exige que el
//                    nombre de la base contenga "test" y que no sea la misma
//                    base que la de producción.
//   --target prod  → usa MONGODB_URI de .env.local/.env y pide confirmación
//                    escrita antes de cualquier escritura.
//
// Nunca imprime la URI ni credenciales: solo el host y el nombre de la base.

import dotenv from "dotenv";
import mongoose from "mongoose";
import readline from "node:readline";

export function parseTarget(argv = process.argv) {
  const i = argv.indexOf("--target");
  const target = i >= 0 ? argv[i + 1] : null;
  if (target !== "test" && target !== "prod") {
    throw new Error('Indica la base de datos con --target test o --target prod');
  }
  return target;
}

export function describeUri(uri) {
  try {
    const u = new URL(uri);
    return { host: u.hostname, dbName: decodeURIComponent(u.pathname.replace(/^\//, "")) || "(por defecto: test)" };
  } catch {
    return { host: "(desconocido)", dbName: "(desconocido)" };
  }
}

export function loadUris() {
  const prodEnv = {};
  dotenv.config({ path: ".env.local", processEnv: prodEnv, quiet: true });
  dotenv.config({ path: ".env", processEnv: prodEnv, quiet: true });
  const testEnv = {};
  dotenv.config({ path: ".env.test", processEnv: testEnv, quiet: true });
  return { prod: prodEnv.MONGODB_URI, test: testEnv.MONGODB_URI_TEST };
}

/** Comprueba que la URI de pruebas es segura; devuelve un mensaje de error o null. */
export function checkTestUri(testUri, prodUri) {
  if (!testUri) return "Falta MONGODB_URI_TEST en .env.test (ver docs/base-de-pruebas.md)";
  const t = describeUri(testUri);
  if (!/test/i.test(t.dbName) || t.dbName.startsWith("(")) {
    return `La base de pruebas debe indicarse en la URI y su nombre debe contener "test" (actual: ${t.dbName})`;
  }
  if (prodUri) {
    const p = describeUri(prodUri);
    // Ni la misma base ni otra base dentro del mismo clúster/servidor de producción.
    if (p.host.toLowerCase() === t.host.toLowerCase()) {
      return "La URI de pruebas apunta al mismo servidor/clúster que producción";
    }
  }
  return null;
}

export function ask(question, { hidden = false } = {}) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (hidden) {
      rl._writeToOutput = (s) => {
        if (s.includes(question)) rl.output.write(s);
        else if (s === "\r\n" || s === "\n") rl.output.write(s);
        else rl.output.write("*");
      };
    }
    rl.question(question, (answer) => {
      rl.close();
      if (hidden) process.stdout.write("\n");
      resolve(answer);
    });
  });
}

export async function connectTarget(target, { write = false } = {}) {
  const uris = loadUris();
  let uri;
  if (target === "test") {
    const err = checkTestUri(uris.test, uris.prod);
    if (err) throw new Error(err);
    uri = uris.test;
  } else {
    uri = uris.prod;
    if (!uri) throw new Error("Falta MONGODB_URI en .env.local/.env");
  }
  const { host, dbName } = describeUri(uri);
  console.log(`Base de datos: ${dbName} @ ${host} (${target === "prod" ? "PRODUCCIÓN" : "pruebas"})`);
  if (write && target === "prod") {
    const ok = await ask('Esta operación ESCRIBE en producción. Escribe "SI" para continuar: ');
    if (ok.trim() !== "SI") throw new Error("Cancelado");
  }
  await mongoose.connect(uri, { autoIndex: false, autoCreate: false });
  return mongoose;
}
