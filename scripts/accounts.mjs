// Procedimiento administrativo de cuentas (el registro público está cerrado).
// Se ejecuta en tu máquina; la contraseña se escribe oculta y nunca se pasa
// como argumento (no queda en el historial de la terminal).
//
//   node scripts/accounts.mjs create <usuario>           --target prod|test
//   node scripts/accounts.mjs revoke-sessions <usuario>  --target prod|test
//   node scripts/accounts.mjs unlock <usuario>           --target prod|test
//   node scripts/accounts.mjs list                       --target prod|test
//
// create          → crea una cuenta nueva (bcrypt coste 12). No modifica las existentes.
// revoke-sessions → cierra todas las sesiones de ese usuario.
// unlock          → elimina los bloqueos de login de ese usuario (no los de IP).

import { ask, connectTarget, parseTarget } from "./lib/db.mjs";
import User from "../models/User.js";
import Session from "../models/Session.js";
import LoginAttempt from "../models/LoginAttempt.js";
import { hashNewPassword } from "../lib/auth/password.js";
import { attemptKeys } from "../lib/auth/rateLimit.js";
import { validateDisplayName, validateNewPassword, validateNewUsername } from "../lib/validation.js";

const [cmd, username] = process.argv.slice(2);

async function main() {
  const target = parseTarget();
  if (!["create", "revoke-sessions", "unlock", "list"].includes(cmd)) {
    throw new Error("Comando: create | revoke-sessions | unlock | list");
  }
  if (cmd !== "list" && (!username || username.startsWith("--"))) throw new Error("Falta el usuario");

  if (cmd === "create") {
    const bad = validateNewUsername(username);
    if (bad) throw new Error(`Usuario no válido: ${bad}`);
    const password = await ask("Contraseña nueva: ", { hidden: true });
    const err = validateNewPassword(password);
    if (err) throw new Error(`Contraseña no válida: ${err}`);
    if ((await ask("Repite la contraseña: ", { hidden: true })) !== password) {
      throw new Error("Las contraseñas no coinciden");
    }
    const dn = validateDisplayName((await ask("Nombre público de autor (opcional): ")).trim() || null);
    if (!dn.ok) throw new Error(dn.error);

    const mongoose = await connectTarget(target, { write: true });
    try {
      if (await User.exists({ username })) throw new Error("Ese usuario ya existe; no se modifica.");
      await User.create({
        username,
        password: await hashNewPassword(password),
        ...(dn.value ? { displayName: dn.value } : {}),
      });
      console.log(`✔ Cuenta creada: ${username}`);
    } finally {
      await mongoose.disconnect();
    }
    return;
  }

  const mongoose = await connectTarget(target, { write: cmd !== "list" });
  try {
    if (cmd === "list") {
      const users = await User.find().select("username displayName").lean();
      for (const u of users) console.log(`- ${u.username}${u.displayName ? ` (${u.displayName})` : ""}`);
      return;
    }
    const user = await User.findOne({ username }).select("_id").lean();
    if (cmd === "revoke-sessions") {
      if (!user) throw new Error("Usuario no encontrado");
      const r = await Session.deleteMany({ userId: user._id });
      console.log(`✔ Sesiones cerradas: ${r.deletedCount}`);
    }
    if (cmd === "unlock") {
      const r = await LoginAttempt.deleteMany({ userHash: attemptKeys(username, "").user });
      console.log(`✔ Bloqueos eliminados: ${r.deletedCount}`);
    }
  } finally {
    await mongoose.disconnect();
  }
}

main().catch((err) => {
  console.error("Error:", err.message);
  process.exit(1);
});
