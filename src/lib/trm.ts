import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { esDelDia, leerTRM, type TRM, trmParaFecha } from "@/lib/domain/trm";
import { serverEnv } from "@/lib/env.server";
import { createClient } from "@/lib/supabase/server";
import type { Database } from "@/types/database";

/** Consulta el servicio oficial. Solo viaja una fecha: nada de la persona ni de sus tarjetas. */
async function consultarFuente(hasta: string, limite: number): Promise<TRM[]> {
  const url = new URL(serverEnv().TRM_API_URL);
  url.searchParams.set("$where", `vigenciadesde <= '${hasta}T00:00:00.000'`);
  url.searchParams.set("$order", "vigenciadesde DESC");
  url.searchParams.set("$limit", String(limite));
  const res = await fetch(url, { signal: AbortSignal.timeout(6000), next: { revalidate: 3600 } });
  if (!res.ok) throw new Error(`El servicio de la TRM respondió ${res.status}`);
  return leerTRM(await res.json());
}

/** TRM de un día: la guardada o, si falta, la del servicio oficial. null si ninguna responde. */
export async function trmDelDia(fecha: string): Promise<TRM | null> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("trm")
    .select("vigente_desde, vigente_hasta, valor")
    .lte("vigente_desde", fecha)
    .order("vigente_desde", { ascending: false })
    .limit(1);
  const guardada = data?.[0]
    ? { desde: data[0].vigente_desde, hasta: data[0].vigente_hasta, valor: Number(data[0].valor) }
    : null;
  if (guardada && esDelDia(guardada, fecha)) return guardada;
  try {
    const oficial = trmParaFecha(await consultarFuente(fecha, 1), fecha);
    return oficial && (!guardada || oficial.desde > guardada.desde) ? oficial : guardada;
  } catch {
    return guardada; // sin servicio, la persona escribe la TRM a mano
  }
}

/** Guarda las últimas TRM (tarea diaria). Incluye la de mañana si ya se publicó. */
export async function actualizarTRM(admin: SupabaseClient<Database>, hoy: string) {
  const manana = new Date(Date.parse(`${hoy}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  const lista = await consultarFuente(manana, 10);
  if (lista.length === 0) throw new Error("El servicio de la TRM no devolvió datos");
  const { error } = await admin.from("trm").upsert(
    lista.map((t) => ({ vigente_desde: t.desde, vigente_hasta: t.hasta, valor: t.valor })),
    { onConflict: "vigente_desde" },
  );
  if (error) throw new Error(error.message);
  return { guardadas: lista.length, ultima: lista[0].desde };
}
