-- =====================================================================
-- F7.2 · Usuarios administrados por el superadmin (docs/07-multiusuario.md)
--  · No hay registro público: el superadmin crea cada cuenta desde /admin/usuarios.
--  · La bitácora admite "crear_usuario" y "recuperar_clave".
--  · El tope parametros_sistema.max_usuarios se exige en la base (altas y desbloqueos), venga de
--    donde venga el cambio: app, panel de Supabase o SQL.
--  · admin_completar_alta(): datos del perfil + bitácora en una sola transacción (solo servidor).
-- =====================================================================

alter table public.admin_bitacora drop constraint admin_bitacora_accion_check;
alter table public.admin_bitacora add constraint admin_bitacora_accion_check check (accion in (
  'aprobar', 'rechazar', 'bloquear', 'desbloquear', 'reenviar_invitacion', 'eliminar_solicitud',
  'crear_usuario', 'recuperar_clave'));

-- ---------------------------------------------------------------------
-- Tope de usuarios activos
-- ---------------------------------------------------------------------
create or replace function public.perfiles_tope_usuarios()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_max smallint;
begin
  -- El bloqueo de la fila pone en cola las altas simultáneas: dos no pueden ocupar el último cupo.
  select s.max_usuarios into v_max from public.parametros_sistema s for update;
  if (select count(*) from public.perfiles p where p.estado = 'activo' and p.user_id <> new.user_id) >= v_max then
    raise exception 'Llegaste al tope de % usuarios activos', v_max;
  end if;
  return new;
end;
$$;

revoke all on function public.perfiles_tope_usuarios() from public, anon, authenticated;

create trigger perfiles_tope_alta
  before insert on public.perfiles
  for each row when (new.estado = 'activo')
  execute function public.perfiles_tope_usuarios();
create trigger perfiles_tope_desbloqueo
  before update of estado on public.perfiles
  for each row when (new.estado = 'activo' and old.estado <> 'activo')
  execute function public.perfiles_tope_usuarios();

-- ---------------------------------------------------------------------
-- Alta hecha por el superadmin
-- ---------------------------------------------------------------------

/**
 * Completa el perfil de un usuario recién creado en Auth (el trigger al_crear_usuario ya creó la fila)
 * y lo deja en la bitácora. Solo la llama el servidor con la llave secreta.
 */
create or replace function public.admin_completar_alta(
  p_admin uuid, p_user uuid, p_nombre text, p_celular text default null, p_ciudad text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.perfiles
  set nombre = trim(p_nombre), celular = nullif(trim(p_celular), ''), ciudad = nullif(trim(p_ciudad), ''),
      aprobado_por = p_admin, aprobado_en = now()
  where user_id = p_user and rol = 'usuario' and aprobado_en is null;
  if not found then
    raise exception 'Usuario no encontrado' using errcode = 'P0002';
  end if;
  -- Valida que p_admin sea el superadmin activo; si no, se deshace todo.
  perform public.admin_registrar(p_admin, 'crear_usuario', p_user);
end;
$$;

revoke all on function public.admin_completar_alta(uuid, uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.admin_completar_alta(uuid, uuid, text, text, text) to service_role;
