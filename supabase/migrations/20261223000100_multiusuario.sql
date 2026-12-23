-- =====================================================================
-- F7.1 · Multiusuario: base de datos (docs/07-multiusuario.md)
--  · perfiles (rol y estado de cada cuenta), solicitudes_registro, admin_bitacora (solo inserción)
--    y parametros_sistema (tope de usuarios activos).
--  · Backfill: un perfil por usuario existente; el más antiguo queda como superadmin.
--  · Política restrictiva "cuenta_activa" en todas las tablas financieras: un bloqueado deja de leer
--    y escribir al instante, aunque su sesión siga vigente.
--  · Las funciones security definer no pasan por RLS: se les agrega la misma exigencia
--    (respaldo, periodo, tokens y Atajos de iPhone).
--  · Cron: mes, recordatorios y respaldos solo para cuentas activas.
--  · Funciones admin_*: solo datos de registro y estado, nunca cifras. El superadmin NO tiene
--    ninguna excepción de RLS sobre las tablas financieras.
-- Supabase concede privilegios por defecto a anon/authenticated sobre lo nuevo de public:
-- por eso cada tabla y función revoca de forma explícita.
-- =====================================================================

create type public.rol_usuario as enum ('superadmin', 'usuario');
create type public.estado_cuenta as enum ('activo', 'bloqueado');
create type public.estado_solicitud as enum ('sin_verificar', 'pendiente', 'aprobada', 'rechazada', 'expirada');

-- ---------------------------------------------------------------------
-- parametros_sistema (una sola fila)
-- ---------------------------------------------------------------------
create table public.parametros_sistema (
  id            boolean primary key default true check (id),
  max_usuarios  smallint not null default 10 check (max_usuarios between 1 and 1000),
  updated_at    timestamptz not null default now()
);
insert into public.parametros_sistema default values;

create trigger parametros_sistema_updated_at
  before update on public.parametros_sistema
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------
-- solicitudes_registro
-- ---------------------------------------------------------------------
create table public.solicitudes_registro (
  id                        uuid primary key default gen_random_uuid(),
  nombre                    text not null check (length(trim(nombre)) between 1 and 80),
  email                     text not null check (email = lower(trim(email)) and length(email) between 3 and 254),
  celular                   text check (length(celular) <= 20),
  ciudad                    text check (length(ciudad) <= 60),
  motivo                    text check (length(motivo) <= 280),
  acepto_politica_version   text not null,
  acepto_en                 timestamptz not null default now(),
  -- sha256 + sal; nunca la IP en claro.
  ip_hash                   text check (ip_hash ~ '^[0-9a-f]{64}$'),
  user_agent                text check (length(user_agent) <= 300),
  token_verificacion_hash   text unique check (token_verificacion_hash ~ '^[0-9a-f]{64}$'),
  verificado_en             timestamptz,
  estado                    public.estado_solicitud not null default 'sin_verificar',
  revisado_por              uuid references auth.users (id) on delete set null,
  revisado_en               timestamptz,
  motivo_rechazo            text check (length(motivo_rechazo) <= 300),
  motivo_rechazo_visible    boolean not null default false,
  user_id                   uuid references auth.users (id) on delete set null,
  created_at                timestamptz not null default now(),
  updated_at                timestamptz not null default now(),
  check (estado not in ('pendiente', 'aprobada') or verificado_en is not null)
);

-- Una sola solicitud en curso por correo.
create unique index solicitudes_registro_email_activa_idx on public.solicitudes_registro (email)
  where estado in ('sin_verificar', 'pendiente');
create index solicitudes_registro_estado_idx on public.solicitudes_registro (estado, created_at desc);
create index solicitudes_registro_ip_idx on public.solicitudes_registro (ip_hash, created_at desc);

create trigger solicitudes_registro_updated_at
  before update on public.solicitudes_registro
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------
-- perfiles (uno por usuario de Auth)
-- ---------------------------------------------------------------------
create table public.perfiles (
  user_id         uuid primary key references auth.users (id) on delete cascade,
  rol             public.rol_usuario not null default 'usuario',
  estado          public.estado_cuenta not null default 'activo',
  nombre          text check (length(trim(nombre)) between 1 and 80),
  celular         text check (length(celular) <= 20),
  ciudad          text check (length(ciudad) <= 60),
  solicitud_id    uuid references public.solicitudes_registro (id) on delete set null,
  aprobado_por    uuid references auth.users (id) on delete set null,
  aprobado_en     timestamptz,
  bloqueado_en    timestamptz,
  motivo_bloqueo  text check (length(motivo_bloqueo) <= 300),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  check ((estado = 'bloqueado') = (bloqueado_en is not null)),
  -- El superadmin nunca puede quedar bloqueado: nadie podría administrar.
  check (rol <> 'superadmin' or estado = 'activo')
);

