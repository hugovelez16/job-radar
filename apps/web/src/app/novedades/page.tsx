import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { Novedades } from "../../components/novedades";
import { NOMBRE_COOKIE, obtenerAcceso } from "../../lib/auth/acceso";
import { parsearChangelog } from "../../lib/novedades/changelog";
import { leerChangelog } from "../../lib/novedades/leer";
import { obtenerVersion } from "../../lib/novedades/version";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Novedades | job-radar",
};

export default async function NovedadesPage() {
  // Defensa en profundidad: el proxy ya filtra, pero la pagina comprueba la sesion antes de leer nada.
  const cookie = (await cookies()).get(NOMBRE_COOKIE)?.value;
  if (!obtenerAcceso().estaAutenticado(cookie)) {
    redirect("/login");
  }

  return (
    <Novedades
      secciones={parsearChangelog(leerChangelog())}
      version={obtenerVersion(process.env)}
    />
  );
}
