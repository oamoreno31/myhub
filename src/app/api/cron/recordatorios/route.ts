import { NextResponse } from "next/server";
import { enviarCorreo } from "@/lib/correo";
import { autorizarCron } from "@/lib/cron";
import { hoyISO } from "@/lib/domain/obligaciones";
import { armarCorreoRecordatorio, type ObligacionRecordatorio } from "@/lib/domain/recordatorios";
import { serverEnv } from "@/lib/env.server";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Todos los días a las 9 a. m. de Bogotá (Vercel Hobby lo lanza entre 9:00 y 9:59): un correo a cada
 * usuario que tenga alguna obligación sin pagar que venza HOY. Si no vence nada, no se envía nada.
 */
export async function GET(request: Request) {
  if (!autorizarCron(request)) {
    return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  }
  const env = serverEnv();
  const hoy = hoyISO(new Date(), env.APP_TIMEZONE);
  const { data, error } = await createAdminClient().rpc("recordatorios_hoy", { p_hoy: hoy });
  if (error) return NextResponse.json({ ok: false, hoy, error: error.message }, { status: 500 });

  const envios: { para: string; obligaciones: number; resultado: string }[] = [];
  let ok = true;
  for (const fila of data ?? []) {
    const obligaciones = (fila.obligaciones as ObligacionRecordatorio[]).map((o) => ({
      ...o,
      pendiente: Number(o.pendiente),
      esperado: Number(o.esperado),
    }));
    const correo = armarCorreoRecordatorio({ obligaciones, hoy, urlApp: env.APP_URL ?? null });
    if (!correo) continue;
    const r = await enviarCorreo({ para: fila.email, asunto: correo.asunto, html: correo.html, texto: correo.texto });
    ok &&= r.ok;
    envios.push({
      para: fila.email.replace(/^(.).*(@.*)$/, "$1…$2"),
      obligaciones: obligaciones.length,
      resultado: r.ok ? "enviado" : r.error,
    });
  }
  return NextResponse.json({ ok, hoy, envios }, { status: ok ? 200 : 500 });
}
