import { useMemo } from "react";
import { parseChapterContent } from "@/lib/chapterFormat";

// Renderiza el árbol de Markdown en línea como elementos React.
// No se usa dangerouslySetInnerHTML: todo el texto se escapa.
function Inline({ nodes }) {
  return nodes.map((n, i) => {
    if (typeof n === "string") return n;
    const Tag = n.type === "strong" ? "strong" : "em";
    return (
      <Tag key={i}>
        <Inline nodes={n.children} />
      </Tag>
    );
  });
}

export default function ChapterContent({ content }) {
  const blocks = useMemo(() => parseChapterContent(content), [content]);

  return (
    <div className="chapter-body">
      {blocks.map((b, i) => {
        switch (b.type) {
          case "scene-break":
            return (
              <div key={i} className="cb-scene-break" role="separator">
                <span aria-hidden="true">{b.text}</span>
              </div>
            );
          case "heading": {
            // h1 se reserva para el título del capítulo en el lector.
            const Tag = `h${Math.min(Math.max(b.level, 2), 6)}`;
            return (
              <Tag key={i} className="cb-heading">
                <Inline nodes={b.inline} />
              </Tag>
            );
          }
          case "quote":
            return (
              <blockquote key={i} className="cb-quote">
                <Inline nodes={b.inline} />
              </blockquote>
            );
          case "dialogue":
            return (
              <p key={i} className="cb-p cb-dialogue">
                <Inline nodes={b.inline} />
              </p>
            );
          default:
            return (
              <p key={i} className="cb-p">
                <Inline nodes={b.inline} />
              </p>
            );
        }
      })}
    </div>
  );
}