create unique index perfiles_un_superadmin_idx on public.perfiles (rol) where rol = 'superadmin';

create trigger perfiles_updated_at
  before update on public.perfiles
  for each row execute function public.set_updated_at();

-- Backfill: el usuario más antiguo es el superadmin.
insert into public.perfiles (user_id, rol)
select u.id,
       case when row_number() over (order by u.created_at nulls last, u.id) = 1
            then 'superadmin' else 'usuario' end::public.rol_usuario
from auth.users u;

-- ---------------------------------------------------------------------
-- admin_bitacora (solo inserción). Sin llaves foráneas: el rastro sobrevive al borrado de una cuenta.
-- ---------------------------------------------------------------------
create table public.admin_bitacora (
  id                     uuid primary key default gen_random_uuid(),
  admin_id               uuid not null,
  accion                 text not null check (accion in (
                           'aprobar', 'rechazar', 'bloquear', 'desbloquear', 'reenviar_invitacion', 'eliminar_solicitud')),
  objetivo_user_id       uuid,
  objetivo_solicitud_id  uuid,
  detalle                jsonb,
  creado_en              timestamptz not null default now()
);

create index admin_bitacora_creado_idx on public.admin_bitacora (creado_en desc);

create or replace function public.admin_bitacora_inmutable()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'La bitácora de administración no se puede modificar' using errcode = '42501';
end;
$$;

create trigger admin_bitacora_inmutable
  before update or delete on public.admin_bitacora
  for each row execute function public.admin_bitacora_inmutable();
create trigger admin_bitacora_sin_vaciar
  before truncate on public.admin_bitacora
  for each statement execute function public.admin_bitacora_inmutable();

-- ---------------------------------------------------------------------
-- RLS y permisos de las tablas nuevas
-- ---------------------------------------------------------------------
alter table public.parametros_sistema   enable row level security;
alter table public.solicitudes_registro enable row level security;
alter table public.perfiles             enable row level security;
alter table public.admin_bitacora       enable row level security;

revoke all on public.parametros_sistema, public.solicitudes_registro, public.perfiles, public.admin_bitacora
  from anon, authenticated;

-- El usuario lee su perfil (también bloqueado, para poder avisarle). El motivo del bloqueo no se expone.
create policy propietario_lectura on public.perfiles
  for select to authenticated using (user_id = (select auth.uid()));
grant select (user_id, rol, estado, nombre, celular, ciudad, created_at, updated_at)
  on public.perfiles to authenticated;

grant select, insert, update, delete on public.solicitudes_registro, public.perfiles to service_role;
grant select, update on public.parametros_sistema to service_role;
grant select on public.admin_bitacora to service_role;
-- La bitácora solo se escribe con admin_registrar() y admin_cambiar_estado().
revoke insert, update, delete, truncate on public.admin_bitacora from service_role;

-- ---------------------------------------------------------------------
-- Estado y rol de la sesión
-- ---------------------------------------------------------------------

/** ¿La cuenta de la sesión está activa? Sin perfil → no (falla cerrada). */
create or replace function public.cuenta_activa()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.perfiles p where p.user_id = auth.uid() and p.estado = 'activo');
$$;

create or replace function public.es_superadmin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.perfiles p
    where p.user_id = auth.uid() and p.rol = 'superadmin' and p.estado = 'activo'
  );
$$;

revoke all on function public.cuenta_activa() from public, anon;
revoke all on function public.es_superadmin() from public, anon;
grant execute on function public.cuenta_activa() to authenticated;
grant execute on function public.es_superadmin() to authenticated;

/** Para funciones security definer: exige sesión y cuenta activa. */
create or replace function public._exigir_cuenta_activa()
returns void
language plpgsql
stable
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'Sin sesión' using errcode = '42501';
  end if;
  if not public.cuenta_activa() then
    raise exception 'Tu cuenta está suspendida' using errcode = '42501';
  end if;
end;
$$;

create or replace function public._exigir_superadmin()
returns void
language plpgsql
stable
set search_path = ''
as $$
begin
  if not public.es_superadmin() then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
end;
$$;

revoke all on function public._exigir_cuenta_activa() from public, anon, authenticated;
revoke all on function public._exigir_superadmin() from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Política restrictiva: se combina con AND con la política "propietario" de cada tabla.
-- Una tabla nueva con user_id debe crear la suya (lo exige tests/db/aislamiento.test.ts).
-- ---------------------------------------------------------------------
do $$
declare
  t text;
