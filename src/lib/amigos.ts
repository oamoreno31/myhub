import "server-only";
import { cache } from "react";
import type { Amistad, DeudaCompartida } from "@/lib/domain/compartidas";
import { createClient } from "@/lib/supabase/server";

/** Amigos y solicitudes de la sesión. */
export const obtenerAmistades = cache(async () => {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("mis_amistades");
  if (error) throw new Error(error.message);
  return data as unknown as Amistad[];
});

/** Deudas con amigos, con sus pagos. La base solo devuelve las propias y sin datos privados del otro. */
export const obtenerDeudasCompartidas = cache(async () => {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("mis_deudas_compartidas");
  if (error) throw new Error(error.message);
  return data as unknown as DeudaCompartida[];
});
