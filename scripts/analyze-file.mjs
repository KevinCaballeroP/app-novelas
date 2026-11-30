// Analiza un archivo de importación desde la terminal (no escribe en ningún sitio).
//   node scripts/analyze-file.mjs <archivo.md|.json|.txt>
import fs from "node:fs";
import path from "node:path";
import { analyzeImportFile } from "../lib/import/index.js";

const file = process.argv[2];
if (!file) {
  console.error("Uso: node scripts/analyze-file.mjs <archivo>");
  process.exit(1);
}
const r = analyzeImportFile(fs.readFileSync(file, "utf8"), { fileName: path.basename(file) });
const icon = { error: "✖", warning: "⚠", info: "ℹ" };
const KIND = { chapter: "Capítulo", prologue: "Prólogo", epilogue: "Epílogo", interlude: "Interludio", special: "Especial", extra: "Extra" };

console.log(`\nArchivo: ${file}`);
console.log(`Formato: ${r.format}`);
console.log(`Capítulos detectados: ${r.stats.chapters} · numeración ${r.stats.firstNumber ?? "—"}–${r.stats.lastNumber ?? "—"} · ${r.stats.words} palabras`);
console.log(`Errores: ${r.stats.errors} · Avisos: ${r.stats.warnings}\n`);
console.log("  #  Tipo        Nº   Palabras  Estado  Título");
r.chapters.forEach((c, i) =>
  console.log(
    `${String(i + 1).padStart(3)}  ${KIND[c.kind].padEnd(10)}  ${String(c.number ?? "–").padEnd(3)}  ${String(c.wordCount).padStart(8)}  ${{ ok: "  ✓  ", warning: "  ⚠  ", error: "  ✖  " }[c.status]}  ${c.title}`
  )
);
if (r.issues.length) console.log("");
for (const i of r.issues) console.log(`${icon[i.level]} ${i.message}${i.line ? ` (línea ${i.line})` : ""}`);
if (r.memory) {
  console.log(
    `\nMemoria: ${r.memory.groups ? `${r.memory.groups.canon} canon · ${r.memory.groups.pending} pendientes · ${r.memory.groups.planned} planes` : `${r.memory.items.length} elementos`}`
  );
}
process.exit(r.stats.errors ? 2 : 0);
