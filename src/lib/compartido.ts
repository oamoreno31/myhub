import "server-only";
import { revalidatePath } from "next/cache";
import { type EstadoAccion, exito, falla } from "@/lib/acciones";
import { avisarDespues } from "@/lib/avisos";
import { createClient } from "@/lib/supabase/server";
import { erroresPorCampo, uuid } from "@/lib/validaciones";

/** Piezas de las acciones de Amigos y El parche: llamar la función de la base, avisar y refrescar. */

type Rpc = (supabase: Awaited<ReturnType<typeof createClient>>) => PromiseLike<{
  data: unknown;
  error: { code: string; message: string } | null;
}>;

export async function ejecutar(rpc: Rpc, mensaje: string | ((data: unknown) => string)): Promise<EstadoAccion> {
  const { data, error } = await rpc(await createClient());
  if (error) return falla(error);
  avisarDespues();
  revalidatePath("/", "layout");
  return exito(
    typeof mensaje === "string" ? mensaje : mensaje(data),
    typeof data === "string" ? { id: data } : undefined,
  );
}

export const invalido = (error: Parameters<typeof erroresPorCampo>[0]): EstadoAccion => ({
  ok: false,
  error: "Revisa los campos marcados.",
  errores: erroresPorCampo(error),
});

export const esId = (id: unknown): id is string => uuid.safeParse(id).success;
export const DESCONOCIDO = "No se encontró el registro.";
