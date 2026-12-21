import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { Novedades } from "../../components/novedades";
import { NOMBRE_COOKIE, obtenerAcceso } from "../../lib/auth/acceso";
import { parsearChangelog } from "../../lib/novedades/changelog";
import { leerChangelog, leerNovedadesJson } from "../../lib/novedades/leer";
import { obtenerVersion } from "../../lib/novedades/version";
import { ordenarVersiones, parsearNovedadesJson } from "../../lib/novedades/versiones";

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

  const version = obtenerVersion(process.env);
  const versiones = parsearNovedadesJson(leerNovedadesJson());

  if (versiones !== null && versiones.length > 0) {
    return (
      <Novedades
        secciones={[]}
        versiones={ordenarVersiones(versiones, version.sha)}
        version={version}
      />
    );
  }

  return <Novedades secciones={parsearChangelog(leerChangelog())} version={version} />;
}
