import { NextResponse } from "next/server";
import { withAuth } from "@/lib/auth/guard";
import { connectToDB as connectDB } from "@/lib/mongodb";
import AuthorStyle from "@/models/AuthorStyle";
export const runtime = "nodejs";

async function handlePost(req) {
    try{
        await connectDB();
        const { novelId } = await req.json();
        if(!novelId) 
            return NextResponse.json({ error: "novelId is required" }, { status: 400 });
        const doc = await AuthorStyle.findOne({ novelId });
        if(!doc)
            return NextResponse.json({ error: "No style found for this novelId" }, { status: 404 });
        return NextResponse.json({ style: doc.style });
    } catch (err) {
        console.error("STYLE ERROR:", err);
        return NextResponse.json({ error: err.message }, { status: 500 });
    }
}

// Solo usuarios con sesión: la lógica de la ruta no cambia.
export const POST = withAuth(handlePost);
