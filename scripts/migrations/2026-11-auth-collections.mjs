// Migración reversible: colecciones e índices de autenticación.
//
//   node scripts/migrations/2026-11-auth-collections.mjs status --target test|prod
//   node scripts/migrations/2026-11-auth-collections.mjs up     --target test|prod
//   node scripts/migrations/2026-11-auth-collections.mjs down   --target test|prod --confirm
//
// up   → crea (si faltan) las colecciones sessions, loginattempts y
//        securityevents y sus índices (únicos y TTL). Idempotente.
//        No toca users, novels, mangas ni ninguna otra colección.
// down → elimina SOLO esas tres colecciones. Contienen datos temporales
//        (sesiones, contadores e historial); al borrarlas se cierran todas las
//        sesiones. Exige --confirm.

import { connectTarget, parseTarget } from "../lib/db.mjs";
import Session from "../../models/Session.js";
import LoginAttempt from "../../models/LoginAttempt.js";
import SecurityEvent from "../../models/SecurityEvent.js";

const MODELS = [Session, LoginAttempt, SecurityEvent];
const cmd = process.argv[2];

async function status(db) {
  const existing = new Set((await db.listCollections().toArray()).map((c) => c.name));
  for (const M of MODELS) {
    const name = M.collection.collectionName;
    if (!existing.has(name)) {
      console.log(`  ${name}: no existe`);
      continue;
    }
    const idx = await db.collection(name).indexes();
    const count = await db.collection(name).estimatedDocumentCount();
    console.log(`  ${name}: ${count} docs · índices ${idx.map((i) => i.name).join(", ")}`);
  }
}

try {
  if (!["status", "up", "down"].includes(cmd)) throw new Error("Uso: status | up | down --target test|prod");
  const target = parseTarget();
  if (cmd === "down" && !process.argv.includes("--confirm")) throw new Error("down exige --confirm");
  const mongoose = await connectTarget(target, { write: cmd !== "status" });
  const db = mongoose.connection.db;

  if (cmd === "up") {
    for (const M of MODELS) {
      await M.createCollection().catch((e) => {
        if (e?.codeName !== "NamespaceExists") throw e;
      });
      await M.createIndexes();
      console.log(`  ✔ ${M.collection.collectionName}`);
    }
  }
  if (cmd === "down") {
    const existing = new Set((await db.listCollections().toArray()).map((c) => c.name));
    for (const M of MODELS) {
      const name = M.collection.collectionName;
      if (existing.has(name)) {
        await db.dropCollection(name);
        console.log(`  ✖ ${name} eliminada`);
      }
    }
  }
  await status(db);
  await mongoose.disconnect();
} catch (err) {
  console.error("Error:", err.message);
  process.exit(1);
}
