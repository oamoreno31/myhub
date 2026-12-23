/**
 * Correo con el enlace para crear (cuenta nueva) o cambiar (recuperación) la contraseña.
 * Solo arma asunto y cuerpo; el envío vive en lib/correo.ts.
 */
import { type Correo, escapar } from "./recordatorios";

/** Página donde se escribe la contraseña. El token solo se consume al enviar el formulario. */
export function enlaceContrasena(origen: string, tokenHash: string, nueva: boolean): string {
  const url = new URL("/cuenta/contrasena", origen);
  url.searchParams.set("token_hash", tokenHash);
  if (nueva) url.searchParams.set("nueva", "1");
  return url.toString();
}

export function armarCorreoContrasena(p: { nombre: string | null; enlace: string; nueva: boolean }): Correo {
  const saludo = p.nombre ? `Hola, ${p.nombre}` : "Hola";
  const asunto = p.nueva ? "Tu cuenta de Plata Clara está lista" : "Cambia tu contraseña de Plata Clara";
  const intro = p.nueva
    ? "Ya tienes una cuenta en Plata Clara para llevar tus ingresos, gastos, tarjetas y deudas. Crea tu contraseña para entrar."
    : "Usa este enlace para elegir una contraseña nueva. La anterior sigue funcionando hasta que la cambies.";
  const boton = p.nueva ? "Crear mi contraseña" : "Cambiar mi contraseña";
  const vence =
    "El enlace sirve una sola vez y vence en 1 hora. Si se vence, pide otro a quien administra Plata Clara.";
  const ignorar = p.nueva
    ? "Si no esperabas este correo, puedes ignorarlo."
    : "Si no pediste cambiarla, ignora este correo: tu contraseña no cambia.";

  const html = `<!doctype html>
<html lang="es"><body style="margin:0;background:#f4f1ea;font-family:Arial,Helvetica,sans-serif;color:#1c1b19">
<div style="max-width:560px;margin:0 auto;padding:24px 16px">
<div style="background:#ffffff;border-radius:16px;padding:24px">
<p style="margin:0;font-size:13px;color:#6f6c66">Plata Clara</p>
<h1 style="font-size:22px;margin:6px 0 12px">${escapar(saludo)}</h1>
<p style="font-size:15px;line-height:1.5;margin:0">${intro}</p>
<p style="margin:24px 0"><a href="${escapar(p.enlace)}" style="background:#1f5a45;color:#fff;text-decoration:none;padding:12px 20px;border-radius:10px;font-weight:700;display:inline-block">${boton}</a></p>
<p style="font-size:13px;line-height:1.5;color:#6f6c66;margin:0">${vence}</p>
<p style="font-size:13px;line-height:1.5;color:#6f6c66;margin:8px 0 0">${ignorar}</p>
</div></div></body></html>`;

  const texto = [`${saludo}:`, intro, `${boton}: ${p.enlace}`, vence, ignorar].join("\n\n");
  return { asunto, html, texto };
}
