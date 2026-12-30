import type { Metadata } from "next";
import { ListaUsuarios, type UsuarioFila } from "@/components/admin/lista-usuarios";
import { exigirSuperadmin } from "@/lib/perfil";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Usuarios" };

export default async function UsuariosPage() {
  await exigirSuperadmin();
  const supabase = await createClient();
  const [usuarios, resumen, invitaciones] = await Promise.all([
    supabase.rpc("admin_listar_usuarios"),
    supabase.rpc("admin_resumen"),
    supabase.rpc("admin_listar_invitaciones"),
  ]);
  if (usuarios.error) throw new Error(usuarios.error.message);
  if (resumen.error) throw new Error(resumen.error.message);
  if (invitaciones.error) throw new Error(invitaciones.error.message);
  const { usuarios_activos, max_usuarios } = resumen.data as { usuarios_activos: number; max_usuarios: number };

  const filas: UsuarioFila[] = usuarios.data.map((u) => ({
    id: u.user_id,
    nombre: u.nombre,
    email: u.email,
    esSuperadmin: u.rol === "superadmin",
    bloqueado: u.estado === "bloqueado",
    motivoBloqueo: u.motivo_bloqueo,
    bloqueadoEn: u.bloqueado_en,
    ultimoIngreso: u.ultimo_ingreso,
  }));

  return (
    <ListaUsuarios usuarios={filas} invitaciones={invitaciones.data} activos={usuarios_activos} tope={max_usuarios} />
  );
}
