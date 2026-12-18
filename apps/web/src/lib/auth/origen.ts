// Origen: ultima entrada de x-forwarded-for, la que anade el reverse proxy de confianza.
// Las anteriores las controla el cliente y no se usan.
export function origenDe(request: { headers: { get(nombre: string): string | null } }): string {
  const entradas = request.headers.get("x-forwarded-for")?.split(",") ?? [];
  const ultima = entradas[entradas.length - 1]?.trim();
  return ultima ? ultima : "desconocido";
}
