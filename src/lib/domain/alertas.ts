/**
 * Alertas de Inicio que el usuario oculta. Cada alerta tiene una clave que incluye su
 * situación (mes, corte, vencimiento…): si aparece una situación nueva, se vuelve a mostrar.
 */
export type TonoAlerta = "grave" | "atencion";
export type IconoAlerta = "revisar" | "vencida" | "tarjeta" | "presupuesto" | "deuda" | "cierre";

export type AlertaInicio = {
  clave: string;
  texto: string;
  href: string;
  tono: TonoAlerta;
  icono: IconoAlerta;
  accion: string;
};

/** Se guardan solo las más recientes: las viejas ya no corresponden a nada. */
export const MAX_OCULTAS = 200;
const CLAVE_RE = /^[A-Za-z0-9:_-]{1,120}$/;

export function esClaveAlerta(valor: unknown): valor is string {
  return typeof valor === "string" && CLAVE_RE.test(valor);
}

/** Lee el JSON guardado sin confiar en su forma. */
export function leerOcultas(valor: unknown): string[] {
  return Array.isArray(valor) ? [...new Set(valor.filter(esClaveAlerta))].slice(-MAX_OCULTAS) : [];
}

export function conOculta(ocultas: string[], clave: string): string[] {
  return [...ocultas.filter((c) => c !== clave), clave].slice(-MAX_OCULTAS);
}

export function sinOculta(ocultas: string[], clave: string): string[] {
  return ocultas.filter((c) => c !== clave);
}

export function repartirAlertas<T extends { clave: string }>(alertas: T[], ocultas: string[]) {
  const set = new Set(ocultas);
  return {
    visibles: alertas.filter((a) => !set.has(a.clave)),
    ocultas: alertas.filter((a) => set.has(a.clave)),
  };
}
