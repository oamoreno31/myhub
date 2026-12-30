import "server-only";
import { createClient } from "@supabase/supabase-js";
import { publicEnv } from "@/lib/env";
import { serverEnv } from "@/lib/env.server";
import type { Database } from "@/types/database";

/**
 * Cliente con la llave secreta: SALTA RLS.
 * Uso exclusivo en rutas /api/cron/* protegidas con CRON_SECRET, en src/actions/admin.ts, que
 * comprueba antes el rol de superadmin con la sesión y solo toca cuentas de Auth y perfiles, y en
 * src/lib/avisos.ts, que entrega los avisos que ya dejó la base sin recibir ningún dato del usuario.
 * Nunca importarlo desde páginas, componentes ni server actions de usuario.
 */
export function createAdminClient() {
  const { SUPABASE_SECRET_KEY } = serverEnv();
  if (!SUPABASE_SECRET_KEY) {
    throw new Error("Falta SUPABASE_SECRET_KEY para el cliente administrativo");
  }
  return createClient<Database>(publicEnv.NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SECRET_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
