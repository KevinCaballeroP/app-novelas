// Protección del panel en el servidor: sin sesión válida se redirige a
// /login antes de enviar nada del panel al navegador.
import { redirect } from "next/navigation";
import { getServerSession } from "@/lib/auth/guard";

export const dynamic = "force-dynamic";
export const metadata = { robots: { index: false, follow: false } };

export default async function AdminLayout({ children }) {
  const session = await getServerSession();
  if (!session) redirect("/login");
  return children;
}
