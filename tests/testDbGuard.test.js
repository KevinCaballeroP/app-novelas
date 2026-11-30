// Los scripts con escrituras (integración, cuentas --target test, servidor de
// pruebas) deben negarse a usar la base o el clúster de producción.
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkTestUri, describeUri } from "../scripts/lib/db.mjs";

const PROD = "mongodb+srv://u:p@cluster0.abcde.mongodb.net/novelasDB?retryWrites=true";

test("acepta una base local cuyo nombre contiene test", () => {
  assert.equal(checkTestUri("mongodb://127.0.0.1:27018/app_novelas_test", PROD), null);
});

test("rechaza la base de producción", () => {
  assert.ok(checkTestUri(PROD, PROD));
});

test("rechaza otra base dentro del clúster de producción, aunque se llame test", () => {
  assert.match(checkTestUri("mongodb+srv://u:p@cluster0.abcde.mongodb.net/novelas_test", PROD), /mismo servidor/);
  assert.match(checkTestUri("mongodb+srv://u:p@CLUSTER0.abcde.mongodb.net/x_test", PROD), /mismo servidor/);
});

test("rechaza nombres sin 'test', URIs sin base y la ausencia de URI", () => {
  assert.ok(checkTestUri("mongodb://127.0.0.1:27018/app_novelas", PROD));
  assert.ok(checkTestUri("mongodb://127.0.0.1:27018/", PROD));
  assert.ok(checkTestUri("mongodb://127.0.0.1:27018", PROD));
  assert.ok(checkTestUri(undefined, PROD));
});

test("describeUri nunca devuelve credenciales", () => {
  const d = describeUri(PROD);
  assert.deepEqual(d, { host: "cluster0.abcde.mongodb.net", dbName: "novelasDB" });
  assert.ok(!JSON.stringify(d).includes("u:p"));
});
