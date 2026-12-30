"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { rutaSegura } from "@/lib/auth/ruta-segura";
import { createClient } from "@/lib/supabase/server";
import { contrasenaNuevaSchema, erroresPorCampo } from "@/lib/validaciones";

export type EstadoLogin = {
  error?: string;
  mensaje?: string;
  email?: string;
};

const credencialesSchema = z.object({
  email: z.email("Escribe un correo válido").trim().toLowerCase(),
  password: z.string().min(1, "Escribe tu contraseña"),
  next: z.string().optional(),
});

const enlaceSchema = z.object({
  email: z.email("Escribe un correo válido").trim().toLowerCase(),
  next: z.string().optional(),
});

const ERROR_GENERICO = "Correo o contraseña incorrectos.";

export async function iniciarSesion(_prev: EstadoLogin, formData: FormData): Promise<EstadoLogin> {
  const parsed = credencialesSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message, email: String(formData.get("email") ?? "") };
  }
  const { email, password, next } = parsed.data;

  // Mismo mensaje si el correo no existe, la clave no es o la cuenta está bloqueada: no se revela
  // quién tiene acceso. El estado de la cuenta lo exige el proxy en cada petición.
  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) {
    return { error: ERROR_GENERICO, email };
  }

  redirect(rutaSegura(next));
}

export async function enviarEnlaceMagico(_prev: EstadoLogin, formData: FormData): Promise<EstadoLogin> {
  const parsed = enlaceSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message, email: String(formData.get("email") ?? "") };
  }
  const { email, next } = parsed.data;
  const mensaje = "Si el correo tiene acceso, te llegará un enlace para entrar.";

  const h = await headers();
  const origen = h.get("origin") ?? `${h.get("x-forwarded-proto") ?? "http"}://${h.get("host")}`;
  const destino = new URL("/auth/confirm", origen);
  destino.searchParams.set("next", rutaSegura(next));

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithOtp({
    email,
    options: { shouldCreateUser: false, emailRedirectTo: destino.toString() },
  });
  // Correo sin cuenta, bloqueado o repetido muy seguido (4xx): el mismo mensaje, para no revelarlo.
  if (error && !(error.status && error.status >= 400 && error.status < 500)) {
    return { error: "No se pudo enviar el enlace. Intenta de nuevo en un minuto.", email };
  }
  return { mensaje, email };
}

export type EstadoContrasena = {
  error?: string;
  errores?: Record<string, string>;
  /** El enlace (de un solo uso) ya se validó en un intento anterior: basta con la sesión que abrió. */
  verificado?: boolean;
};

/**
 * Crea o cambia la contraseña con el enlace que envía el superadmin.
 * El enlace se consume aquí, al enviar el formulario, y no al abrir la página: los filtros de correo
 * que visitan los enlaces por adelantado no lo gastan.
 */
export async function guardarContrasena(prev: EstadoContrasena, formData: FormData): Promise<EstadoContrasena> {
  const parsed = contrasenaNuevaSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { verificado: prev.verificado, errores: erroresPorCampo(parsed.error) };
  const { token_hash, password } = parsed.data;

  const supabase = await createClient();
  if (!prev.verificado) {
    const { error } = await supabase.auth.verifyOtp({ type: "recovery", token_hash });
    if (error) return { error: "El enlace expiró o ya se usó. Pide uno nuevo a quien administra Plata Clara." };
  }

  const { error } = await supabase.auth.updateUser({ password });
  if (error) {
    const mensaje =
      error.code === "same_password"
        ? "La contraseña nueva debe ser distinta de la anterior."
        : error.code === "weak_password"
          ? "Esa contraseña es muy fácil de adivinar. Prueba con otra."
          : "No se pudo guardar la contraseña. Intenta de nuevo.";
    return { verificado: true, error: mensaje };
  }
  // Quien tuviera una sesión abierta con la clave anterior queda por fuera.
  await supabase.auth.signOut({ scope: "others" });
  redirect("/");
}

/** `endpointPush`: dispositivo que se apaga al salir, para que no reciba avisos de esta cuenta. */
export async function cerrarSesion(endpointPush?: string | null) {
  const supabase = await createClient();
  if (endpointPush) await supabase.from("suscripciones_push").delete().eq("endpoint", String(endpointPush));
  await supabase.auth.signOut();
  redirect("/login");
}
