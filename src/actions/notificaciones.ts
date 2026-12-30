"use server";

import { revalidatePath } from "next/cache";
import { type EstadoAccion, exito, falla } from "@/lib/acciones";
import { AVISO_PRUEBA } from "@/lib/domain/push";
import { enviarPush } from "@/lib/push";
import { createClient } from "@/lib/supabase/server";
import { avisosSchema, dispositivoPushSchema, erroresPorCampo } from "@/lib/validaciones";

const revalidar = () => revalidatePath("/configuracion");

export async function registrarDispositivo(datos: unknown): Promise<EstadoAccion> {
  const parsed = dispositivoPushSchema.safeParse(datos);
  if (!parsed.success) return falla("Este navegador usa un servicio de avisos que no conocemos.");
  const { endpoint, p256dh, auth, nombre } = parsed.data;
  const supabase = await createClient();
  const { error } = await supabase.rpc("registrar_dispositivo_push", {
    p_endpoint: endpoint,
    p_p256dh: p256dh,
    p_auth: auth,
    p_nombre: nombre,
  });
  if (error) return falla(error);
  revalidar();
  return exito("Notificaciones activadas en este dispositivo.");
}

/** RLS limita el borrado a los dispositivos de quien tiene la sesión. */
export async function quitarDispositivo(endpoint: string): Promise<EstadoAccion> {
  const supabase = await createClient();
  const { error } = await supabase.from("suscripciones_push").delete().eq("endpoint", String(endpoint));
  if (error) return falla(error);
  revalidar();
  return exito("Ese dispositivo ya no recibirá notificaciones.");
}

export async function probarDispositivo(endpoint: string): Promise<EstadoAccion> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("suscripciones_push")
    .select("id, endpoint, p256dh, auth")
    .eq("endpoint", String(endpoint))
    .maybeSingle();
  if (error) return falla(error);
  if (!data) return falla("Este dispositivo no está activado.");
  const r = await enviarPush(data, AVISO_PRUEBA);
  if (r.ok) return exito("Enviada. Debe llegar en unos segundos.");
  if (r.vencido) {
    await supabase.from("suscripciones_push").delete().eq("id", data.id);
    revalidar();
    return falla("Este dispositivo dejó de recibir avisos. Actívalo de nuevo.");
  }
  return falla(`No se pudo enviar: ${r.error}.`);
}

export async function guardarAvisos(_prev: EstadoAccion, formData: FormData): Promise<EstadoAccion> {
  const parsed = avisosSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { ok: false, error: "Revisa los campos.", errores: erroresPorCampo(parsed.error) };
  const supabase = await createClient();
  const { data: sesion } = await supabase.auth.getClaims();
  const userId = sesion?.claims.sub;
  if (!userId) return falla("Sesión requerida");
  const { error } = await supabase.from("parametros").update(parsed.data).eq("user_id", userId);
  if (error) return falla(error);
  revalidar();
  return exito("Avisos guardados.");
}
