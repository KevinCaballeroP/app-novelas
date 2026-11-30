"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { chapterHref } from "@/lib/readerNav";
import { loadProgress } from "@/lib/readerStorage";

// Botón "Empezar / Continuar leyendo". El progreso vive en localStorage, así
// que en el servidor y en la primera pintura del cliente se muestra
// "Empezar a leer" y solo después de montar se cambia (sin errores de hidratación).
export default function ContinueReading({ novelId, total }) {
  const [saved, setSaved] = useState(null);

  useEffect(() => {
    const p = loadProgress(novelId);
    if (p && p.index < total) setSaved(p);
  }, [novelId, total]);

  if (!total) return null;

  const style = {
    display: "inline-flex",
    flexDirection: "column",
    alignItems: "center",
    gap: 2,
    marginTop: "1.5rem",
    padding: "0.75rem 1.5rem",
    borderRadius: 12,
    background: "linear-gradient(135deg, #007bff, #00b7ff)",
    color: "#fff",
    textDecoration: "none",
    fontWeight: 600,
    maxWidth: "100%",
    boxSizing: "border-box",
  };

  if (!saved) {
    return (
      <Link href={chapterHref(novelId, 0)} style={style}>
        📖 Empezar a leer
      </Link>
    );
  }

  return (
    <Link href={chapterHref(novelId, saved.index)} style={style}>
      <span>▶ Continuar leyendo</span>
      <span style={{ fontWeight: 400, fontSize: "0.85rem", opacity: 0.9 }}>
        {saved.title || `Capítulo ${saved.index + 1}`} · {Math.round(saved.ratio * 100)}%
      </span>
    </Link>
  );
}
