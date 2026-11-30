"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import ChapterContent from "@/componets/ChapterContent";
import ChapterSidebar from "./ChapterSidebar";
import ReaderSettings from "./ReaderSettings";
import {
  IconArrowUp,
  IconChevronLeft,
  IconChevronRight,
  IconList,
  IconType,
} from "./Icons";
import {
  chapterHref,
  computeReadProgress,
  ratioToScrollY,
  shouldRestorePosition,
} from "@/lib/readerNav";
import {
  DEFAULT_PREFS,
  applyPrefsToDocument,
  loadPrefs,
  loadProgress,
  sanitizePrefs,
  savePrefs,
  saveProgress,
} from "@/lib/readerStorage";
import "@/style/reader.css";

const DESKTOP_MQ = "(min-width: 1024px)";

const measure = () => ({
  scrollY: window.scrollY,
  viewportHeight: window.innerHeight,
  docHeight: document.documentElement.scrollHeight,
});

const prefersReducedMotion = () =>
  window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

const isTypingTarget = (el) =>
  el?.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el?.tagName);

export default function Reader({ data }) {
  const { novel, index, total, chapter, prev, next } = data;
  // index = posición real en la URL (estable); position = orden entre los publicados.
  const position = data.position ?? index + 1;
  const novelId = novel._id;
  const router = useRouter();

  // Todo lo que depende de localStorage o del tamaño de pantalla arranca con
  // valores por defecto (iguales en servidor y cliente) y se ajusta tras montar.
  const [prefs, setPrefs] = useState(DEFAULT_PREFS);
  const [isDesktop, setIsDesktop] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [progress, setProgress] = useState(0);
  const [showTop, setShowTop] = useState(false);
  const [restoredToast, setRestoredToast] = useState(false);

  const internalNav = useRef(false); // true si el cambio de capítulo vino del propio lector
  const settingsRef = useRef(null);

  // Preferencias guardadas
  useEffect(() => {
    const p = loadPrefs();
    setPrefs(p);
    applyPrefsToDocument(p);
  }, []);

  const updatePrefs = useCallback(
    (patch) => {
      const finalPrefs = sanitizePrefs({ ...prefs, ...patch });
      savePrefs(finalPrefs);
      setPrefs(finalPrefs);
      applyPrefsToDocument(finalPrefs);
    },
    [prefs]
  );

  // Escritorio / móvil
  useEffect(() => {
    const mq = window.matchMedia(DESKTOP_MQ);
    const sync = () => setIsDesktop(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  // Al abrir un capítulo: restaurar la posición si se entró desde fuera del
  // lector (enlace directo, recarga, "continuar leyendo"); si no, empezar arriba.
  useEffect(() => {
    const fromInside = internalNav.current;
    internalNav.current = false;
    setDrawerOpen(false);
    setSettingsOpen(false);
    setRestoredToast(false);

    const saved = loadProgress(novelId);
    if (!fromInside && shouldRestorePosition(saved, index)) {
      // setTimeout (no requestAnimationFrame): rAF se pausa en pestañas en
      // segundo plano y la restauración se perdería.
      const t = setTimeout(() => {
        window.scrollTo({ top: ratioToScrollY(saved.ratio, measure()), behavior: "instant" });
        setRestoredToast(true);
      }, 0);
      return () => clearTimeout(t);
    }
    saveProgress(novelId, { index, ratio: 0, title: chapter.title });
  }, [novelId, index, chapter.title]);

  // Progreso, botón "volver arriba" y guardado de la posición
  useEffect(() => {
    let tick = 0;
    let saveTimer = 0;
    const update = () => {
      tick = 0;
      const m = measure();
      const ratio = computeReadProgress(m);
      setProgress(ratio);
      setShowTop(m.scrollY > 600);
      clearTimeout(saveTimer);
      saveTimer = setTimeout(
        () => saveProgress(novelId, { index, ratio, title: chapter.title }),
        400
      );
    };
    // Limita las actualizaciones a ~20 por segundo mientras se desplaza.
    const onScroll = () => {
      if (!tick) tick = setTimeout(update, 50);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    onScroll();
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      clearTimeout(tick);
      clearTimeout(saveTimer);
    };
  }, [novelId, index, chapter.title]);

  // El aviso de posición restaurada desaparece solo
  useEffect(() => {
    if (!restoredToast) return;
    const t = setTimeout(() => setRestoredToast(false), 6000);
    return () => clearTimeout(t);
  }, [restoredToast]);

  // Bloquear el scroll de fondo con el índice abierto en móvil
  useEffect(() => {
    if (!drawerOpen || isDesktop) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [drawerOpen, isDesktop]);

  // Cerrar el panel de preferencias al pulsar fuera
  useEffect(() => {
    if (!settingsOpen) return;
    const onDown = (e) => {
      if (settingsRef.current?.contains(e.target)) return;
      if (e.target.closest?.("[data-settings-toggle]")) return;
      setSettingsOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [settingsOpen]);

  const goTo = useCallback(
    (target) => {
      if (target === null || target === undefined) return;
      internalNav.current = true;
      router.push(chapterHref(novelId, target));
    },
    [router, novelId]
  );

  // Teclado: ← / → cambian de capítulo, Esc cierra paneles
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === "Escape") {
        setDrawerOpen(false);
        setSettingsOpen(false);
        return;
      }
      if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      if (isTypingTarget(e.target) || drawerOpen || settingsOpen) return;
      if (e.key === "ArrowLeft" && prev) goTo(prev.index);
      if (e.key === "ArrowRight" && next) goTo(next.index);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [prev, next, goTo, drawerOpen, settingsOpen]);

  const markInternal = () => {
    internalNav.current = true;
  };

  const toggleIndex = () => {
    if (window.matchMedia(DESKTOP_MQ).matches) {
      updatePrefs({ sidebarOpen: !prefs.sidebarOpen });
    } else {
      setDrawerOpen((o) => !o);
    }
  };

  const closeIndex = () => {
    if (window.matchMedia(DESKTOP_MQ).matches) updatePrefs({ sidebarOpen: false });
    else setDrawerOpen(false);
  };

  const scrollToTop = () => {
    window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? "auto" : "smooth" });
    setRestoredToast(false);
  };

  const indexVisible = isDesktop ? prefs.sidebarOpen : drawerOpen;
  const percent = Math.round(progress * 100);

  return (
    <div className="reader-root">
      <div className="rd-progress" aria-hidden="true">
        <span style={{ transform: `scaleX(${progress})` }} />
      </div>

      <ChapterSidebar
        novelId={novelId}
        novelTitle={novel.title}
        currentIndex={index}
        total={total}
        open={drawerOpen}
        inert={!indexVisible}
        onNavigate={markInternal}
        onClose={closeIndex}
      />
      {drawerOpen && !isDesktop && (
        <div className="rd-backdrop" onClick={() => setDrawerOpen(false)} aria-hidden="true" />
      )}

      <div className="rd-shell">
        <header className="rd-toolbar">
          <button
            type="button"
            className="rd-icon-btn"
            onClick={toggleIndex}
            aria-label={indexVisible ? "Ocultar índice" : "Mostrar índice"}
            aria-expanded={indexVisible}
            aria-controls="rd-sidebar"
          >
            <IconList />
          </button>

          <div className="rd-toolbar-title">
            <Link href={`/novel/${novelId}`} className="rd-toolbar-novel">
              {novel.title}
            </Link>
            <span className="rd-toolbar-sub">
              {position} / {total} · {percent}%
            </span>
          </div>

          <div className="rd-toolbar-actions">
            {prev ? (
              <Link
                href={chapterHref(novelId, prev.index)}
                className="rd-icon-btn"
                aria-label={`Capítulo anterior: ${prev.title}`}
                title="Capítulo anterior (←)"
                onClick={markInternal}
              >
                <IconChevronLeft />
              </Link>
            ) : (
              <span className="rd-icon-btn is-disabled" aria-hidden="true">
                <IconChevronLeft />
              </span>
            )}
            {next ? (
              <Link
                href={chapterHref(novelId, next.index)}
                className="rd-icon-btn"
                aria-label={`Capítulo siguiente: ${next.title}`}
                title="Capítulo siguiente (→)"
                onClick={markInternal}
              >
                <IconChevronRight />
              </Link>
            ) : (
              <span className="rd-icon-btn is-disabled" aria-hidden="true">
                <IconChevronRight />
              </span>
            )}
            <button
              type="button"
              className="rd-icon-btn"
              data-settings-toggle
              onClick={() => setSettingsOpen((o) => !o)}
              aria-label="Preferencias de lectura"
              aria-expanded={settingsOpen}
            >
              <IconType />
            </button>
          </div>

          {settingsOpen && (
            <ReaderSettings prefs={prefs} onChange={updatePrefs} panelRef={settingsRef} />
          )}
        </header>

        <main className="rd-main">
          <article className="reader-content">
            {/* Posición en la lista; no se usa "Capítulo N" porque el título
                almacenado puede tener su propia numeración. */}
            <p className="rd-kicker">
              {position} / {total}
            </p>
            <h1 className="reader-title">{chapter.title}</h1>

            <div className="reader-text">
              <ChapterContent content={chapter.content} />
            </div>

            <nav className="rd-chapter-nav" aria-label="Navegación entre capítulos">
              {prev ? (
                <Link
                  href={chapterHref(novelId, prev.index)}
                  className="rd-nav-card rd-nav-prev"
                  onClick={markInternal}
                >
                  <span className="rd-nav-label">← Anterior</span>
                  <span className="rd-nav-title">{prev.title}</span>
                </Link>
              ) : (
                <span className="rd-nav-card is-empty" aria-hidden="true" />
              )}

              <button type="button" className="rd-nav-index" onClick={toggleIndex}>
                <IconList /> Índice
              </button>

              {next ? (
                <Link
                  href={chapterHref(novelId, next.index)}
                  className="rd-nav-card rd-nav-next"
                  onClick={markInternal}
                >
                  <span className="rd-nav-label">Siguiente →</span>
                  <span className="rd-nav-title">{next.title}</span>
                </Link>
              ) : (
                <Link href={`/novel/${novelId}`} className="rd-nav-card rd-nav-next rd-nav-end">
                  <span className="rd-nav-label">Fin de lo publicado</span>
                  <span className="rd-nav-title">Volver a la novela</span>
                </Link>
              )}
            </nav>
          </article>
        </main>
      </div>

      <button
        type="button"
        className={`rd-top${showTop ? " is-visible" : ""}`}
        onClick={scrollToTop}
        aria-label="Volver al inicio del capítulo"
        tabIndex={showTop ? 0 : -1}
      >
        <IconArrowUp />
      </button>

      {restoredToast && (
        <div className="rd-toast" role="status">
          Continuando donde lo dejaste.
          <button type="button" className="rd-link-btn" onClick={scrollToTop}>
            Ir al inicio
          </button>
        </div>
      )}
    </div>
  );
}
