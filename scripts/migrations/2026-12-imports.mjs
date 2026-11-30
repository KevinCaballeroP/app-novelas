// Migración reversible: historial de importaciones (M1).
//
//   node scripts/migrations/2026-12-imports.mjs status --target test|prod
//   node scripts/migrations/2026-12-imports.mjs up     --target test|prod
//   node scripts/migrations/2026-12-imports.mjs down   --target test|prod --confirm
//
// up   → crea la colección `imports` y su índice { novelId, createdAt }. Idempotente.
//        No toca `novels` ni ninguna otra colección: los campos nuevos de los
//        capítulos (status, kind, number…) son opcionales y no requieren migración.
// down → elimina SOLO la colección `imports` (el historial). Los capítulos
//        importados siguen en sus novelas. Exige --confirm.

import { connectTarget, parseTarget } from "../lib/db.mjs";
import ImportRecord from "../../models/ImportRecord.js";

const cmd = process.argv[2];

async function status(db) {
  const exists = (await db.listCollections({ name: "imports" }).toArray()).length > 0;
  if (!exists) return console.log("  imports: no existe");
  const idx = await db.collection("imports").indexes();
  console.log(`  imports: ${await db.collection("imports").estimatedDocumentCount()} docs · índices ${idx.map((i) => i.name).join(", ")}`);
}

try {
  if (!["status", "up", "down"].includes(cmd)) throw new Error("Uso: status | up | down --target test|prod");
  const target = parseTarget();
  if (cmd === "down" && !process.argv.includes("--confirm")) throw new Error("down exige --confirm");
  const mongoose = await connectTarget(target, { write: cmd !== "status" });
  const db = mongoose.connection.db;
  if (cmd === "up") {
    await ImportRecord.createCollection().catch((e) => {
      if (e?.codeName !== "NamespaceExists") throw e;
    });
    await ImportRecord.createIndexes();
    console.log("  ✔ imports");
  }
  if (cmd === "down" && (await db.listCollections({ name: "imports" }).toArray()).length) {
    await db.dropCollection("imports");
    console.log("  ✖ imports eliminada");
  }
  await status(db);
  await mongoose.disconnect();
} catch (err) {
  console.error("Error:", err.message);
  process.exit(1);
}
