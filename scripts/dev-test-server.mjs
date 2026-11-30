// Arranca `next dev` en el puerto 3100 conectado a la BASE DE PRUEBAS
// (MONGODB_URI_TEST de .env.test). Las variables del proceso tienen prioridad
// sobre .env/.env.local, así que la app no ve la base de producción.
//
//   npm run dev:test       (en otra terminal: npm run test:integration)

import { spawn } from "node:child_process";
import { checkTestUri, describeUri, loadUris } from "./lib/db.mjs";

const uris = loadUris();
const err = checkTestUri(uris.test, uris.prod);
if (err) {
  console.error("Error:", err);
  process.exit(1);
}
const { host, dbName } = describeUri(uris.test);
console.log(`Servidor de pruebas → base ${dbName} @ ${host} · http://localhost:3100`);

const child = spawn("npx", ["next", "dev", "-p", "3100"], {
  stdio: "inherit",
  shell: process.platform === "win32",
  env: { ...process.env, MONGODB_URI: uris.test, APP_TEST_SERVER: "1" },
});
child.on("exit", (code) => process.exit(code ?? 0));
