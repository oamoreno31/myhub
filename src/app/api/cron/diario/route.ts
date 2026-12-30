import { NextResponse } from "next/server";
import { autorizarCron } from "@/lib/cron";
import { hoyISO } from "@/lib/domain/obligaciones";
import { periodoActual, primerDiaDelPeriodo } from "@/lib/domain/periodos";
import { esDomingo } from "@/lib/domain/recordatorios";
import { serverEnv } from "@/lib/env.server";
import { respaldarUsuario } from "@/lib/respaldos";
import { createAdminClient } from "@/lib/supabase/admin";
import { actualizarTRM } from "@/lib/trm";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

type Paso = { ok: boolean; [k: string]: unknown };

/**
 * Tarea diaria (Vercel Cron, 07:00 Bogotá). Cada paso es independiente: si uno falla, los
 * demás siguen y el resultado lo reporta.
 * 1. Mantiene activo el proyecto gratuito de Supabase y asegura el mes en curso (idempotente).
 * 2. Domingos: respaldo JSON de cada usuario activo en Storage (retención 8 semanas).
 *    `?respaldo=1` lo fuerza cualquier día (para probar).
 * 3. Purga la bitácora técnica de los Atajos de iPhone (> 30 días).
 * 4. Guarda la TRM oficial (para sumar en pesos las deudas en dólares). Si el servicio falla, se sigue
 *    usando la última conocida, con su fecha a la vista.
 * El correo de lo que vence hoy sale aparte, a las 9 a. m. (`/api/cron/recordatorios`).
 */
export async function GET(request: Request) {
  if (!autorizarCron(request)) {
    return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  }
  const env = serverEnv();
  const admin = createAdminClient();
  const hoy = hoyISO(new Date(), env.APP_TIMEZONE);
  const url = new URL(request.url);
  const resultado: Record<string, Paso> = {};

  // 1. Mes en curso
  const mes = primerDiaDelPeriodo(periodoActual(new Date(), env.APP_TIMEZONE));
  {
    const { data, error } = await admin.rpc("generar_periodo_todos", { p_mes: mes });
    resultado.mes = error ? { ok: false, error: error.message } : { ok: true, mes, usuarios: data };
  }

  // 2. Respaldo dominical
  if (esDomingo(hoy) || url.searchParams.get("respaldo") === "1") {
    try {
      const { data: usuarios, error } = await admin.rpc("usuarios_activos");
      if (error) throw new Error(error.message);
      const hechos = [];
      for (const u of usuarios ?? []) hechos.push(await respaldarUsuario(admin, u.user_id, hoy));
      resultado.respaldo = { ok: true, archivos: hechos.length, bytes: hechos.reduce((a, h) => a + h.bytes, 0) };
    } catch (e) {
      resultado.respaldo = { ok: false, error: (e as Error).message };
    }
  }

  // 3. Bitácora técnica de los Atajos de iPhone: se guarda 30 días.
  {
    const { data, error } = await admin.rpc("purgar_capturas_atajo");
    resultado.atajos = error ? { ok: false, error: error.message } : { ok: true, purgadas: data };
  }

  // 4. TRM oficial
  try {
    resultado.trm = { ok: true, ...(await actualizarTRM(admin, hoy)) };
  } catch (e) {
    resultado.trm = { ok: false, error: (e as Error).message };
  }

  const ok = Object.values(resultado).every((p) => p.ok);
  return NextResponse.json({ ok, hoy, ...resultado, ejecutado: new Date().toISOString() }, { status: ok ? 200 : 500 });
}
