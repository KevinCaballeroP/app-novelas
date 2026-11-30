// Prueba de humo SOLO LECTURA contra un servidor en marcha.
// Compara los endpoints ligeros con la respuesta completa existente
// (/api/novels) para comprobar que devuelven los mismos datos.
//
// Uso:  node scripts/smoke-reader.mjs [http://localhost:3000]
// Solo hace peticiones GET; no escribe nada en la base de datos.

const BASE = (process.argv[2] || "http://localhost:3000").replace(/\/$/, "");
let failures = 0;
let checks = 0;

function check(cond, msg) {
  checks++;
  if (!cond) {
    failures++;
    console.error("  ✖", msg);
  }
}

async function get(path) {
  const res = await fetch(BASE + path);
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {}
  return { status: res.status, bytes: Buffer.byteLength(text), json, text };
}

const label = (t, i) => (typeof t === "string" && t.trim()) || `Capítulo ${i + 1}`;

const full = await get("/api/novels");
const summary = await get("/api/novels?view=summary");
check(full.status === 200 && Array.isArray(full.json), "GET /api/novels (completo) responde");
check(summary.status === 200 && Array.isArray(summary.json), "GET /api/novels?view=summary responde");
check(summary.json.length === full.json.length, "mismo número de novelas en resumen y completo");
check(summary.json.every((n) => !("chapters" in n)), "el resumen no incluye capítulos");
console.log(
  `Portada: ${(full.bytes / 1024).toFixed(1)} KB → ${(summary.bytes / 1024).toFixed(1)} KB`
);

for (const novel of full.json) {
  const id = novel._id;
  const chapters = novel.chapters || [];
  const s = summary.json.find((n) => n._id === id);
  check(s && s.chapterCount === chapters.length, `${id}: chapterCount coincide`);
  check(s && s.title === novel.title, `${id}: título coincide`);

  const idx = await get(`/api/novels/${id}/chapters`);
  check(idx.status === 200, `${id}: índice responde`);
  check(idx.json?.total === chapters.length, `${id}: total del índice`);
  check(
    idx.json?.chapters?.every((c, i) => c.index === (chapters[i]?.index ?? i) && c.title === label(chapters[i]?.title, c.index)),
    `${id}: índice en el mismo orden y con los mismos títulos`
  );
  check(!idx.text.includes('"content"'), `${id}: el índice no incluye contenido`);

  // Índices reales (los borradores no aparecen en la respuesta pública).
  const realIndex = (k) => chapters[k]?.index ?? k;
  const sample = [...new Set([0, Math.floor(chapters.length / 2), chapters.length - 1])].filter(
    (i) => i >= 0
  );
  let fullBytes = 0;
  let oneBytes = 0;
  for (const k of sample) {
    const i = realIndex(k);
    const r = await get(`/api/novels/${id}/chapters/${i}`);
    oneBytes = r.bytes;
    check(r.status === 200, `${id}#${i}: capítulo responde`);
    check(r.json?.chapter?.content === (chapters[k].content ?? ""), `${id}#${i}: contenido idéntico`);
    check(r.json?.chapter?.title === label(chapters[k].title, i), `${id}#${i}: título`);
    check(r.json?.position === k + 1, `${id}#${i}: posición entre los publicados`);
    check(
      (r.json?.prev?.index ?? null) === (k > 0 ? realIndex(k - 1) : null) &&
        (r.json?.next?.index ?? null) === (k + 1 < chapters.length ? realIndex(k + 1) : null),
      `${id}#${i}: anterior/siguiente`
    );
    const page = await get(`/novel/${id}/${i}`);
    check(page.status === 200, `${id}#${i}: página del lector responde 200`);
  }
  fullBytes = (await get(`/api/novels/${id}`)).bytes;

  check((await get(`/api/novels/${id}/chapters/99999`)).status === 404, `${id}: fuera de rango → 404`);
  check((await get(`/novel/${id}`)).status === 200, `${id}: página de la novela responde 200`);
  console.log(
    `  ${novel.title.trim().slice(0, 40).padEnd(40)} ${String(chapters.length).padStart(3)} caps · novela completa ${(fullBytes / 1024).toFixed(0)} KB → un capítulo ${(oneBytes / 1024).toFixed(0)} KB`
  );
}

check((await get("/api/novels/no-valido/chapters/0")).status === 400, "ID inválido → 400");
check((await get(`/api/novels/${full.json[0]._id}/chapters/abc`)).status === 400, "índice inválido → 400");
check((await get(`/novel/${full.json[0]._id}/99999`)).status === 404, "lector fuera de rango → 404");

console.log(`\n${checks - failures}/${checks} comprobaciones correctas`);
process.exit(failures ? 1 : 0);
