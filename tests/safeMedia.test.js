import { test, describe, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  checkUrlPolicy,
  decodeDataUrl,
  fetchMediaToFile,
  isPrivateAddress,
  MediaPolicyError,
} from "../lib/safeMedia.js";

const env = { CLOUDINARY_CLOUD_NAME: "micloud", AI_SERVER_URL: "http://localhost:8000" };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "safemedia-"));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const out = (n) => path.join(dir, n);
const publicLookup = async () => [{ address: "104.18.0.1", family: 4 }];

function fakeFetch(routes) {
  const seen = [];
  const f = async (url, opts) => {
    seen.push({ url, opts });
    const r = routes[url];
    if (!r) throw new Error("sin ruta " + url);
    const body = r.body ?? Buffer.from("datos");
    return new Response(r.status >= 300 && r.status < 400 ? null : body, { status: r.status ?? 200, headers: r.headers ?? {} });
  };
  f.seen = seen;
  return f;
}

describe("política de orígenes", () => {
  test("usuario: solo https://res.cloudinary.com/<cuenta propia>/", () => {
    assert.ok(checkUrlPolicy("https://res.cloudinary.com/micloud/image/upload/v1/a.png", { policy: "user", env }));
    for (const bad of [
      "http://res.cloudinary.com/micloud/a.png",
      "https://res.cloudinary.com/otracuenta/a.png",
      "https://res.cloudinary.com.evil.example/micloud/a.png",
      "https://evil.example/a.png",
      "http://localhost:8000/static/a.mp3",
      "http://169.254.169.254/latest/meta-data/",
      "file:///etc/passwd",
      "https://user:pass@res.cloudinary.com/micloud/a.png",
      "https://res.cloudinary.com:8443/micloud/a.png",
    ]) {
      assert.throws(() => checkUrlPolicy(bad, { policy: "user", env }), MediaPolicyError, bad);
    }
  });

  test("servidor de IA: solo AI_SERVER_URL/static/", () => {
    assert.ok(checkUrlPolicy("http://localhost:8000/static/voz.mp3", { policy: "ai-server", env }));
    for (const bad of [
      "http://localhost:8000/generate",
      "http://localhost:8001/static/a.mp3",
      "http://127.0.0.1:6379/static/a",
      "https://res.cloudinary.com/micloud/a.mp3",
      "http://localhost:8000/static/../.env",
    ]) {
      assert.throws(() => checkUrlPolicy(bad, { policy: "ai-server", env }), MediaPolicyError, bad);
    }
  });

  test("direcciones internas", () => {
    for (const ip of ["127.0.0.1", "10.0.0.5", "172.16.1.1", "192.168.1.1", "169.254.169.254", "0.0.0.0", "100.64.0.1", "::1", "fd00::1", "fe80::1", "::ffff:127.0.0.1"]) {
      assert.equal(isPrivateAddress(ip), true, ip);
    }
    assert.equal(isPrivateAddress("104.18.0.1"), false);
    assert.equal(isPrivateAddress("2606:4700::1"), false);
  });
});

describe("data: URLs", () => {
  test("tipos permitidos por clase de medio", () => {
    assert.equal(decodeDataUrl("data:image/png;base64,aGVsbG8=", "image").toString(), "hello");
    assert.throws(() => decodeDataUrl("data:text/html;base64,PGgxPg==", "image"), MediaPolicyError);
    assert.throws(() => decodeDataUrl("data:image/svg+xml;base64,PHN2Zz4=", "image"), MediaPolicyError);
    assert.throws(() => decodeDataUrl("data:image/png,sin-base64", "image"), MediaPolicyError);
    assert.throws(() => decodeDataUrl("data:image/png;base64,AAAA", "video"), MediaPolicyError);
  });
  test("límite de tamaño", () => {
    const huge = "data:image/png;base64," + "A".repeat(28 * 1024 * 1024);
    assert.throws(() => decodeDataUrl(huge, "image"), /demasiado grande/);
  });
  test("no se aceptan data: en el flujo del servidor de IA", async () => {
    await assert.rejects(
      fetchMediaToFile("data:audio/mpeg;base64,AAAA", out("x.mp3"), { policy: "ai-server", kind: "audio", env }),
      MediaPolicyError
    );
  });
  test("se escriben en disco igual que antes", async () => {
    await fetchMediaToFile("data:image/png;base64,aGVsbG8=", out("d.png"), { policy: "user", kind: "image", env });
    assert.equal(fs.readFileSync(out("d.png"), "utf8"), "hello");
  });
});

