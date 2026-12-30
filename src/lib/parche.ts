import "server-only";
import { cache } from "react";
import type { Parche, ParcheResumen } from "@/lib/domain/parche";
import { createClient } from "@/lib/supabase/server";

/** Parches de la sesión, los abiertos primero. */
export const obtenerParches = cache(async () => {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("mis_parches");
  if (error) throw new Error(error.message);
  return data as unknown as ParcheResumen[];
});

/** Un parche completo, o null si no existe o la sesión no es integrante. */
export const obtenerParche = cache(async (id: string) => {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("detalle_parche", { p_id: id });
  if (error) throw new Error(error.message);
  return data as unknown as Parche | null;
});
