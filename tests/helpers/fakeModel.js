// Modelo Mongoose falso en memoria, solo con lo que usan las librerías de
// autenticación y de novelas. Sin conexión a ninguna base de datos.
import { randomBytes } from "node:crypto";

const newId = () => randomBytes(12).toString("hex");
const norm = (v) => (v instanceof Date ? v.getTime() : v != null && typeof v === "object" && v.toHexString ? v.toHexString() : v);
const clone = (v) => structuredClone(v);

function matches(doc, filter = {}) {
  return Object.entries(filter).every(([key, cond]) => {
    const val = doc[key];
    if (cond && typeof cond === "object" && !(cond instanceof Date) && !Array.isArray(cond)) {
      if ("$in" in cond) return cond.$in.map(norm).includes(norm(val));
      if ("$exists" in cond) return (val !== undefined) === cond.$exists;
    }
    return norm(val) === norm(cond);
  });
}

function query(resultFn) {
  const q = {
    select: () => q,
    sort: () => q,
    lean: () => q,
    then: (res, rej) => Promise.resolve().then(resultFn).then(res, rej),
  };
  return q;
}

export function fakeModel(initial = []) {
  const docs = initial.map((d) => ({ _id: newId(), ...clone(d) }));
  const calls = [];
  const M = {
    docs,
    calls,
    async create(doc) {
      calls.push(["create", doc]);
      const d = { _id: newId(), ...clone(doc) };
      if (M.timestamps) d.updatedAt = d.createdAt = new Date();
      docs.push(d);
      return clone(d);
    },
    find(filter) {
      calls.push(["find", filter]);
      return query(() => docs.filter((d) => matches(d, filter)).map(clone));
    },
    findOne(filter) {
      calls.push(["findOne", filter]);
      return query(() => clone(docs.find((d) => matches(d, filter)) ?? null));
    },
    findById(id) {
      calls.push(["findById", id]);
      return query(() => clone(docs.find((d) => String(d._id) === String(id)) ?? null));
    },
    findOneAndDelete(filter) {
      calls.push(["findOneAndDelete", filter]);
      return query(() => {
        const i = docs.findIndex((d) => matches(d, filter));
        return i < 0 ? null : clone(docs.splice(i, 1)[0]);
      });
    },
    async findOneAndUpdate(filter, update) {
      calls.push(["findOneAndUpdate", filter, update]);
      const d = docs.find((x) => matches(x, filter));
      if (!d) return null;
      Object.assign(d, clone(update.$set || {}));
      if (M.timestamps) d.updatedAt = new Date(Date.now() + 1);
      return clone(d);
    },
    async updateOne(filter, update, opts = {}) {
      calls.push(["updateOne", filter, update]);
      let d = docs.find((x) => matches(x, filter));
      if (!d && opts.upsert) {
        d = { _id: newId(), ...filter };
        docs.push(d);
      }
      if (!d) return { matchedCount: 0 };
      Object.assign(d, clone(update.$set || {}));
      for (const k of Object.keys(update.$unset || {})) delete d[k];
      return { matchedCount: 1 };
    },
    async deleteOne(filter) {
      calls.push(["deleteOne", filter]);
      const i = docs.findIndex((d) => matches(d, filter));
      if (i >= 0) docs.splice(i, 1);
      return { deletedCount: i >= 0 ? 1 : 0 };
    },
    async deleteMany(filter) {
      calls.push(["deleteMany", filter]);
      let n = 0;
      for (let i = docs.length - 1; i >= 0; i--) {
        if (matches(docs[i], filter)) {
          docs.splice(i, 1);
          n++;
        }
      }
      return { deletedCount: n };
    },
  };
  return M;
}

/** Request con cabeceras habituales de la propia app. */
export function makeRequest(url, { method = "GET", origin = "http://localhost:3000", cookie, body, headers = {} } = {}) {
  const h = new Headers({ host: "localhost:3000", ...headers });
  if (origin) h.set("origin", origin);
  if (cookie) h.set("cookie", cookie);
  if (body !== undefined) h.set("content-type", "application/json");
  return new Request(`http://localhost:3000${url}`, {
    method,
    headers: h,
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  });
}

export const silentOut = { info() {}, error() {} };
