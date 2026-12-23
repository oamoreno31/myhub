import "server-only";
import { notFound } from "next/navigation";
import { cache } from "react";
import { createClient } from "@/lib/supabase/server";

/** Perfil de la sesión (nombre, rol y estado). RLS solo deja ver el propio. */
export const obtenerPerfil = cache(async () => {
  const supabase = await createClient();
  const { data, error } = await supabase.from("perfiles").select("user_id, nombre, rol, estado").maybeSingle();
  if (error) throw new Error(error.message);
  return data;
});

/** Para páginas de administración: a quien no es superadmin le responde 404, como si no existieran. */
export async function exigirSuperadmin() {
  const perfil = await obtenerPerfil();
  if (perfil?.rol !== "superadmin" || perfil.estado !== "activo") notFound();
  return perfil;
}
