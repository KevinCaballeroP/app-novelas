// lib/auth/constants.js
// Parámetros de sesiones y límite de intentos. Cambiarlos no requiere migración.

const MIN = 60 * 1000;
const DAY = 24 * 60 * MIN;

export const SESSION_IDLE_MS = 7 * DAY; // caduca tras 7 días sin uso
export const SESSION_ABSOLUTE_MS = 30 * DAY; // y como máximo 30 días tras el login
export const SESSION_TOUCH_MS = 10 * MIN; // renueva lastSeenAt como mucho cada 10 min
export const MAX_SESSIONS_PER_USER = 10;

export const LOGIN_WINDOW_MS = 15 * MIN;
export const USER_IP_MAX_FAILURES = 5;
export const USER_IP_LOCK_MS = 15 * MIN;
export const IP_MAX_FAILURES = 20;
export const IP_LOCK_MS = 60 * MIN;

export const SECURITY_EVENT_TTL_SECONDS = 180 * 24 * 60 * 60;

export const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
