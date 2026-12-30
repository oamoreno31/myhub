import "server-only";
import { after } from "next/server";
import { enviarCorreo } from "@/lib/correo";
import { armarCorreoAviso, avisoCompartido } from "@/lib/domain/compartidas";
import type { DispositivoPush } from "@/lib/domain/push";
import { serverEnv } from "@/lib/env.server";
import { enviarPush } from "@/lib/push";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Entrega los avisos que dejó la base (tabla compartido.avisos). Los escribe cada función SQL después de
 * comprobar a las dos partes; aquí no entra ningún dato de quien llama, así que no puede elegir a quién ni qué
 * se envía. `tomar_avisos` los marca al leerlos: cada uno sale una sola vez.
 */
export async function entregarAvisos() {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("tomar_avisos");
  if (error) throw new Error(error.message);
  const urlApp = serverEnv().APP_URL ?? "https://plataclara.devtopiaws.com";
  const vencidos: string[] = [];
  await Promise.all(
    (data ?? []).flatMap((fila): Promise<unknown>[] => {
      const aviso = avisoCompartido(fila.tipo);
      if (!aviso) return [];
      if (fila.email) return [enviarCorreo({ para: fila.email, ...armarCorreoAviso(aviso, urlApp) })];
      return (fila.dispositivos as DispositivoPush[]).map(async (d) => {
        const r = await enviarPush(d, aviso);
        if (!r.ok && r.vencido) vencidos.push(d.id);
      });
    }),
  );
  if (vencidos.length > 0) await admin.from("suscripciones_push").delete().in("id", vencidos);
}

/** Después de responder: un aviso que falle nunca daña la acción que lo originó. */
export function avisarDespues() {
  after(() => entregarAvisos().catch((e: Error) => console.error("No se entregaron los avisos:", e.message)));
}
