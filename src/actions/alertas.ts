"use server";

import { revalidatePath } from "next/cache";
import { type EstadoAccion, exito, falla } from "@/lib/acciones";
import { conOculta, esClaveAlerta, leerOcultas, sinOculta } from "@/lib/domain/alertas";
import { createClient } from "@/lib/supabase/server";

/** Oculta una alerta de Inicio o la vuelve a mostrar (se guarda por usuario). */
export async function cambiarAlerta(clave: string, ocultar: boolean): Promise<EstadoAccion> {
  if (!esClaveAlerta(clave)) return falla("Alerta inválida");
  const supabase = await createClient();
  const { data: sesion } = await supabase.auth.getClaims();
  const userId = sesion?.claims.sub;
  if (!userId) return falla("Sesión vencida");
  const { data, error } = await supabase.from("parametros").select("alertas_ocultas").eq("user_id", userId).single();
  if (error) return falla(error);
  const actuales = leerOcultas(data.alertas_ocultas);
  const { error: e2 } = await supabase
    .from("parametros")
    .update({ alertas_ocultas: ocultar ? conOculta(actuales, clave) : sinOculta(actuales, clave) })
    .eq("user_id", userId);
  if (e2) return falla(e2);
  revalidatePath("/");
  return exito(ocultar ? "Alerta oculta." : "Alerta visible de nuevo.");
}
