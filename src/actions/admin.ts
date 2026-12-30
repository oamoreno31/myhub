"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { type EstadoAccion, exito, falla } from "@/lib/acciones";
import { avisarDespues } from "@/lib/avisos";
import { enviarCorreo, type ResultadoCorreo } from "@/lib/correo";
import { armarCorreoContrasena, enlaceContrasena } from "@/lib/domain/correo-contrasena";
import { serverEnv } from "@/lib/env.server";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { bloqueoSchema, erroresPorCampo, usuarioNuevoSchema, uuid } from "@/lib/validaciones";

/*
 * Administración de cuentas (F7). Toda acción empieza por sesionSuperadmin(): el cliente con la
 * llave secreta salta RLS y solo se crea después de comprobar el rol con la sesión de quien llama.
 */

const SIN_PERMISO = "No tienes permiso para esta acción.";
/** Supabase Auth no tiene bloqueo indefinido: 100 años. */
const BLOQUEO_AUTH = "876000h";

async function sesionSuperadmin() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const adminId = data?.claims.sub;
  if (!adminId) return null;
  const { data: es, error } = await supabase.rpc("es_superadmin");
  if (error || es !== true) return null;
  return { supabase, adminId };
}

function revalidar() {
  revalidatePath("/admin/usuarios");
}

/** Genera un enlace de un solo uso y lo envía. Pedir otro invalida el anterior. */
async function enviarEnlaceContrasena(
  admin: ReturnType<typeof createAdminClient>,
  p: { email: string; nombre: string | null; nueva: boolean },
): Promise<ResultadoCorreo> {
  const origen = serverEnv().APP_URL ?? (await headers()).get("origin");
  if (!origen) return { ok: false, error: "falta APP_URL" };
  const { data, error } = await admin.auth.admin.generateLink({ type: "recovery", email: p.email });
  if (error) return { ok: false, error: error.message };
  const enlace = enlaceContrasena(origen, data.properties.hashed_token, p.nueva);
  const correo = armarCorreoContrasena({ nombre: p.nombre, enlace, nueva: p.nueva });
  return enviarCorreo({ para: p.email, ...correo });
}

/** Crea la cuenta y le envía el correo para que cree su contraseña (el superadmin nunca la conoce). */
export async function crearUsuario(_prev: EstadoAccion, formData: FormData): Promise<EstadoAccion> {
  const sesion = await sesionSuperadmin();
  if (!sesion) return falla(SIN_PERMISO);
  const parsed = usuarioNuevoSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { ok: false, error: "Revisa los campos.", errores: erroresPorCampo(parsed.error) };
  const { nombre, email, celular, ciudad } = parsed.data;

  // El tope lo exige la base; aquí se consulta para dar un mensaje claro antes de crear nada.
  const { data: resumen, error: errorResumen } = await sesion.supabase.rpc("admin_resumen");
  if (errorResumen) return falla(errorResumen);
  const { usuarios_activos, max_usuarios } = resumen as { usuarios_activos: number; max_usuarios: number };
  if (usuarios_activos >= max_usuarios) return falla(`Llegaste al tope de ${max_usuarios} usuarios activos.`);

  const admin = createAdminClient();
  const { data: creado, error } = await admin.auth.admin.createUser({
    email,
    email_confirm: true,
    user_metadata: { nombre },
  });
  if (error) {
    if (error.code === "email_exists") {
      return { ok: false, error: "Revisa los campos.", errores: { email: "Ya existe un usuario con este correo" } };
    }
    return falla("No se pudo crear el usuario. Intenta de nuevo.");
  }

  const { error: errorAlta } = await admin.rpc("admin_completar_alta", {
    p_admin: sesion.adminId,
    p_user: creado.user.id,
    p_nombre: nombre,
    p_celular: celular ?? undefined,
    p_ciudad: ciudad ?? undefined,
  });
  if (errorAlta) {
    // La cuenta se acaba de crear y está vacía: se retira para no dejarla a medias.
    const { error: errorRetiro } = await admin.auth.admin.deleteUser(creado.user.id);
    revalidar();
    return falla(
      errorRetiro
        ? "La cuenta quedó a medias: bórrala en Supabase (Authentication → Users) antes de reintentar."
        : "No se pudo crear el usuario. Intenta de nuevo.",
    );
  }

  const envio = await enviarEnlaceContrasena(admin, { email, nombre, nueva: true });
  // Si alguien la había invitado, ya tiene una solicitud de amistad esperándola.
  avisarDespues();
  revalidar();
  if (!envio.ok) {
    return exito(
      `${nombre} quedó en la lista, pero el correo no salió (${envio.error}). Reenvíalo con «Correo de recuperación».`,
      { aviso: true },
    );
  }
  return exito(`Usuario creado. Le enviamos a ${email} el enlace para crear su contraseña.`);
}

