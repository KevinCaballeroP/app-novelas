"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { chapterHref, filterChapterIndex } from "@/lib/readerNav";
import { IconClose } from "./Icons";

// Caché en memoria del índice por novela: se reutiliza al cambiar de capítulo.
// Solo se escribe en efectos (cliente), nunca durante el render en servidor.
const indexCache = new Map();

export default function ChapterSidebar({
  novelId,
  novelTitle,
  currentIndex,
  total,
  open,
  inert,
  onNavigate,
  onClose,
}) {
  const [items, setItems] = useState(null);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [query, setQuery] = useState("");
  const listRef = useRef(null);

  useEffect(() => {
    const cached = indexCache.get(novelId);
    if (cached && cached.length === total) {
      setItems(cached);
      return;
    }
    let alive = true;
    setError(false);
    fetch(`/api/novels/${encodeURIComponent(novelId)}/chapters`)
      .then((r) => {
        if (!r.ok) throw new Error(String(r.status));
        return r.json();
      })
      .then((d) => {
        indexCache.set(novelId, d.chapters);
        if (alive) setItems(d.chapters);
      })
      .catch(() => alive && setError(true));
    return () => {
      alive = false;
    };
  }, [novelId, total, retry]);

  const visible = useMemo(
    () => (items ? filterChapterIndex(items, query) : []),
    [items, query]
  );

  // Centra el capítulo actual dentro de la lista (sin mover la página).
  useEffect(() => {
    if (query || inert) return;
    const list = listRef.current;
    const el = list?.querySelector('[aria-current="page"]');
    if (!list || !el) return;
    list.scrollTop = el.offsetTop - list.clientHeight / 2 + el.clientHeight / 2;
  }, [items, currentIndex, inert, query]);

  return (
    <nav
      id="rd-sidebar"
      className={`rd-sidebar${open ? " is-open" : ""}`}
      aria-label="Índice de capítulos"
      inert={inert}
    >
      <div className="rd-sidebar-head">
        <div className="rd-sidebar-heading">
          <Link href={`/novel/${novelId}`} className="rd-sidebar-novel">
            {novelTitle}
          </Link>
          <span className="rd-sidebar-count">{total} capítulos</span>
        </div>
        <button
          type="button"
          className="rd-icon-btn"
          onClick={onClose}
          aria-label="Cerrar índice"
        >
          <IconClose />
        </button>
      </div>

      <div className="rd-sidebar-search">
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Buscar por nombre o número"
          aria-label="Buscar capítulo"
        />
      </div>

      <ol className="rd-sidebar-list" ref={listRef}>
        {error && (
          <li className="rd-sidebar-msg">
            No se pudo cargar el índice.{" "}
            <button type="button" className="rd-link-btn" onClick={() => setRetry((n) => n + 1)}>
              Reintentar
            </button>
          </li>
        )}
        {!error && !items && <li className="rd-sidebar-msg">Cargando índice…</li>}
        {items && visible.length === 0 && (
          <li className="rd-sidebar-msg">Ningún capítulo coincide.</li>
        )}
        {visible.map((ch) => (
          <li key={ch.index}>
            <Link
              href={chapterHref(novelId, ch.index)}
              prefetch={false}
              className="rd-sidebar-item"
              aria-current={ch.index === currentIndex ? "page" : undefined}
              onClick={onNavigate}
            >
              <span className="rd-sidebar-num">{ch.position ?? ch.index + 1}</span>
              <span className="rd-sidebar-title">{ch.title}</span>
            </Link>
          </li>
        ))}
      </ol>
    </nav>
  );
}
