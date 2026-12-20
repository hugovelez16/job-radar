import type { Metadata } from "next";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { ChatAsistente } from "../../components/chat-asistente";
import { asistenteActivo } from "../../lib/asistente/config";
import { NOMBRE_COOKIE, obtenerAcceso } from "../../lib/auth/acceso";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Asistente | job-radar",
};

export default async function AsistentePage() {
  const cookie = (await cookies()).get(NOMBRE_COOKIE)?.value;
  if (!obtenerAcceso().estaAutenticado(cookie)) {
    redirect("/login");
  }
  if (!asistenteActivo()) {
    notFound();
  }
  return <ChatAsistente />;
}