/** Descarta la invitación que un usuario hizo a alguien sin cuenta. */
export async function descartarInvitacion(id: string): Promise<EstadoAccion> {
  const sesion = await sesionSuperadmin();
  if (!sesion) return falla(SIN_PERMISO);
  if (!uuid.safeParse(id).success) return falla("Invitación inválida");
  const { error } = await sesion.supabase.rpc("admin_descartar_invitacion", { p_id: id });
  if (error) return falla(error);
  revalidar();
  return exito("Invitación descartada.");
}

export async function enviarRecuperacion(userId: string): Promise<EstadoAccion> {
  const sesion = await sesionSuperadmin();
  if (!sesion) return falla(SIN_PERMISO);
  if (!uuid.safeParse(userId).success) return falla("Usuario inválido");
  const { data: usuarios, error } = await sesion.supabase.rpc("admin_listar_usuarios");
  if (error) return falla(error);
  const usuario = usuarios.find((u) => u.user_id === userId);
  if (!usuario) return falla("No se encontró el usuario.");
  if (usuario.estado !== "activo") return falla("La cuenta está bloqueada. Desbloquéala primero.");

  const admin = createAdminClient();
  // Quien nunca ha entrado recibe el texto de bienvenida: todavía no tiene contraseña que recuperar.
  const nueva = !usuario.ultimo_ingreso;
  const envio = await enviarEnlaceContrasena(admin, { email: usuario.email, nombre: usuario.nombre, nueva });
  if (!envio.ok) return falla(`No se pudo enviar el correo: ${envio.error}`);

  const { error: errorBitacora } = await admin.rpc("admin_registrar", {
    p_admin: sesion.adminId,
    p_accion: "recuperar_clave",
    p_user: userId,
  });
  if (errorBitacora) return exito("Correo enviado, pero no quedó en la bitácora.", { aviso: true });
  return exito(`Correo enviado a ${usuario.email}. El enlace vence en 1 hora.`);
}

/** Primero la base (corta el acceso a los datos al instante) y luego Auth (impide volver a entrar). */
export async function bloquearUsuario(_prev: EstadoAccion, formData: FormData): Promise<EstadoAccion> {
  const sesion = await sesionSuperadmin();
  if (!sesion) return falla(SIN_PERMISO);
  const parsed = bloqueoSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { ok: false, error: "Revisa los campos.", errores: erroresPorCampo(parsed.error) };
  const { user_id, motivo } = parsed.data;

  const { error } = await sesion.supabase.rpc("admin_cambiar_estado", {
    p_user: user_id,
    p_estado: "bloqueado",
    p_motivo: motivo,
  });
  if (error) return falla(error);
  // Si Auth falla la cuenta igual queda sin acceso: la base y el proxy miran el perfil.
  await createAdminClient().auth.admin.updateUserById(user_id, { ban_duration: BLOQUEO_AUTH });
  revalidar();
  return exito("Usuario bloqueado. Sus datos se conservan.");
}

/** Al revés que al bloquear: si algo falla a mitad, la cuenta sigue bloqueada y se puede reintentar. */
export async function desbloquearUsuario(userId: string): Promise<EstadoAccion> {
  const sesion = await sesionSuperadmin();
  if (!sesion) return falla(SIN_PERMISO);
  if (!uuid.safeParse(userId).success) return falla("Usuario inválido");
  const { error: errorAuth } = await createAdminClient().auth.admin.updateUserById(userId, { ban_duration: "none" });
  if (errorAuth) return falla("No se pudo desbloquear. Intenta de nuevo.");
  const { error } = await sesion.supabase.rpc("admin_cambiar_estado", { p_user: userId, p_estado: "activo" });
  if (error) return falla(error);
  revalidar();
  return exito("Usuario desbloqueado. Ya puede entrar.");
}
