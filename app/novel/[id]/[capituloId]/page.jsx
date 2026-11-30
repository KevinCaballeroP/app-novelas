import { cache } from "react";
import { notFound } from "next/navigation";
import { connectToDB } from "@/lib/mongodb";
import { Novel } from "@/models/Novel";
import { getChapterByIndex } from "@/lib/novelQueries";
import { buildBootScript } from "@/lib/readerStorage";
import Reader from "./Reader";

export const dynamic = "force-dynamic";

// Solo se lee el capítulo pedido (más los títulos vecinos), no la novela entera.
const loadChapter = cache(async (id, capituloId) => {
  await connectToDB();
  return getChapterByIndex(Novel, id, capituloId);
});

export async function generateMetadata({ params }) {
  const { id, capituloId } = await params;
  const { status, body } = await loadChapter(id, capituloId);
  if (status !== 200) return { title: "Capítulo no encontrado · SPT Novelas" };
  return { title: `${body.chapter.title} · ${body.novel.title}` };
}

export default async function ChapterPage({ params }) {
  const { id, capituloId } = await params;
  const { status, body } = await loadChapter(id, capituloId);
  if (status !== 200) notFound();

  return (
    <>
      {/* Aplica tema y tamaño guardados antes de hidratar (evita parpadeo). */}
      <script dangerouslySetInnerHTML={{ __html: buildBootScript() }} />
      <Reader data={body} />
    </>
  );
}