begin
  for t in
    select c.relname
    from pg_class c
    join pg_attribute a on a.attrelid = c.oid and a.attname = 'user_id' and not a.attisdropped
    where c.relnamespace = 'public'::regnamespace and c.relkind = 'r'
      and c.relname not in ('perfiles', 'solicitudes_registro')
    order by c.relname
  loop
    execute format(
      'create policy cuenta_activa on public.%I as restrictive for all to authenticated
       using ((select public.cuenta_activa())) with check ((select public.cuenta_activa()))', t);
  end loop;

  -- Archivos: comprobantes y respaldos.
  if exists (select 1 from pg_tables where schemaname = 'storage' and tablename = 'objects') then
    execute $p$
      create policy "plata clara: cuenta activa" on storage.objects as restrictive for all to authenticated
      using (bucket_id not in ('comprobantes', 'respaldos') or (select public.cuenta_activa()))
      with check (bucket_id not in ('comprobantes', 'respaldos') or (select public.cuenta_activa()))
    $p$;
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- Funciones security definer existentes: exigen cuenta activa
-- ---------------------------------------------------------------------
create or replace function public.generar_periodo(p_mes date)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'Sesión requerida' using errcode = '42501';
  end if;
  perform public._exigir_cuenta_activa();
  return public.generar_periodo_de_usuario(auth.uid(), p_mes);
end;
$$;

create or replace function public.exportar_respaldo()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public._exigir_cuenta_activa();
  return public._respaldo_de(auth.uid());
end;
$$;

-- Las tres siguientes conservan su cuerpo como función interna; la pública solo antepone la exigencia.
alter function public.restaurar_respaldo(jsonb) rename to _restaurar_respaldo;
alter function public.crear_token_api(text) rename to _crear_token_api;
alter function public.revocar_token_api(uuid) rename to _revocar_token_api;
revoke all on function public._restaurar_respaldo(jsonb) from public, anon, authenticated;
revoke all on function public._crear_token_api(text) from public, anon, authenticated;
revoke all on function public._revocar_token_api(uuid) from public, anon, authenticated;

create function public.restaurar_respaldo(p_datos jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public._exigir_cuenta_activa();
  return public._restaurar_respaldo(p_datos);
end;
$$;

create function public.crear_token_api(p_nombre text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public._exigir_cuenta_activa();
  return public._crear_token_api(p_nombre);
end;
$$;

create function public.revocar_token_api(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public._exigir_cuenta_activa();
  perform public._revocar_token_api(p_id);
end;
$$;

revoke all on function public.restaurar_respaldo(jsonb) from public, anon;
revoke all on function public.crear_token_api(text) from public, anon;
revoke all on function public.revocar_token_api(uuid) from public, anon;
grant execute on function public.restaurar_respaldo(jsonb) to authenticated;
grant execute on function public.crear_token_api(text) to authenticated;
grant execute on function public.revocar_token_api(uuid) to authenticated;

/** Igual que en F8, y además la cuenta dueña del token debe estar activa. */
create or replace function public._token_valido(p_token text)
returns public.tokens_api
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.tokens_api;
begin
  if p_token is null or p_token !~ '^pc_[0-9a-f]{64}$' then
    raise exception 'Token inválido o revocado' using errcode = 'PT401';
  end if;
  select * into v from public.tokens_api where token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex');
  if not found or v.revocado_en is not null or (v.expira_en is not null and v.expira_en <= now()) then
    raise exception 'Token inválido o revocado' using errcode = 'PT401';
  end if;
  if not ('registrar' = any (v.alcances)) then
    raise exception 'Este token no permite registrar movimientos' using errcode = 'PT403';
  end if;
  if not exists (select 1 from public.perfiles p where p.user_id = v.user_id and p.estado = 'activo') then
    raise exception 'Tu cuenta está suspendida' using errcode = 'PT403';
  end if;
  if (select count(*) from public.capturas_atajo c
      where c.token_id = v.id and c.creado_en > now() - interval '1 minute') >= 40
     or (select count(*) from public.capturas_atajo c
         where c.token_id = v.id and c.creado_en > now() - interval '1 day') >= 400 then
    raise exception 'Demasiadas solicitudes seguidas; espera un momento' using errcode = 'PT429';
  end if;
  return v;
end;
$$;

-- ---------------------------------------------------------------------
-- Alta de usuario: crea también su perfil
-- ---------------------------------------------------------------------
create or replace function public.al_crear_usuario()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- En una instalación nueva (sin ningún perfil) el primer usuario es el dueño: superadmin.
  insert into public.perfiles (user_id, rol)
  values (new.id, case when exists (select 1 from public.perfiles) then 'usuario' else 'superadmin' end::public.rol_usuario)
  on conflict (user_id) do nothing;
  perform public.inicializar_usuario(new.id);
  return new;
end;
$$;

revoke all on function public.al_crear_usuario() from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Cron: solo cuentas activas
-- ---------------------------------------------------------------------

/** Usuarios que atienden las tareas programadas: activos y con sus parámetros creados. */
create or replace function public.usuarios_activos()
returns table (user_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select p.user_id
  from public.parametros p
  join public.perfiles f on f.user_id = p.user_id
  where f.estado = 'activo'
  order by p.user_id;
$$;

revoke all on function public.usuarios_activos() from public, anon, authenticated;
grant execute on function public.usuarios_activos() to service_role;

create or replace function public.generar_periodo_todos(p_mes date)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid;
  v_n int := 0;
begin
  for v_user in select a.user_id from public.usuarios_activos() a loop
    perform public.generar_periodo_de_usuario(v_user, p_mes);
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;

create or replace function public.recordatorios_hoy(p_hoy date)
returns table (user_id uuid, email text, obligaciones jsonb)
language sql
stable
security definer
set search_path = ''
as $$
  select
    p.user_id,
    u.email::text,
    jsonb_agg(
      jsonb_build_object(
        'nombre', o.nombre,
        'vence', o.fecha_vencimiento,
        'pendiente', o.pendiente,
        'esperado', o.monto_esperado,
        'tarjeta', o.tarjeta_id is not null
      ) order by o.fecha_vencimiento, o.nombre
    )
  from public.usuarios_activos() a
  join public.parametros p on p.user_id = a.user_id
  join auth.users u on u.id = p.user_id
  join public.v_obligaciones_mes o on o.user_id = p.user_id
  where p.recordatorios_email
    and u.email is not null
    and not coalesce(o.es_ingreso, false)
    and o.resolucion is null
    and not o.pagada
    and o.estado_periodo = 'abierto'
    and o.fecha_vencimiento <= p_hoy + 3
  group by p.user_id, u.email;
$$;

-- ---------------------------------------------------------------------
-- Perfil propio
-- ---------------------------------------------------------------------
create or replace function public.actualizar_mi_perfil(p_nombre text, p_celular text default null, p_ciudad text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public._exigir_cuenta_activa();
  if length(trim(coalesce(p_nombre, ''))) not between 1 and 80 then
    raise exception 'Escribe tu nombre (máx. 80 caracteres)';
  end if;
  update public.perfiles
  set nombre = trim(p_nombre), celular = nullif(trim(p_celular), ''), ciudad = nullif(trim(p_ciudad), '')
  where user_id = auth.uid();
end;
$$;

revoke all on function public.actualizar_mi_perfil(text, text, text) from public, anon;
grant execute on function public.actualizar_mi_perfil(text, text, text) to authenticated;

-- ---------------------------------------------------------------------
-- Administración: columnas explícitas (nunca select *), sin ningún dato financiero
-- ---------------------------------------------------------------------
create or replace function public.admin_listar_solicitudes(p_estado public.estado_solicitud default null)
returns table (
  id uuid, nombre text, email text, celular text, ciudad text, motivo text, estado public.estado_solicitud,
  verificado_en timestamptz, revisado_en timestamptz, motivo_rechazo text, motivo_rechazo_visible boolean,
  user_id uuid, created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public._exigir_superadmin();
  return query
    select s.id, s.nombre, s.email, s.celular, s.ciudad, s.motivo, s.estado, s.verificado_en, s.revisado_en,
           s.motivo_rechazo, s.motivo_rechazo_visible, s.user_id, s.created_at
    from public.solicitudes_registro s
    where p_estado is null or s.estado = p_estado
    order by s.created_at desc;
end;
$$;

create or replace function public.admin_listar_usuarios(p_texto text default null)
returns table (
  user_id uuid, nombre text, email text, celular text, ciudad text, rol public.rol_usuario,
  estado public.estado_cuenta, aprobado_en timestamptz, bloqueado_en timestamptz, motivo_bloqueo text,
  ultimo_ingreso timestamptz, created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_texto text := public.clave_texto(p_texto);
begin
  perform public._exigir_superadmin();
  return query
    select p.user_id, p.nombre, u.email::text, p.celular, p.ciudad, p.rol, p.estado, p.aprobado_en,
           p.bloqueado_en, p.motivo_bloqueo, u.last_sign_in_at, p.created_at
    from public.perfiles p
    join auth.users u on u.id = p.user_id
    where v_texto is null
       or position(v_texto in coalesce(public.clave_texto(p.nombre), '')) > 0
       or position(v_texto in lower(coalesce(u.email::text, ''))) > 0
    order by p.created_at, p.user_id;
end;
$$;

create or replace function public.admin_resumen()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public._exigir_superadmin();
  return jsonb_build_object(
    'usuarios_activos', (select count(*) from public.perfiles p where p.estado = 'activo'),
    'usuarios_bloqueados', (select count(*) from public.perfiles p where p.estado = 'bloqueado'),
    'solicitudes_pendientes', (select count(*) from public.solicitudes_registro s where s.estado = 'pendiente'),
    'max_usuarios', (select s.max_usuarios from public.parametros_sistema s)
  );
end;
$$;

create or replace function public.admin_listar_bitacora(p_user uuid default null)
returns table (
  id uuid, admin_id uuid, accion text, objetivo_user_id uuid, objetivo_solicitud_id uuid, detalle jsonb,
  creado_en timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public._exigir_superadmin();
  return query
    select b.id, b.admin_id, b.accion, b.objetivo_user_id, b.objetivo_solicitud_id, b.detalle, b.creado_en
    from public.admin_bitacora b
    where p_user is null or b.objetivo_user_id = p_user
    order by b.creado_en desc
    limit 200;
end;
$$;

/**
 * Bloquea o desbloquea una cuenta y lo deja en la bitácora, en una sola transacción.
 * El ban en Supabase Auth lo hace además la Server Action (F7.4). Idempotente: devuelve false si
 * ya estaba en ese estado (y no escribe en la bitácora).
 */
create or replace function public.admin_cambiar_estado(
  p_user uuid, p_estado public.estado_cuenta, p_motivo text default null)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.perfiles;
  v_motivo text := nullif(trim(p_motivo), '');
begin
  perform public._exigir_superadmin();
  select * into v from public.perfiles where user_id = p_user for update;
  if not found then
    raise exception 'Usuario no encontrado' using errcode = 'P0002';
  end if;
  if v.rol = 'superadmin' then
    raise exception 'La cuenta del superadmin no se puede bloquear';
  end if;
  if v.estado = p_estado then
    return false;
  end if;
  if p_estado = 'bloqueado' and v_motivo is null then
    raise exception 'Escribe el motivo del bloqueo';
  end if;
  update public.perfiles
  set estado = p_estado,
      bloqueado_en = case when p_estado = 'bloqueado' then now() end,
      motivo_bloqueo = case when p_estado = 'bloqueado' then v_motivo end
  where user_id = p_user;
  insert into public.admin_bitacora (admin_id, accion, objetivo_user_id, detalle)
  values (auth.uid(), case when p_estado = 'bloqueado' then 'bloquear' else 'desbloquear' end, p_user,
          case when v_motivo is not null then jsonb_build_object('motivo', v_motivo) end);
  return true;
end;
$$;

/** Registro de las acciones que ejecuta el servidor con la llave secreta (aprobar, rechazar, reenviar…). */
create or replace function public.admin_registrar(
  p_admin uuid, p_accion text, p_user uuid default null, p_solicitud uuid default null, p_detalle jsonb default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if not exists (select 1 from public.perfiles p
                 where p.user_id = p_admin and p.rol = 'superadmin' and p.estado = 'activo') then
    raise exception 'No autorizado' using errcode = '42501';
  end if;
  insert into public.admin_bitacora (admin_id, accion, objetivo_user_id, objetivo_solicitud_id, detalle)
  values (p_admin, p_accion, p_user, p_solicitud, p_detalle)
  returning id into v_id;
  return v_id;
end;
$$;

revoke all on function public.admin_listar_solicitudes(public.estado_solicitud) from public, anon;
revoke all on function public.admin_listar_usuarios(text) from public, anon;
revoke all on function public.admin_resumen() from public, anon;
revoke all on function public.admin_listar_bitacora(uuid) from public, anon;
revoke all on function public.admin_cambiar_estado(uuid, public.estado_cuenta, text) from public, anon;
revoke all on function public.admin_registrar(uuid, text, uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.admin_listar_solicitudes(public.estado_solicitud) to authenticated;
grant execute on function public.admin_listar_usuarios(text) to authenticated;
grant execute on function public.admin_resumen() to authenticated;
grant execute on function public.admin_listar_bitacora(uuid) to authenticated;
grant execute on function public.admin_cambiar_estado(uuid, public.estado_cuenta, text) to authenticated;
grant execute on function public.admin_registrar(uuid, text, uuid, uuid, jsonb) to service_role;
