// lib/readerStorage.js
// Preferencias del lector (por navegador) y progreso de lectura (por novela)
// en localStorage. Todo tolera que el almacenamiento no exista o falle
// (modo privado, cuota llena, SSR) y valida lo que lee.

export const PREFS_KEY = "spt-reader:prefs";
export const progressKey = (novelId) => `spt-reader:progress:${novelId}`;

export const WIDTHS = { narrow: 620, medium: 760, wide: 960 };
export const FONT_SIZE = { min: 14, max: 28, step: 1 };
export const LINE_HEIGHT = { min: 1.3, max: 2.2, step: 0.1 };

export const DEFAULT_PREFS = Object.freeze({
  fontSize: 18,
  lineHeight: 1.7,
  width: "medium",
  theme: "dark",
  sidebarOpen: true,
});

const clamp = (n, { min, max }) => Math.min(max, Math.max(min, n));
const round1 = (n) => Math.round(n * 10) / 10;

export function sanitizePrefs(raw) {
  const p = raw && typeof raw === "object" ? raw : {};
  return {
    fontSize: Number.isFinite(p.fontSize)
      ? clamp(Math.round(p.fontSize), FONT_SIZE)
      : DEFAULT_PREFS.fontSize,
    lineHeight: Number.isFinite(p.lineHeight)
      ? round1(clamp(p.lineHeight, LINE_HEIGHT))
      : DEFAULT_PREFS.lineHeight,
    width: Object.hasOwn(WIDTHS, p.width) ? p.width : DEFAULT_PREFS.width,
    theme: p.theme === "light" || p.theme === "dark" ? p.theme : DEFAULT_PREFS.theme,
    sidebarOpen:
      typeof p.sidebarOpen === "boolean" ? p.sidebarOpen : DEFAULT_PREFS.sidebarOpen,
  };
}

export function getStorage() {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

function readJSON(storage, key) {
  try {
    const s = storage?.getItem(key);
    return s ? JSON.parse(s) : null;
  } catch {
    return null;
  }
}

function writeJSON(storage, key, value) {
  try {
    storage?.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function loadPrefs(storage = getStorage()) {
  return sanitizePrefs(readJSON(storage, PREFS_KEY));
}

export function savePrefs(prefs, storage = getStorage()) {
  return writeJSON(storage, PREFS_KEY, sanitizePrefs(prefs));
}

export function sanitizeProgress(raw) {
  if (!raw || typeof raw !== "object") return null;
  if (!Number.isInteger(raw.index) || raw.index < 0) return null;
  const ratio = Number.isFinite(raw.ratio) ? Math.min(1, Math.max(0, raw.ratio)) : 0;
  return {
    index: raw.index,
    ratio,
    title: typeof raw.title === "string" ? raw.title.slice(0, 200) : "",
    updatedAt: Number.isFinite(raw.updatedAt) ? raw.updatedAt : 0,
  };
}

export function loadProgress(novelId, storage = getStorage()) {
  return sanitizeProgress(readJSON(storage, progressKey(novelId)));
}

export function saveProgress(novelId, progress, storage = getStorage()) {
  const clean = sanitizeProgress({ updatedAt: Date.now(), ...progress });
  return clean ? writeJSON(storage, progressKey(novelId), clean) : false;
}

/** Aplica las preferencias como atributos/variables CSS en <html>. */
export function applyPrefsToDocument(prefs, doc = globalThis.document) {
  if (!doc?.documentElement) return;
  const p = sanitizePrefs(prefs);
  const el = doc.documentElement;
  el.setAttribute("data-reader-theme", p.theme);
  el.setAttribute("data-reader-sidebar", p.sidebarOpen ? "open" : "closed");
  el.style.setProperty("--rd-font-size", `${p.fontSize}px`);
  el.style.setProperty("--rd-line-height", String(p.lineHeight));
  el.style.setProperty("--rd-width", `${WIDTHS[p.width]}px`);
}

/**
 * Script en línea que aplica las preferencias antes de que React hidrate,
 * para evitar el parpadeo de tema/tamaño en la primera carga. No genera
 * marcado: solo toca atributos de <html>, que tiene suppressHydrationWarning.
 */
export function buildBootScript() {
  return `(function(){try{var p=JSON.parse(localStorage.getItem(${JSON.stringify(
    PREFS_KEY
  )})||"{}")||{};var W=${JSON.stringify(WIDTHS)};var d=document.documentElement;function c(n,a,b){return Math.min(b,Math.max(a,n))}d.setAttribute("data-reader-theme",p.theme==="light"?"light":"dark");d.setAttribute("data-reader-sidebar",p.sidebarOpen===false?"closed":"open");if(typeof p.fontSize==="number"&&isFinite(p.fontSize))d.style.setProperty("--rd-font-size",c(Math.round(p.fontSize),${FONT_SIZE.min},${FONT_SIZE.max})+"px");if(typeof p.lineHeight==="number"&&isFinite(p.lineHeight))d.style.setProperty("--rd-line-height",String(c(p.lineHeight,${LINE_HEIGHT.min},${LINE_HEIGHT.max})));if(Object.prototype.hasOwnProperty.call(W,p.width))d.style.setProperty("--rd-width",W[p.width]+"px")}catch(e){}})();`;
}
