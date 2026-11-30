// Inventario de rutas: ninguna ruta de la API puede exportar POST, PUT, PATCH
// o DELETE sin pasar por withAuth, salvo las excepciones públicas explícitas.
// Si alguien añade una ruta nueva sin protegerla, esta prueba falla.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve("app/api");
const PUBLIC_WRITES = {
  "login/route.js": ["POST"], // pública con origen, validación y límite de intentos
  "register/route.js": ["POST"], // siempre responde 403 (registro cerrado)
};

function routeFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return routeFiles(p);
    return e.name === "route.js" ? [p] : [];
  });
}

const files = routeFiles(ROOT);

test("se encuentran las rutas de la API", () => {
  assert.ok(files.length >= 20, `solo ${files.length} rutas`);
});

for (const file of files) {
  const rel = path.relative(ROOT, file).split(path.sep).join("/");
  const src = fs.readFileSync(file, "utf8");
  for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
    const exported = new RegExp(`export\\s+(async\\s+function|const|function)\\s+${method}\\b`).test(src);
    if (!exported) continue;
    test(`${method} /api/${rel.replace(/\/?route\.js$/, "")} está protegida`, () => {
      if (PUBLIC_WRITES[rel]?.includes(method)) return;
      assert.match(src, new RegExp(`export\\s+const\\s+${method}\\s*=\\s*withAuth\\(`), `${rel} exporta ${method} sin withAuth`);
    });
  }
}

test("el registro público responde siempre 403", () => {
  const src = fs.readFileSync(path.join(ROOT, "register/route.js"), "utf8");
  assert.match(src, /jsonError\(403/);
  assert.doesNotMatch(src, /User\.create|bcrypt/);
});

test("ninguna ruta lee la sesión desde sessionStorage ni confía en author del cuerpo", () => {
  for (const file of files) {
    const src = fs.readFileSync(file, "utf8");
    assert.doesNotMatch(src, /author:\s*body\.author/, file);
  }
  for (const page of ["app/admin/page.jsx", "app/login/page.jsx"]) {
    assert.doesNotMatch(fs.readFileSync(page, "utf8"), /sessionStorage/, page);
  }
});
