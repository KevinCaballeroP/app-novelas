import { NextResponse } from "next/server";
import { withAuth } from "@/lib/auth/guard";

export const runtime = "nodejs";

async function handlePost(req) {
  try {
    const { title, description, videoUrl } = await req.json();

    if (!videoUrl) {
      return NextResponse.json({ error: "Falta videoUrl" }, { status: 400 });
    }

    // Aquí luego conectarás OAuth + YouTube Data API videos.insert
    return NextResponse.json({
      ok: true,
      message: "Endpoint base de YouTube listo. Falta conectar OAuth y subida real.",
      title,
      description,
      videoUrl,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err.message || "Error publicando en YouTube" },
      { status: 500 }
    );
  }
}

// Solo usuarios con sesión: la lógica de la ruta no cambia.
export const POST = withAuth(handlePost);
