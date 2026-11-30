import { connectToDB } from "@/lib/mongodb";
import { Novel } from "@/models/Novel";
import { NextResponse } from "next/server";
import { getNovelSummaries } from "@/lib/novelQueries";

export async function GET(req) {
  await connectToDB();

  // ?view=summary → listado ligero para la portada (sin texto de capítulos).
  // Sin parámetro se mantiene la respuesta completa que usa el administrador.
  if (req?.nextUrl?.searchParams.get("view") === "summary") {
    const { status, body } = await getNovelSummaries(Novel);
    return NextResponse.json(body, { status });
  }

  const novels = await Novel.find();
  return NextResponse.json(novels);
}

export async function POST(req) {
  try {
    await connectToDB();
    const body = await req.json();
    const nueva = await Novel.create(body);
    return NextResponse.json(nueva);
  } catch (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
