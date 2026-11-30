// lib/auth/password.js
// Las contraseñas existentes son hashes bcrypt de coste 10 y se verifican tal
// cual: no se recalculan ni se modifican.

import bcrypt from "bcryptjs";

// Hash de un valor aleatorio descartado. Se usa cuando el usuario no existe
// para que el tiempo de respuesta no revele qué cuentas existen.
const DUMMY_HASH = "$2b$10$4XolxqOuyLUUuCmx62Luhe2JxNDtoJ2DFECpoq/.H46sTA3rDc2Xm";
const BCRYPT_RE = /^\$2[aby]\$\d\d\$[./A-Za-z0-9]{53}$/;

export const NEW_PASSWORD_COST = 12;
export const isBcryptHash = (h) => typeof h === "string" && BCRYPT_RE.test(h);

export async function verifyPassword(plain, hash) {
  const real = isBcryptHash(hash);
  const ok = await bcrypt.compare(String(plain ?? ""), real ? hash : DUMMY_HASH);
  return real && ok;
}

/** Solo para cuentas nuevas creadas con scripts/accounts.mjs. */
export async function hashNewPassword(plain) {
  return bcrypt.hash(plain, NEW_PASSWORD_COST);
}
