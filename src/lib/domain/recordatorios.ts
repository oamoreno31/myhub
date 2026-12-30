/**
 * Correo de recordatorios (HU-24): solo lo que vence hoy y sigue pendiente.
 * Solo arma asunto y cuerpo (HTML + texto); el envío vive en lib/correo.ts.
 */
import { aCentavos, aPesos, formatearCOP, sumar } from "./dinero";
import { diasHasta } from "./obligaciones";

export type ObligacionRecordatorio = {
  nombre: string;
  /** "YYYY-MM-DD" */
  vence: string;
  pendiente: number;
  esperado: number;
  tarjeta: boolean;
};

export type Correo = { asunto: string; html: string; texto: string };

export const escapar = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Monto a mostrar: lo pendiente; si la obligación es variable sin monto, "por definir". */
const monto = (o: ObligacionRecordatorio) =>
  o.pendiente > 0 ? formatearCOP(o.pendiente) : o.esperado > 0 ? formatearCOP(o.esperado) : "monto por definir";

export function armarCorreoRecordatorio(p: {
  obligaciones: ObligacionRecordatorio[];
  hoy: string;
  urlApp: string | null;
}): Correo | null {
  const lista = p.obligaciones.filter((o) => o.vence === p.hoy);
  if (lista.length === 0) return null;
  const total = aPesos(sumar(...lista.map((o) => aCentavos(Math.max(o.pendiente, 0)))));
  const que = lista.length === 1 ? `hoy vence ${lista[0].nombre}` : `hoy vencen ${lista.length} pagos`;
  const cuanto = total > 0 ? formatearCOP(total) : "monto por definir";
  const asunto = `Plata Clara: ${que} · ${cuanto}`;
  const titulo = total > 0 ? `Hoy vence ${cuanto}` : "Hoy tienes un pago por hacer";

  const filas = lista
    .map(
      (o) => `<tr>
  <td style="padding:8px 0;border-top:1px solid #e6e3db">${escapar(o.nombre)}${o.tarjeta ? ' <span style="color:#6f6c66">(pago mínimo)</span>' : ""}</td>
  <td style="padding:8px 0;border-top:1px solid #e6e3db;text-align:right;font-weight:700;white-space:nowrap">${escapar(monto(o))}</td>
</tr>`,
    )
    .join("");

  const boton = p.urlApp
    ? `<p style="margin:24px 0"><a href="${escapar(p.urlApp)}/mes" style="background:#1f5a45;color:#fff;text-decoration:none;padding:12px 20px;border-radius:10px;font-weight:700;display:inline-block">Ver el mes y pagar</a></p>`
    : "";

  const html = `<!doctype html>
<html lang="es"><body style="margin:0;background:#f4f1ea;font-family:Arial,Helvetica,sans-serif;color:#1c1b19">
<div style="max-width:560px;margin:0 auto;padding:24px 16px">
<div style="background:#ffffff;border-radius:16px;padding:24px">
<p style="margin:0;font-size:13px;color:#6f6c66">Plata Clara · vence hoy, ${p.hoy.slice(8)}/${p.hoy.slice(5, 7)}</p>
<h1 style="font-size:22px;margin:6px 0 16px">${titulo}</h1>
<table role="presentation" style="width:100%;border-collapse:collapse;font-size:15px">${filas}</table>
${boton}
<p style="font-size:12px;color:#6f6c66;margin:16px 0 0">Te escribimos solo los días en que vence algo que no has pagado. Puedes desactivarlo en Configuración → Notificaciones.</p>
</div></div></body></html>`;

  const texto = [
    `${titulo}.\n`,
    ...lista.map((o) => `- ${o.nombre}${o.tarjeta ? " (pago mínimo)" : ""}: ${monto(o)}`),
    p.urlApp ? `\nVer el mes: ${p.urlApp}/mes` : "",
    "\nDesactiva estos correos en Configuración → Notificaciones.",
  ]
    .filter(Boolean)
    .join("\n");

  return { asunto, html, texto };
}

/** Nombre del archivo de respaldo semanal y cuáles borrar (retención en días). */
export function respaldosParaBorrar(nombres: string[], hoy: string, diasRetencion = 56): string[] {
  return nombres.filter((n) => {
    const m = /^(\d{4}-\d{2}-\d{2})\.json$/.exec(n);
    return m !== null && diasHasta(m[1], hoy) < -diasRetencion;
  });
}

/** Domingo en la fecha "YYYY-MM-DD" (ya en la zona del usuario). */
export function esDomingo(fechaISO: string): boolean {
  return new Date(`${fechaISO}T12:00:00Z`).getUTCDay() === 0;
}
