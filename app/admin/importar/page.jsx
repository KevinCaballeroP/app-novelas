"use client";

// Admin → Importar capítulos (T1 + M1).
// El análisis se hace en el navegador y no guarda nada. Solo al pulsar
// «Importar» (y confirmar) se envía el archivo al servidor, que lo vuelve a
// validar y añade los capítulos seleccionados AL FINAL de la novela.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { analyzeImportFile, MAX_FILE_BYTES } from "@/lib/import";
import { CHAPTER_BLOCKING, planImport } from "@/lib/import/plan";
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
const MAX_SEND_BYTES = 4 * 1024 * 1024;
const newImportId = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, "0")).join("");
const fmtDate = (d) => (d ? new Date(d).toLocaleString("es") : "");
const STATUS_TEXT = { applied: "Aplicada", undone: "Deshecha", failed: "Fallida", pending: "Pendiente" };

/** Capítulos que se pueden importar: sin conflictos; de dos números iguales, solo el primero. */
function defaultSelection(result) {
  if (!result) return new Set();
  const blocked = new Set(result.issues.filter((i) => i.chapterKey && CHAPTER_BLOCKING.has(i.code)).map((i) => i.chapterKey));
  const numbers = new Set();
  const keys = new Set();
  for (const c of result.chapters) {
    if (blocked.has(c.key)) continue;
    if (c.kind === "chapter" && c.number !== null) {
      if (numbers.has(c.number)) continue;
      numbers.add(c.number);
    }
    keys.add(c.key);
  }
  return keys;
}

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

  // Importación
  const [picked, setPicked] = useState(new Set());
  const [publishMode, setPublishMode] = useState("draft");
  const [ack, setAck] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importResult, setImportResult] = useState(null);
  const [importError, setImportError] = useState(null);
  const [history, setHistory] = useState([]);
  const importIdRef = useRef(null); // se reutiliza al reintentar la MISMA importación

  const loadNovels = useCallback(async () => {
    const r = await fetch("/api/admin/content", { cache: "no-store" });
    if (r.status === 401) {
      window.location.href = "/login";
      return;
    }
    const d = await r.json().catch(() => null);
    setNovels(d?.novels || []);
  }, []);

  const loadHistory = useCallback(async (id) => {
    if (!id) return setHistory([]);
    const r = await fetch(`/api/admin/novels/${id}/imports`, { cache: "no-store" });
    const d = await r.json().catch(() => null);
    setHistory(r.ok ? d?.imports || [] : []);
  }, []);

  useEffect(() => {
    loadNovels();
  }, [loadNovels]);

  useEffect(() => {
    loadHistory(novelId);
    setImportResult(null);
    setImportError(null);
  }, [novelId, loadHistory]);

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

  // Selección por defecto al cambiar el archivo o la novela
  useEffect(() => {
    setPicked(defaultSelection(result));
    setAck(false);
  }, [result]);

  // Cualquier cambio en lo que se va a importar crea una importación nueva
  useEffect(() => {
    importIdRef.current = null;
  }, [source, novelId, picked, publishMode]);

  const plan = useMemo(
    () => (result && novel ? planImport(result, { selectedKeys: [...picked], acknowledgeWarnings: ack }) : null),
    [result, novel, picked, ack]
  );
  const tooBig = source ? new Blob([source.text]).size > MAX_SEND_BYTES : false;

  const togglePick = (key) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const doImport = async () => {
    if (!plan?.ok || !novel || importing) return;
    const n = picked.size;
    const modeText = publishMode === "publish" ? "PUBLICADOS (visibles para los lectores)" : "BORRADORES (no visibles todavía)";
    if (!confirm(`Se añadirán ${n} capítulo(s) al final de «${novel.title}» como ${modeText}.\n\nNo se modifica ningún capítulo existente. ¿Continuar?`)) return;
    importIdRef.current ??= newImportId();
    setImporting(true);
    setImportError(null);
    try {
      const res = await fetch(`/api/admin/novels/${novel._id}/imports`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          importId: importIdRef.current,
          expectedUpdatedAt: novel.updatedAt ?? null,
          fileName: source.name,
          text: source.text,
          selectedKeys: [...picked],
          publish: publishMode === "publish",
          acknowledgeWarnings: ack,
        }),
      });
      if (res.status === 401) {
        window.location.href = "/login";
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setImportError(data);
        return;
      }
      setImportResult(data);
      importIdRef.current = null;
      await loadNovels();
      await loadHistory(novel._id);
    } catch {
      setImportError({ error: "No se pudo conectar con el servidor. Puedes reintentar: la importación no se duplicará." });
    } finally {
      setImporting(false);
    }
  };

  const publishIds = async (ids) => {
    if (!novel || !ids.length) return;
    if (!confirm(`¿Publicar ${ids.length} capítulo(s)? Serán visibles para los lectores.`)) return;
    const res = await fetch(`/api/admin/novels/${novel._id}/publish`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chapterIds: ids }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return alert(data.error || "No se pudo publicar");
    alert(`Publicados: ${data.published}`);
    await loadNovels();
    await loadHistory(novel._id);
  };

  const undo = async (rec) => {
    if (!novel) return;
    if (!confirm(`¿Deshacer la importación de «${rec.fileName}»? Se retirarán sus ${rec.chapters.length} capítulo(s) en borrador. Los demás capítulos no cambian.`)) return;
    const res = await fetch(`/api/admin/novels/${novel._id}/imports/${rec.importId}/undo`, { method: "POST" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return alert(data.error || "No se pudo deshacer");
    alert(`Importación deshecha: ${data.undone} capítulo(s) retirados.`);
    setImportResult(null);
    await loadNovels();
    await loadHistory(novel._id);
  };

  // Estado actual de los capítulos de cada importación (borrador / publicado)
  const statusById = useMemo(
    () => new Map((novel?.chapters || []).map((c, index) => [String(c._id), { status: c.status === "draft" ? "draft" : "published", index }])),
    [novel]
  );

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
          <h1>Importar capítulos</h1>
          <p className="imp-sub">
            Elige la novela, sube el archivo de ChatGPT y revisa lo detectado. <strong>No se guarda nada hasta que confirmes.</strong>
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
          <h2>2. Novela de destino</h2>
          <select value={novelId} onChange={(e) => setNovelId(e.target.value)} className="imp-select">
            <option value="">— Solo analizar (sin novela) —</option>
            {novels.map((n) => {
              const drafts = (n.chapters || []).filter((c) => c.status === "draft").length;
              return (
                <option key={n._id} value={n._id}>
                  {n.title} ({n.chapters?.length || 0} caps.{drafts ? `, ${drafts} en borrador` : ""})
                </option>
              );
            })}
          </select>
          <p className="imp-hint">
            Los capítulos se añaden <strong>al final</strong>. Se avisa si un número ya existe, si el texto es idéntico a uno
            existente o si la numeración no continúa.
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
                        {novel && (
                          <th>
                            <span className="imp-sr">Importar</span>
                          </th>
                        )}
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
                          {novel && (
                            <td onClick={(e) => e.stopPropagation()}>
                              <input
                                type="checkbox"
                                aria-label={`Importar ${c.title}`}
                                checked={picked.has(c.key)}
                                onChange={() => togglePick(c.key)}
                              />
                            </td>
                          )}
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

          {novel && result.chapters.length > 0 && (
            <section className="imp-card imp-import">
              <h2>5. Importar en «{novel.title}»</h2>
              <p className="imp-meta">
                Seleccionados: <strong>{picked.size}</strong> de {result.chapters.length} ·{" "}
                <button type="button" className="imp-link" onClick={() => setPicked(defaultSelection(result))}>
                  seleccionar los válidos
                </button>{" "}
                ·{" "}
                <button type="button" className="imp-link" onClick={() => setPicked(new Set())}>
                  ninguno
                </button>
              </p>
              <fieldset className="imp-mode">
                <legend>Al importar, los capítulos quedarán:</legend>
                <label className={publishMode === "draft" ? "on" : ""}>
                  <input type="radio" name="mode" checked={publishMode === "draft"} onChange={() => setPublishMode("draft")} />
                  <span>
                    <strong>📝 Como borrador</strong> (recomendado): no se muestran a los lectores hasta que los publiques.
                  </span>
                </label>
                <label className={publishMode === "publish" ? "on" : ""}>
                  <input type="radio" name="mode" checked={publishMode === "publish"} onChange={() => setPublishMode("publish")} />
                  <span>
                    <strong>✅ Publicados</strong>: visibles para los lectores al confirmar.
                  </span>
                </label>
              </fieldset>

              {plan && !plan.ok && !plan.needsAcknowledgement && (
                <ul className="imp-chapter-issues">
                  {plan.blocking.map((b, i) => (
                    <li key={i} className="imp-issue error">
                      ✖ {b.message}
                    </li>
                  ))}
                </ul>
              )}
              {plan?.needsAcknowledgement && (
                <label className="imp-ack">
                  <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} />
                  <span>He revisado los avisos de los capítulos seleccionados y quiero importar igualmente.</span>
                </label>
              )}
              {tooBig && <p className="imp-error">El archivo supera 4 MB: divídelo en partes para importarlo.</p>}

              <div className="imp-actions">
                <button type="button" className="imp-btn" disabled={!plan?.ok || importing || tooBig} onClick={doImport}>
                  {importing
                    ? "Importando…"
                    : `Importar ${picked.size} capítulo${picked.size === 1 ? "" : "s"} ${publishMode === "publish" ? "y publicar" : "como borrador"}`}
                </button>
              </div>

              {importError && (
                <div className="imp-result error" role="alert">
                  <strong>{importError.error || "No se pudo importar."}</strong> No se añadió ningún capítulo.
                  {importError.blocking?.length > 0 && (
                    <ul>
                      {importError.blocking.map((b, i) => (
                        <li key={i}>{b.message}</li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
              {importResult && (
                <div className="imp-result ok" role="status">
                  <strong>
                    {importResult.alreadyApplied
                      ? "Esta importación ya estaba aplicada: no se duplicó nada."
                      : `✓ Se añadieron ${importResult.added} capítulo(s) ${importResult.status === "published" ? "publicados" : "como borrador"}.`}
                  </strong>
                  <ul>
                    {(importResult.import?.chapters || []).map((c, i) => {
                      const st = statusById.get(String(importResult.import.chapterIds?.[i]));
                      return (
                        <li key={c.index}>
                          Posición {c.index + 1}: {c.title}{" "}
                          {st?.status === "published" ? (
                            <a href={`/novel/${novel._id}/${c.index}`} target="_blank" rel="noreferrer">
                              leer ↗
                            </a>
                          ) : (
                            <em>(borrador)</em>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
            </section>
          )}
        </>
      )}

      {novel && (
        <section className="imp-card">
          <h2>Historial de importaciones de «{novel.title}»</h2>
          {history.length === 0 && <p className="imp-hint">Todavía no hay importaciones.</p>}
          <ul className="imp-history">
            {history.map((h) => {
              const drafts = h.chapterIds.filter((id) => statusById.get(id)?.status === "draft");
              return (
                <li key={h.importId}>
                  <div>
                    <strong>{h.fileName || "(sin nombre)"}</strong> · {h.chapters.length} capítulo(s) ·{" "}
                    <span className={`imp-hstatus ${h.status}`}>{STATUS_TEXT[h.status] || h.status}</span>
                    <div className="imp-hint">
                      {fmtDate(h.appliedAt || h.createdAt)}
                      {h.status === "applied" ? ` · ${drafts.length} en borrador, ${h.chapterIds.length - drafts.length} publicados` : ""}
                      {h.status === "applied" && !h.canUndo && h.undoReason ? ` · No se puede deshacer: ${h.undoReason}` : ""}
                    </div>
                  </div>
                  <div className="imp-actions">
                    {h.status === "applied" && drafts.length > 0 && (
                      <button type="button" className="imp-btn" onClick={() => publishIds(drafts)}>
                        Publicar {drafts.length}
                      </button>
                    )}
                    {h.canUndo && (
                      <button type="button" className="imp-btn ghost danger" onClick={() => undo(h)}>
                        Deshacer
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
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
