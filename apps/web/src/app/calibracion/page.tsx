import { listarOfertasCalibracion } from "@job-radar/db";
import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { InformeCalibracion } from "../../components/informe-calibracion";
import { NOMBRE_COOKIE, obtenerAcceso } from "../../lib/auth/acceso";
import { calcularCalibracion } from "../../lib/calibracion/calcular";
import { obtenerDb } from "../../lib/db";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Calibracion | job-radar",
};

export default async function CalibracionPage() {
  // Defensa en profundidad: el proxy ya filtra, pero la pagina comprueba la sesion antes de la BD.
  const cookie = (await cookies()).get(NOMBRE_COOKIE)?.value;
  if (!obtenerAcceso().estaAutenticado(cookie)) {
    redirect("/login");
  }

  const db = obtenerDb();
  const ofertas = await listarOfertasCalibracion(db);

  return <InformeCalibracion calibracion={calcularCalibracion(ofertas)} />;
}
