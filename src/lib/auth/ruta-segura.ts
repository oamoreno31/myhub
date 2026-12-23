/** Solo permite redirecciones internas (evita open redirects tras el login). */
export function rutaSegura(destino: string | null | undefined, porDefecto = "/"): string {
  if (!destino) return porDefecto;
  if (!destino.startsWith("/") || destino.startsWith("//") || destino.startsWith("/\\")) return porDefecto;
  if (destino.startsWith("/login") || destino.startsWith("/auth")) return porDefecto;
  return destino;
}
