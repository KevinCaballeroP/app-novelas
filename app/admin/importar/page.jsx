"use client";

// Admin → Probar archivo de importación (etapa T1).
// Solo ANALIZA el archivo en el navegador: no guarda nada en la base de datos.
// La única petición es de lectura (/api/admin/content) para comparar con una novela.

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { analyzeImportFile, MAX_FILE_BYTES } from "@/lib/import";
import { CHATGPT_INSTRUCTIONS, JSON_TEMPLATE, MARKDOWN_TEMPLATE } from "@/lib/import/templates";
import ChapterContent from "@/componets/ChapterContent";
import "@/style/importer.css";

const KIND_LABEL = {
  chapter: "Capítulo",
  prologue: "Prólogo",
  epilogue: "Epílogo",
  interlude: "Interludio",
  special: "Especial",
  extra: "Extra",
};
const FORMAT_LABEL = {
  "json-v1": "JSON app-novelas v1",
  "markdown-v1": "Markdown app-novelas v1 (estricto)",
  "markdown-flexible": "Markdown / texto libre (modo flexible)",
  "json-invalid": "JSON con errores",
  "too-large": "Archivo demasiado grande",
};
const LEVEL_LABEL = { error: "Errores", warning: "Avisos", info: "Información" };
const STATUS_ICON = { ok: "✓", warning: "⚠", error: "✖" };

function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const fmt = (n) => (typeof n === "number" ? n.toLocaleString("es") : "—");

