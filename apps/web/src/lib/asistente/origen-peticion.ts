// Comprobacion de origen para peticiones que cambian estado: el host del Origin debe coincidir con
// el host publico (x-forwarded-host, primer valor, o Host). El esquema no cuenta.

interface PeticionConCabeceras {
  headers: { get(nombre: string): string | null };
}

export function origenPermitido(peticion: PeticionConCabeceras): boolean {
  const origen = peticion.headers.get("origin");
  if (origen === null || origen === "") {
    return false;
  }
  const reenviado = peticion.headers.get("x-forwarded-host")?.split(",")[0]?.trim() ?? "";
  const host = reenviado !== "" ? reenviado : (peticion.headers.get("host")?.trim() ?? "");
  if (host === "") {
    return false;
  }
  try {
    return new URL(origen).host.toLowerCase() === host.toLowerCase();
  } catch {
    return false;
  }
}
