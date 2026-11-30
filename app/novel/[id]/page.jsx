import { connectToDB } from "@/lib/mongodb";
import { Novel } from "@/models/Novel";
import User from "@/models/User";
import { withPublicAuthor } from "@/lib/authorNames";
import { isValidNovelId, chapterLabel, isPublished } from "@/lib/novelQueries";
import { chapterHref } from "@/lib/readerNav";
import Link from "next/link";
import ContinueReading from "./ContinueReading";
import "@/style/novel.css"; // 👈 Asegúrate de tener este archivo

export const dynamic = "force-dynamic";

export default async function NovelPage({ params }) {
  const { id } = await params;
  await connectToDB();

  if (!isValidNovelId(id)) {
    return <div className="novel-error">❌ ID inválido o no proporcionado</div>;
  }

 // Solo títulos de capítulos: el texto no hace falta para el índice.
 let novel = await Novel.findById(id).select("-chapters.content").lean();

// Convertir todo a JSON plano
novel = JSON.parse(JSON.stringify(novel));
  if (!novel) return <div className="novel-error">❌ Novela no encontrada</div>;

  // Nunca se muestra el usuario de acceso; solo el nombre público, si existe.
  novel = await withPublicAuthor(User, novel);

  // Solo capítulos publicados, con su índice REAL (el de la URL); los borradores no se muestran.
  const visible = (novel.chapters || [])
    .map((ch, index) => ({ ch, index }))
    .filter(({ ch }) => isPublished(ch));

  return (
    <div className="novel-container">
      {/* 🔙 Botón de volver al inicio */}
      <div className="novel-back">
        <Link href="/" className="back-button">
          ⬅️ Volver al inicio
        </Link>
      </div>

      {/* 📖 Información principal */}
      <div className="novel-header">
        {novel.cover && (
          <img
            src={novel.cover}
            alt={novel.title}
            className="novel-cover"
          />
        )}
        <div className="novel-info">
          <h1 className="novel-title">{novel.title}</h1>
          {novel.authorName && <p className="novel-author">Por {novel.authorName}</p>}
          <p className="novel-description">{novel.description}</p>
          {novel.genres?.length > 0 && (
            <div className="novel-genres">
              {novel.genres.map((g, i) => (
                <span key={i} className="genre-tag">{g}</span>
              ))}
            </div>
          )}
        </div>
      </div>

      <ContinueReading novelId={id} indexes={visible.map((v) => v.index)} />

      {/* 📚 Lista de capítulos */}
      <div className="novel-chapters">
        <h2>📖 Capítulos</h2>
        <ul>
          {visible.map(({ ch, index }) => (
            <li key={index}>
              <Link href={chapterHref(id, index)} prefetch={false} className="chapter-link">
                {chapterLabel(ch.title, index)}
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