export default function ImportTestPage() {
  const [novels, setNovels] = useState([]);
  const [novelId, setNovelId] = useState("");
  const [source, setSource] = useState(null); // { name, text, size }
  const [pasted, setPasted] = useState("");
  const [dragging, setDragging] = useState(false);
  const [readError, setReadError] = useState("");
  const [selectedKey, setSelectedKey] = useState(null);
  const [view, setView] = useState("original");
  const [levels, setLevels] = useState({ error: true, warning: true, info: false });
  const [copied, setCopied] = useState(false);
  const inputRef = useRef(null);

  useEffect(() => {
    fetch("/api/admin/content", { cache: "no-store" })
      .then((r) => (r.status === 401 ? (window.location.href = "/login") : r.json()))
      .then((d) => setNovels(d?.novels || []))
      .catch(() => {});
  }, []);

  const novel = novels.find((n) => n._id === novelId) || null;
  const existingChapters = useMemo(
    () => (novel ? (novel.chapters || []).map((c, index) => ({ index, title: c.title || "", content: c.content || "" })) : null),
    [novel]
  );

  const result = useMemo(
    () => (source ? analyzeImportFile(source.text, { fileName: source.name, existingChapters }) : null),
    [source, existingChapters]
  );
  const selected = result?.chapters.find((c) => c.key === selectedKey) || result?.chapters[0] || null;

  const loadFile = async (file) => {
    setReadError("");
    if (!file) return;
    if (file.size > MAX_FILE_BYTES) return setReadError(`El archivo supera ${MAX_FILE_BYTES / 1024 / 1024} MB.`);
    if (!/\.(md|markdown|txt|json)$/i.test(file.name)) {
      setReadError("Formato no admitido. Usa .md, .markdown, .txt o .json.");
      return;
    }
    const text = await file.text();
    setSource({ name: file.name, text, size: file.size });
    setSelectedKey(null);
  };

  const analyzePasted = () => {
    if (!pasted.trim()) return;
    setSource({ name: "texto-pegado.md", text: pasted, size: new Blob([pasted]).size });
    setSelectedKey(null);
  };

  const copyInstructions = async () => {
    try {
      await navigator.clipboard.writeText(CHATGPT_INSTRUCTIONS);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      download("instrucciones-chatgpt.txt", CHATGPT_INSTRUCTIONS, "text/plain");
    }
  };

  const issuesShown = result?.issues.filter((i) => levels[i.level]) || [];
  const chapterIssues = selected ? result.issues.filter((i) => i.chapterKey === selected.key) : [];

  return (
    <div className="imp-page">
      <header className="imp-header">
        <Link href="/admin" className="imp-back">⬅ Panel</Link>
        <div>
          <h1>Probar archivo de importación</h1>
          <p className="imp-sub">
            Analiza un archivo de ChatGPT y muestra qué capítulos se detectan. <strong>No guarda nada.</strong>
          </p>
        </div>
      </header>

      <section className="imp-grid">
        <div className="imp-card">
          <h2>1. Archivo</h2>
          <div
            className={`imp-drop${dragging ? " is-dragging" : ""}`}
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              loadFile(e.dataTransfer.files?.[0]);
            }}
            onClick={() => inputRef.current?.click()}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && inputRef.current?.click()}
          >
            <strong>Arrastra aquí un archivo .md, .txt o .json</strong>
            <span>o haz clic para elegirlo</span>
            {source && (
              <span className="imp-file">
                📄 {source.name} · {fmt(Math.round(source.size / 1024))} KB
              </span>
            )}
          </div>
          <input
            ref={inputRef}
            type="file"
            accept=".md,.markdown,.txt,.json,text/markdown,text/plain,application/json"
            hidden
            onChange={(e) => {
              loadFile(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
          {readError && <p className="imp-error">{readError}</p>}

          <details className="imp-paste">
            <summary>…o pega el texto directamente</summary>
            <textarea
              value={pasted}
              onChange={(e) => setPasted(e.target.value)}
              placeholder="## Capítulo 1 — Título&#10;Texto del capítulo…"
              rows={8}
            />
            <button type="button" className="imp-btn" onClick={analyzePasted} disabled={!pasted.trim()}>
              Analizar texto pegado
            </button>
          </details>
        </div>

        <div className="imp-card">
          <h2>2. Comparar con una novela (opcional)</h2>
          <select value={novelId} onChange={(e) => setNovelId(e.target.value)} className="imp-select">
            <option value="">No comparar</option>
            {novels.map((n) => (
              <option key={n._id} value={n._id}>
                {n.title} ({n.chapters?.length || 0} caps.)
              </option>
            ))}
          </select>
          <p className="imp-hint">
            Avisa si un número ya existe, si el texto es idéntico a uno publicado o si la numeración no continúa.
          </p>
          <h2 className="imp-mt">Formato para ChatGPT</h2>
          <div className="imp-actions">
            <button type="button" className="imp-btn" onClick={copyInstructions}>
              {copied ? "✓ Copiadas" : "Copiar instrucciones para ChatGPT"}
            </button>
            <button type="button" className="imp-btn ghost" onClick={() => download("plantilla-temporada.md", MARKDOWN_TEMPLATE, "text/markdown")}>
              Plantilla .md
            </button>
            <button type="button" className="imp-btn ghost" onClick={() => download("plantilla-temporada.json", JSON_TEMPLATE, "application/json")}>
              Plantilla .json
            </button>
          </div>
        </div>
      </section>

      {result && (
        <>
          <section className="imp-card">
            <h2>3. Resultado del análisis</h2>
            <div className="imp-stats">
              <Stat label="Formato" value={FORMAT_LABEL[result.format] || result.format} wide />
              <Stat label="Capítulos detectados" value={fmt(result.stats.chapters)} />
              <Stat
                label="Numeración"
                value={result.stats.firstNumber != null ? `${result.stats.firstNumber}–${result.stats.lastNumber}` : "—"}
              />
              <Stat
                label="Especiales"
                value={Object.entries(result.stats.byKind)
                  .filter(([k]) => k !== "chapter")
                  .map(([k, n]) => `${n} ${KIND_LABEL[k].toLowerCase()}`)
                  .join(", ") || "ninguno"}
              />
              <Stat label="Palabras" value={fmt(result.stats.words)} />
              <Stat label="Errores" value={result.stats.errors} tone={result.stats.errors ? "error" : "ok"} />
              <Stat label="Avisos" value={result.stats.warnings} tone={result.stats.warnings ? "warning" : "ok"} />
            </div>
            {result.meta?.novelTitle && (
              <p className="imp-meta">
                Novela en el archivo: <strong>{result.meta.novelTitle}</strong>
                {result.meta.season?.number ? ` · Temporada ${result.meta.season.number}` : ""}
                {result.meta.season?.title ? ` — ${result.meta.season.title}` : ""}
                {result.meta.season?.declaredChapterCount != null ? ` · declara ${result.meta.season.declaredChapterCount} capítulos` : ""}
              </p>
            )}
            {result.existing && (
              <p className="imp-meta">
                «{novel.title}» tiene {result.existing.count} capítulos
                {result.existing.lastNumber != null ? `; el último número es ${result.existing.lastNumber} (se esperaría continuar en el ${result.existing.nextExpected})` : ""}.
              </p>
            )}
            {result.memory && (
              <p className="imp-meta">
                🧠 Memoria narrativa detectada:{" "}
                {result.memory.groups
                  ? `${result.memory.groups.canon} canon · ${result.memory.groups.pending} pendientes · ${result.memory.groups.planned} planes`
                  : `${result.memory.items.length} elementos`}{" "}
                (se importará en una etapa posterior).
              </p>
            )}

            {result.issues.length > 0 && (
              <div className="imp-issues">
                <div className="imp-filter">
                  {["error", "warning", "info"].map((lv) => (
                    <label key={lv} className={`imp-chip ${lv}`}>
                      <input type="checkbox" checked={levels[lv]} onChange={(e) => setLevels({ ...levels, [lv]: e.target.checked })} />
                      {LEVEL_LABEL[lv]} ({result.issues.filter((i) => i.level === lv).length})
                    </label>
                  ))}
                </div>
                <ul>
                  {issuesShown.map((i, n) => (
                    <li key={n} className={`imp-issue ${i.level}`}>
                      <span className="imp-issue-icon">{i.level === "error" ? "✖" : i.level === "warning" ? "⚠" : "ℹ"}</span>
                      <span>
                        {i.message}
                        {i.line ? <em> · línea {i.line}</em> : null}
                        {i.chapterKey && (
                          <button type="button" className="imp-link" onClick={() => setSelectedKey(i.chapterKey)}>
                            ver capítulo
                          </button>
                        )}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {result.issues.length === 0 && <p className="imp-ok">✓ Sin errores ni avisos.</p>}
          </section>

          {result.chapters.length > 0 && (
            <section className="imp-review">
              <div className="imp-card imp-table-card">
                <h2>4. Capítulos detectados ({result.chapters.length})</h2>
                <div className="imp-table-wrap">
                  <table className="imp-table">
                    <thead>
                      <tr>
                        <th>#</th>
                        <th>Tipo</th>
                        <th>Nº</th>
                        <th>Título</th>
                        <th>Palabras</th>
                        <th>Estado</th>
                      </tr>
                    </thead>
                    <tbody>
                      {result.chapters.map((c, idx) => (
                        <tr
                          key={c.key}
                          className={`${c.status}${selected?.key === c.key ? " is-selected" : ""}`}
                          onClick={() => setSelectedKey(c.key)}
                        >
                          <td>{idx + 1}</td>
                          <td>{KIND_LABEL[c.kind]}</td>
                          <td>{c.number ?? "–"}</td>
                          <td className="imp-title-cell">{c.title}</td>
                          <td>{fmt(c.wordCount)}</td>
                          <td title={c.issueCodes.join(", ")}>
                            <span className={`imp-status ${c.status}`}>{STATUS_ICON[c.status]}</span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {selected && (
                <div className="imp-card imp-preview">
                  <div className="imp-preview-head">
                    <div>
                      <span className="imp-kicker">
                        {KIND_LABEL[selected.kind]}
                        {selected.number != null ? ` ${selected.number}` : ""} · {fmt(selected.wordCount)} palabras
                        {selected.headingLine ? ` · línea ${selected.headingLine}` : ""}
                        {selected.hasEndMarker ? " · con marcador de fin" : ""}
                      </span>
                      <h3>{selected.title}</h3>
                    </div>
                    <div className="imp-tabs" role="tablist">
                      <button type="button" className={view === "original" ? "on" : ""} onClick={() => setView("original")}>
                        Texto original
                      </button>
                      <button type="button" className={view === "reader" ? "on" : ""} onClick={() => setView("reader")}>
                        Como en el lector
                      </button>
                    </div>
                  </div>
                  {chapterIssues.length > 0 && (
                    <ul className="imp-chapter-issues">
                      {chapterIssues.map((i, n) => (
                        <li key={n} className={`imp-issue ${i.level}`}>
                          {i.message}
                        </li>
                      ))}
                    </ul>
                  )}
                  {view === "original" ? (
                    <pre className="imp-original">{selected.content || "(vacío)"}</pre>
                  ) : (
                    <div className="imp-reader">
                      <ChapterContent content={selected.content} />
                    </div>
                  )}
                </div>
              )}
            </section>
          )}
        </>
      )}
    </div>
  );
}

function Stat({ label, value, tone, wide }) {
  return (
    <div className={`imp-stat${tone ? ` ${tone}` : ""}${wide ? " wide" : ""}`}>
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}