describe("descargas", () => {
  const img = "https://res.cloudinary.com/micloud/image/upload/a.png";

  test("descarga normal de Cloudinary", async () => {
    const f = fakeFetch({ [img]: { headers: { "content-type": "image/png" }, body: Buffer.from("PNG") } });
    await fetchMediaToFile(img, out("a.png"), { policy: "user", kind: "image", env, fetchImpl: f, lookup: publicLookup });
    assert.equal(fs.readFileSync(out("a.png"), "utf8"), "PNG");
    assert.equal(f.seen[0].opts.redirect, "manual");
  });

  test("redirección a un destino no permitido → rechazo", async () => {
    const f = fakeFetch({ [img]: { status: 302, headers: { location: "http://169.254.169.254/meta" } } });
    await assert.rejects(
      fetchMediaToFile(img, out("b.png"), { policy: "user", kind: "image", env, fetchImpl: f, lookup: publicLookup }),
      MediaPolicyError
    );
    assert.equal(f.seen.length, 1, "no se sigue la redirección");
  });

  test("redirección dentro de Cloudinary propio → se sigue", async () => {
    const dest = "https://res.cloudinary.com/micloud/image/upload/b.png";
    const f = fakeFetch({
      [img]: { status: 301, headers: { location: "/micloud/image/upload/b.png" } },
      [dest]: { headers: { "content-type": "image/png" } },
    });
    await fetchMediaToFile(img, out("c.png"), { policy: "user", kind: "image", env, fetchImpl: f, lookup: publicLookup });
    assert.equal(f.seen.length, 2);
  });

  test("DNS que resuelve a una IP interna → rechazo", async () => {
    const f = fakeFetch({ [img]: { headers: { "content-type": "image/png" } } });
    await assert.rejects(
      fetchMediaToFile(img, out("e.png"), { policy: "user", kind: "image", env, fetchImpl: f, lookup: async () => [{ address: "10.0.0.8" }] }),
      /dirección interna/
    );
    assert.equal(f.seen.length, 0);
  });

  test("tipo de contenido inesperado → rechazo", async () => {
    const f = fakeFetch({ [img]: { headers: { "content-type": "text/html" } } });
    await assert.rejects(
      fetchMediaToFile(img, out("f.png"), { policy: "user", kind: "image", env, fetchImpl: f, lookup: publicLookup }),
      MediaPolicyError
    );
  });

  test("tamaño declarado excesivo → rechazo", async () => {
    const f = fakeFetch({ [img]: { headers: { "content-type": "image/png", "content-length": String(500 * 1024 * 1024) } } });
    await assert.rejects(
      fetchMediaToFile(img, out("g.png"), { policy: "user", kind: "image", env, fetchImpl: f, lookup: publicLookup }),
      /demasiado grande/
    );
  });

  test("audio del servidor de IA local (sin comprobación DNS de red pública)", async () => {
    const url = "http://localhost:8000/static/voz.mp3";
    const f = fakeFetch({ [url]: { headers: { "content-type": "audio/mpeg" }, body: Buffer.from("MP3") } });
    await fetchMediaToFile(url, out("v.mp3"), { policy: "ai-server", kind: "audio", env, fetchImpl: f });
    assert.equal(fs.readFileSync(out("v.mp3"), "utf8"), "MP3");
  });

  test("errores de red se reintentan; los de política no", async () => {
    let n = 0;
    const flaky = async () => {
      n++;
      if (n < 2) throw new Error("ECONNRESET");
      return new Response(Buffer.from("ok"), { headers: { "content-type": "image/png" } });
    };
    const origErr = console.error;
    console.error = () => {};
    try {
      await fetchMediaToFile(img, out("h.png"), { policy: "user", kind: "image", env, fetchImpl: flaky, lookup: publicLookup });
    } finally {
      console.error = origErr;
    }
    assert.equal(n, 2);
  });
});
