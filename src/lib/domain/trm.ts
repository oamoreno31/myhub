/**
 * TRM (tasa oficial del dólar) — lógica pura.
 * Fuente: datos abiertos de Colombia, conjunto 32sa-8pi3 (Superintendencia Financiera).
 * Cada valor rige de `desde` a `hasta`: el del viernes suele cubrir también el fin de semana.
 */
export type TRM = { desde: string; hasta: string; valor: number };

const FECHA = /^\d{4}-\d{2}-\d{2}/;

/** Lee la respuesta del servicio y descarta lo que no tenga la forma esperada. */
export function leerTRM(json: unknown): TRM[] {
  if (!Array.isArray(json)) return [];
  return json.flatMap((f: Record<string, unknown> | null) => {
    const desde = String(f?.vigenciadesde ?? "").match(FECHA)?.[0];
    const hasta = String(f?.vigenciahasta ?? "").match(FECHA)?.[0];
    const valor = Math.round(Number(f?.valor) * 100) / 100;
    return desde && hasta && hasta >= desde && Number.isFinite(valor) && valor > 0 ? [{ desde, hasta, valor }] : [];
  });
}

/** La que rige ese día o, si aún no se publica, la última anterior. */
export function trmParaFecha(lista: TRM[], fecha: string): TRM | null {
  return lista.reduce<TRM | null>((a, t) => (t.desde <= fecha && (!a || t.desde > a.desde) ? t : a), null);
}

/** ¿Rige exactamente ese día? (si no, es la última publicada antes). */
export const esDelDia = (t: TRM, fecha: string) => t.desde <= fecha && fecha <= t.hasta;
