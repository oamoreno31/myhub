-- =====================================================================
-- Amigos y deudas compartidas (docs/09 §4)
--  · Lo compartido vive en el esquema `compartido`, que la API no expone: solo se llega con las
--    funciones de public, que comprueban a cada parte. No lleva user_id porque es de dos personas.
--  · Cada quien conserva SU registro contable de siempre (préstamo otorgado o deuda), así análisis,
--    patrimonio y respaldo no cambian. El vínculo se guarda solo del lado compartido y sin llave
--    foránea: al restaurar un respaldo los registros vuelven con el mismo id y el vínculo revive.
--  · Lo que nadie acepta en 48 horas se cancela: se calcula con la hora, no depende de un cron.
--  · Nunca se devuelve al otro qué cuentas se usaron ni si un correo tiene cuenta en la app.
-- =====================================================================

create schema compartido;
revoke all on schema compartido from public, anon, authenticated, service_role;

create table compartido.amistades (
  id             uuid primary key default gen_random_uuid(),
  de             uuid not null references auth.users (id) on delete cascade,
  -- null: el correo no tiene cuenta. La solicitud es entonces una invitación para el superadmin.
  para           uuid references auth.users (id) on delete set null,
  email          text not null check (email = lower(trim(email)) and length(email) between 3 and 254),
  nombre         text check (length(trim(nombre)) between 1 and 80),
  estado         text not null default 'pendiente'
                 check (estado in ('pendiente', 'aceptada', 'rechazada', 'cancelada', 'terminada')),
  respondida_en  timestamptz,
  created_at     timestamptz not null default now(),
  check (de is distinct from para)
);
create unique index amistades_email_pendiente_idx on compartido.amistades (de, email) where estado = 'pendiente';
create unique index amistades_par_idx on compartido.amistades (least(de, para), greatest(de, para))
  where estado in ('pendiente', 'aceptada') and para is not null;
create index amistades_para_idx on compartido.amistades (para);

create table compartido.deudas (
  id               uuid primary key default gen_random_uuid(),
  acreedor         uuid not null references auth.users (id) on delete cascade,
  deudor           uuid not null references auth.users (id) on delete cascade,
  creada_por       uuid not null,
  monto            numeric(14,2) not null check (monto > 0),
  fecha            date not null,
  fecha_esperada   date check (fecha_esperada >= fecha),
  nota             text check (length(nota) <= 200),
  estado           text not null default 'pendiente'
                   check (estado in ('pendiente', 'aceptada', 'rechazada', 'cancelada', 'anulada')),
  vence_en         timestamptz not null default now() + interval '48 hours',
  respondida_en    timestamptz,
  anulacion_por    uuid,
  -- Privado de cada parte (null = no mover ninguna cuenta).
  cuenta_acreedor  uuid,
  cuenta_deudor    uuid,
  prestamo_id      uuid,
  deuda_id         uuid,
  created_at       timestamptz not null default now(),
  check (acreedor <> deudor),
  check (creada_por in (acreedor, deudor))
);
create index deudas_acreedor_idx on compartido.deudas (acreedor);
create index deudas_deudor_idx on compartido.deudas (deudor);
create index deudas_prestamo_idx on compartido.deudas (prestamo_id);
create index deudas_deuda_idx on compartido.deudas (deuda_id);

create table compartido.pagos (
  id               uuid primary key default gen_random_uuid(),
  deuda_id         uuid not null references compartido.deudas (id) on delete cascade,
  registrado_por   uuid not null,
  monto            numeric(14,2) not null check (monto > 0),
  fecha            date not null,
  nota             text check (length(nota) <= 200),
  estado           text not null default 'pendiente'
                   check (estado in ('pendiente', 'confirmado', 'rechazado', 'cancelado')),
  vence_en         timestamptz not null default now() + interval '48 hours',
  respondido_en    timestamptz,
  cuenta_acreedor  uuid,
  cuenta_deudor    uuid,
  created_at       timestamptz not null default now()
);
create index pagos_deuda_idx on compartido.pagos (deuda_id);

-- Avisos por enviar (push o correo). Solo el tipo: el texto nunca lleva nombres ni montos.
create table compartido.avisos (
  id          bigint generated always as identity primary key,
  user_id     uuid not null references auth.users (id) on delete cascade,
  tipo        text not null check (tipo in (
                'amistad_solicitud', 'amistad_aceptada', 'invitacion', 'deuda_por_aceptar', 'deuda_aceptada',
                'deuda_rechazada', 'pago_por_confirmar', 'pago_confirmado', 'pago_rechazado',
                'anulacion_pedida', 'deuda_anulada')),
  enviado_en  timestamptz,
  created_at  timestamptz not null default now()
);
create index avisos_por_enviar_idx on compartido.avisos (id) where enviado_en is null;

alter table compartido.amistades enable row level security;
alter table compartido.deudas    enable row level security;
alter table compartido.pagos     enable row level security;
alter table compartido.avisos    enable row level security;

alter table public.parametros add column avisos_amigos boolean not null default true;

-- ---------------------------------------------------------------------
-- Un préstamo puede registrarse sin mover ninguna cuenta (la plata salió hace meses)
-- ---------------------------------------------------------------------
alter table public.prestamos_otorgados alter column cuenta_origen_id drop not null;

create or replace function public.sincronizar_prestamo_otorgado()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_tipo public.tipo_cuenta;
  v_per uuid;
  v_mov uuid;
begin
  if tg_op = 'DELETE' then
    if pg_trigger_depth() <= 1 then
      select periodo_id into v_per from public.movimientos where id = old.movimiento_id;
      perform public.exigir_periodo_abierto(v_per);
    end if;
    return old;
  end if;

  perform public.exigir_propietario('public.cuentas', new.cuenta_origen_id, new.user_id, 'Cuenta');
  select tipo into v_tipo from public.cuentas where id = new.cuenta_origen_id;
  if v_tipo = 'tarjeta_credito' then
    raise exception 'Para prestar con la tarjeta registra un avance en el módulo de tarjetas';
  end if;
  new.deudor := trim(new.deudor);
  new.notas := nullif(trim(new.notas), '');
  new.motivo_castigo := nullif(trim(new.motivo_castigo), '');
  if new.castigado_en is null then
    new.motivo_castigo := null;
  end if;

  if new.cuenta_origen_id is null then
    if new.movimiento_id is not null then
      raise exception 'Elige la cuenta de la que salió la plata';
    end if;
  elsif new.movimiento_id is null then
    insert into public.movimientos (user_id, fecha, tipo, monto, cuenta_id, descripcion)
    values (new.user_id, new.fecha, 'prestamo_otorgado', new.monto, new.cuenta_origen_id, 'Préstamo a ' || new.deudor)
    returning id into v_mov;
    new.movimiento_id := v_mov;
  elsif (old.fecha, old.monto, old.cuenta_origen_id, old.deudor)
        is distinct from (new.fecha, new.monto, new.cuenta_origen_id, new.deudor) then
    update public.movimientos
    set fecha = new.fecha, monto = new.monto, cuenta_id = new.cuenta_origen_id, descripcion = 'Préstamo a ' || new.deudor
    where id = new.movimiento_id;
  end if;
  return new;
end;
$$;

create or replace view public.v_prestamos_otorgados with (security_invoker = true) as
select
  p.id, p.user_id, p.deudor, p.monto, p.fecha, p.fecha_esperada, p.cuenta_origen_id, p.movimiento_id,
  p.castigado_en, p.motivo_castigo, p.notas, p.created_at,
  cu.nombre as cuenta_origen_nombre,
  coalesce(a.abonado, 0)::numeric(14,2) as abonado,
  greatest(p.monto - coalesce(a.abonado, 0), 0)::numeric(14,2) as saldo,
  coalesce(a.n, 0)::int as n_abonos,
  a.ultimo_abono,
  case
    when coalesce(a.abonado, 0) >= p.monto then 'pagado'
    when p.castigado_en is not null then 'castigado'
    else 'vigente'
  end as estado,
  pe.estado as estado_periodo
from public.prestamos_otorgados p
left join public.cuentas cu on cu.id = p.cuenta_origen_id
left join public.movimientos m on m.id = p.movimiento_id
left join public.periodos pe on pe.id = m.periodo_id
left join lateral (
  select sum(r.monto) as abonado, count(*) as n, max(r.fecha) as ultimo_abono
  from public.movimientos r
  where r.prestamo_otorgado_id = p.id and r.tipo = 'recuperacion_prestamo'
) a on true;

-- ---------------------------------------------------------------------
-- Ayudas internas
-- ---------------------------------------------------------------------
create function compartido.hoy() returns date
language sql stable set search_path = ''
as $$ select (now() at time zone 'America/Bogota')::date $$;

create function compartido.nombre_de(p_user uuid) returns text
language sql stable set search_path = ''
as $$
  select left(coalesce(nullif(trim(p.nombre), ''), u.email::text), 60)
  from auth.users u left join public.perfiles p on p.user_id = u.id where u.id = p_user
$$;

create function compartido.avisar(p_user uuid, p_tipo text) returns void
language sql set search_path = ''
as $$ insert into compartido.avisos (user_id, tipo) values (p_user, p_tipo) $$;

create function compartido.son_amigos(p_a uuid, p_b uuid) returns boolean
language sql stable set search_path = ''
as $$
  select exists (select 1 from compartido.amistades
                 where estado = 'aceptada' and ((de = p_a and para = p_b) or (de = p_b and para = p_a)))
$$;

-- Los meses cerrados no se tocan: se contabiliza con la fecha de hoy (docs/09, decisión 7).
create function compartido.fecha_contable(p_user uuid, p_fecha date) returns date
language sql stable set search_path = ''
as $$
  select case when exists (select 1 from public.periodos
                           where user_id = p_user and estado = 'cerrado' and mes = date_trunc('month', p_fecha)::date)
              then compartido.hoy() else p_fecha end
$$;

create function compartido.exigir_cuenta(p_cuenta uuid, p_user uuid, p_mia boolean) returns void
language plpgsql stable set search_path = ''
as $$
begin
  if p_cuenta is null then
    return;
  end if;
  if not exists (select 1 from public.cuentas
                 where id = p_cuenta and user_id = p_user and activa and tipo <> 'tarjeta_credito') then
    raise exception '%', case when p_mia then 'Elige una de tus cuentas activas (no una tarjeta)'
                              else 'Hay que registrarlo de nuevo: la cuenta que eligió la otra persona ya no está disponible' end;
  end if;
end;
$$;

create function compartido.pagado(p_deuda uuid) returns numeric
language sql stable set search_path = ''
as $$ select coalesce(sum(monto), 0) from compartido.pagos where deuda_id = p_deuda and estado = 'confirmado' $$;

-- ---------------------------------------------------------------------
-- El registro propio de una deuda compartida solo cambia con el acuerdo de ambos
-- ---------------------------------------------------------------------
create function compartido.proteger_registro()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_prestamo uuid;
  v_deuda uuid;
begin
  -- Las funciones de este módulo se identifican con la marca; las cascadas llegan con más profundidad.
  if pg_trigger_depth() > 1 or current_setting('plata.compartida', true) = 'si' then
    return case when tg_op = 'DELETE' then old else new end;
  end if;

  if tg_table_name = 'prestamos_otorgados' then
    if tg_op = 'DELETE' or (old.monto, old.fecha, old.cuenta_origen_id, old.deudor)
                           is distinct from (new.monto, new.fecha, new.cuenta_origen_id, new.deudor) then
      v_prestamo := old.id;
    end if;
  elsif tg_table_name = 'deudas' then
    if tg_op = 'DELETE' or (old.monto_original, old.saldo_inicial, old.fecha_desembolso, old.cuenta_desembolso_id, old.tasa_ea)
                           is distinct from (new.monto_original, new.saldo_inicial, new.fecha_desembolso, new.cuenta_desembolso_id, new.tasa_ea) then
      v_deuda := old.id;
    end if;
  elsif tg_table_name = 'pagos_deuda' then
    if tg_op <> 'UPDATE' or (old.deuda_id, old.monto, old.a_capital) is distinct from (new.deuda_id, new.monto, new.a_capital) then
      v_deuda := case when tg_op = 'INSERT' then new.deuda_id else old.deuda_id end;
      if tg_op = 'UPDATE' and exists (select 1 from compartido.deudas d where d.deuda_id = new.deuda_id) then
        v_deuda := new.deuda_id;
      end if;
    end if;
  elsif tg_table_name = 'movimientos' then
    if tg_op <> 'UPDATE' or (old.monto, old.prestamo_otorgado_id) is distinct from (new.monto, new.prestamo_otorgado_id) then
      v_prestamo := case when tg_op = 'INSERT' then new.prestamo_otorgado_id else old.prestamo_otorgado_id end;
      if tg_op = 'UPDATE' and exists (select 1 from compartido.deudas d where d.prestamo_id = new.prestamo_otorgado_id) then
        v_prestamo := new.prestamo_otorgado_id;
      end if;
    end if;
  end if;

  if (v_prestamo is not null or v_deuda is not null)
     and exists (select 1 from compartido.deudas d where d.prestamo_id = v_prestamo or d.deuda_id = v_deuda) then
    raise exception 'Esta deuda es compartida: regístralo desde Amigos, para que la otra persona lo confirme';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

create trigger prestamos_otorgados_05_compartida before update or delete on public.prestamos_otorgados
  for each row execute function compartido.proteger_registro();
create trigger deudas_05_compartida before update or delete on public.deudas
  for each row execute function compartido.proteger_registro();
create trigger pagos_deuda_05_compartida before insert or update or delete on public.pagos_deuda
  for each row execute function compartido.proteger_registro();
create trigger movimientos_05_compartida_alta before insert on public.movimientos
  for each row when (new.prestamo_otorgado_id is not null) execute function compartido.proteger_registro();
create trigger movimientos_05_compartida_cambio before update on public.movimientos
  for each row when (old.prestamo_otorgado_id is not null or new.prestamo_otorgado_id is not null)
  execute function compartido.proteger_registro();
create trigger movimientos_05_compartida_baja before delete on public.movimientos
  for each row when (old.prestamo_otorgado_id is not null) execute function compartido.proteger_registro();

-- ---------------------------------------------------------------------
-- Amigos
-- ---------------------------------------------------------------------

/**
 * Pide amistad a un correo. Responde igual exista o no la cuenta: si no existe, queda como
 * invitación para el superadmin y se convierte en solicitud cuando esa persona tenga cuenta.
 */
create function public.solicitar_amistad(p_email text, p_nombre text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_yo uuid := auth.uid();
  v_email text := lower(trim(p_email));
  v_otro uuid;
begin
  perform public._exigir_cuenta_activa();
  if v_email is null or v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then
    raise exception 'Escribe un correo válido';
  end if;
  select u.id into v_otro from auth.users u join public.perfiles p on p.user_id = u.id where lower(u.email) = v_email;
  if v_otro = v_yo then
    raise exception 'Ese es tu propio correo';
  end if;
  if compartido.son_amigos(v_yo, v_otro) then
    raise exception 'Ya son amigos en Plata Clara';
  end if;
  if exists (select 1 from compartido.amistades where de = v_otro and para = v_yo and estado = 'pendiente') then
    raise exception 'Esa persona ya te envió una solicitud: acéptala en Amigos';
  end if;
  if exists (select 1 from compartido.amistades where de = v_yo and email = v_email and estado = 'pendiente') then
    return;
  end if;
  if (select count(*) from compartido.amistades where de = v_yo and estado = 'pendiente') >= 20 then
    raise exception 'Tienes 20 solicitudes sin responder: cancela alguna antes de enviar otra';
  end if;
  insert into compartido.amistades (de, para, email, nombre)
  values (v_yo, v_otro, v_email, nullif(left(trim(p_nombre), 80), ''));
  if v_otro is not null then
    perform compartido.avisar(v_otro, 'amistad_solicitud');
  else
    perform compartido.avisar(p.user_id, 'invitacion') from public.perfiles p where p.rol = 'superadmin' and p.user_id <> v_yo;
  end if;
end;
$$;

create function public.responder_amistad(p_id uuid, p_aceptar boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v compartido.amistades;
begin
  perform public._exigir_cuenta_activa();
  select * into v from compartido.amistades where id = p_id and para = auth.uid() and estado = 'pendiente' for update;
  if not found then
    raise exception 'Esa solicitud ya no está disponible' using errcode = 'P0002';
  end if;
  update compartido.amistades
  set estado = case when p_aceptar then 'aceptada' else 'rechazada' end, respondida_en = now()
  where id = p_id;
  if p_aceptar then
    perform compartido.avisar(v.de, 'amistad_aceptada');
  end if;
end;
$$;

/** Cancela una solicitud enviada o termina una amistad sin cuentas pendientes entre los dos. */
create function public.quitar_amistad(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_yo uuid := auth.uid();
  v compartido.amistades;
begin
  perform public._exigir_cuenta_activa();
  select * into v from compartido.amistades
  where id = p_id and ((de = v_yo and estado in ('pendiente', 'aceptada')) or (para = v_yo and estado = 'aceptada'))
  for update;
  if not found then
    raise exception 'No se encontró esa amistad' using errcode = 'P0002';
  end if;
  if v.estado = 'aceptada' and exists (
    select 1 from compartido.deudas d
    where ((d.acreedor = v.de and d.deudor = v.para) or (d.acreedor = v.para and d.deudor = v.de))
      and ((d.estado = 'pendiente' and d.vence_en > now())
           or (d.estado = 'aceptada' and compartido.pagado(d.id) < d.monto))) then
    raise exception 'Tienen deudas sin saldar: ciérrenlas antes de quitar la amistad';
  end if;
  update compartido.amistades
  set estado = case when v.estado = 'pendiente' then 'cancelada' else 'terminada' end, respondida_en = now()
  where id = p_id;
end;
$$;

/** Amigos y solicitudes de la sesión. De una solicitud enviada solo se devuelve lo que la persona escribió. */
create function public.mis_amistades()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_yo uuid := auth.uid();
begin
  perform public._exigir_cuenta_activa();
  return (
    select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at desc), '[]'::jsonb)
    from (
      select a.id, a.estado, a.de = v_yo as enviada, a.created_at,
             case when a.estado = 'aceptada' then o.id end as amigo_id,
             case when a.estado = 'aceptada' or a.para = v_yo then compartido.nombre_de(o.id)
                  else coalesce(a.nombre, a.email) end as nombre,
             case when a.estado = 'aceptada' or a.para = v_yo then o.email::text else a.email end as email
      from compartido.amistades a
      left join auth.users o on o.id = case when a.de = v_yo then a.para else a.de end
      where (a.de = v_yo and (a.estado = 'pendiente' or (a.estado = 'aceptada' and a.para is not null)
                              or (a.estado = 'rechazada' and a.respondida_en > now() - interval '30 days')))
         or (a.para = v_yo and a.estado in ('pendiente', 'aceptada'))
    ) x
  );
end;
$$;

-- Al crearse una cuenta, las invitaciones a ese correo se vuelven solicitudes para esa persona.
create function compartido.vincular_invitaciones()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_n int;
begin
  update compartido.amistades a set para = new.user_id
  from auth.users u
  where u.id = new.user_id and a.email = lower(u.email) and a.para is null and a.estado = 'pendiente' and a.de <> new.user_id;
  get diagnostics v_n = row_count;
  if v_n > 0 then
    perform compartido.avisar(new.user_id, 'amistad_solicitud');
  end if;
  return null;
end;
$$;
create trigger perfiles_vincular_invitaciones after insert on public.perfiles
  for each row execute function compartido.vincular_invitaciones();

/** Invitaciones a personas sin cuenta: solo para quien crea las cuentas. */
create function public.admin_listar_invitaciones()
returns table (id uuid, email text, nombre text, invitado_por text, created_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public._exigir_superadmin();
  return query
    select a.id, a.email, a.nombre, compartido.nombre_de(a.de), a.created_at
    from compartido.amistades a
    where a.estado = 'pendiente' and a.para is null
    order by a.created_at;
end;
$$;

create function public.admin_descartar_invitacion(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public._exigir_superadmin();
  update compartido.amistades set estado = 'rechazada', respondida_en = now()
  where id = p_id and estado = 'pendiente' and para is null;
  if not found then
    raise exception 'Esa invitación ya no está pendiente' using errcode = 'P0002';
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- Deudas
-- ---------------------------------------------------------------------

/** Registra una deuda con un amigo. No afecta nada hasta que la otra persona la acepte. */
create function public.crear_deuda_compartida(
  p_amigo uuid, p_yo_preste boolean, p_monto numeric, p_fecha date, p_fecha_esperada date default null,
  p_nota text default null, p_cuenta uuid default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_yo uuid := auth.uid();
  v_id uuid;
begin
  perform public._exigir_cuenta_activa();
  if not compartido.son_amigos(v_yo, p_amigo) then
    raise exception 'Primero deben ser amigos en Plata Clara';
  end if;
  if p_fecha > compartido.hoy() then
    raise exception 'La fecha no puede ser futura';
  end if;
  perform compartido.exigir_cuenta(p_cuenta, v_yo, true);
  if (select count(*) from compartido.deudas
      where creada_por = v_yo and p_amigo in (acreedor, deudor) and estado = 'pendiente' and vence_en > now()) >= 10 then
    raise exception 'Ya hay 10 deudas esperando respuesta de esa persona';
  end if;
  insert into compartido.deudas
    (acreedor, deudor, creada_por, monto, fecha, fecha_esperada, nota, cuenta_acreedor, cuenta_deudor)
  values (
    case when p_yo_preste then v_yo else p_amigo end, case when p_yo_preste then p_amigo else v_yo end, v_yo,
    p_monto, p_fecha, p_fecha_esperada, nullif(trim(p_nota), ''),
    case when p_yo_preste then p_cuenta end, case when not p_yo_preste then p_cuenta end)
  returning id into v_id;
  perform compartido.avisar(p_amigo, 'deuda_por_aceptar');
  return v_id;
end;
$$;

/** La otra persona acepta (y elige su cuenta) o rechaza. Al aceptar se contabiliza en ambos lados. */
create function public.responder_deuda_compartida(p_id uuid, p_aceptar boolean, p_cuenta uuid default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_yo uuid := auth.uid();
  v compartido.deudas;
  v_fecha date;
  v_prestamo uuid;
  v_deuda uuid;
begin
  perform public._exigir_cuenta_activa();
  select * into v from compartido.deudas
  where id = p_id and v_yo in (acreedor, deudor) and creada_por <> v_yo and estado = 'pendiente' for update;
  if not found or v.vence_en <= now() then
    raise exception 'Esa deuda ya no está pendiente: se canceló o pasaron 2 días' using errcode = 'P0002';
  end if;
  if not p_aceptar then
    update compartido.deudas set estado = 'rechazada', respondida_en = now() where id = p_id;
    perform compartido.avisar(v.creada_por, 'deuda_rechazada');
    return;
  end if;

  if v_yo = v.acreedor then
    v.cuenta_acreedor := p_cuenta;
  else
    v.cuenta_deudor := p_cuenta;
  end if;
  perform compartido.exigir_cuenta(v.cuenta_acreedor, v.acreedor, v_yo = v.acreedor);
  perform compartido.exigir_cuenta(v.cuenta_deudor, v.deudor, v_yo = v.deudor);
  perform set_config('plata.compartida', 'si', true);

  v_fecha := compartido.fecha_contable(v.acreedor, v.fecha);
  insert into public.prestamos_otorgados (user_id, deudor, monto, fecha, fecha_esperada, cuenta_origen_id, notas)
  values (v.acreedor, compartido.nombre_de(v.deudor), v.monto, v_fecha,
          case when v.fecha_esperada >= v_fecha then v.fecha_esperada end, v.cuenta_acreedor, v.nota)
  returning id into v_prestamo;

  v_fecha := compartido.fecha_contable(v.deudor, v.fecha);
  insert into public.deudas
    (user_id, nombre, acreedor, tipo, monto_original, fecha_desembolso, tasa_ea, plazo_meses, cuota, dia_pago,
     saldo_inicial, fecha_saldo_inicial, cuenta_desembolso_id, notas)
  values (v.deudor, 'Deuda con ' || compartido.nombre_de(v.acreedor), compartido.nombre_de(v.acreedor), 'persona',
          v.monto, v_fecha, 0, 1, 0, extract(day from coalesce(v.fecha_esperada, v_fecha))::smallint,
          v.monto, v_fecha, v.cuenta_deudor, v.nota)
  returning id into v_deuda;

  perform set_config('plata.compartida', '', true);
  update compartido.deudas
  set estado = 'aceptada', respondida_en = now(), cuenta_acreedor = v.cuenta_acreedor, cuenta_deudor = v.cuenta_deudor,
      prestamo_id = v_prestamo, deuda_id = v_deuda
  where id = p_id;
  perform compartido.avisar(v.creada_por, 'deuda_aceptada');
end;
$$;

/** Quien la registró la retira antes de que la acepten. */
create function public.cancelar_deuda_compartida(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public._exigir_cuenta_activa();
  update compartido.deudas set estado = 'cancelada', respondida_en = now()
  where id = p_id and creada_por = auth.uid() and estado = 'pendiente';
  if not found then
    raise exception 'Esa deuda ya no está pendiente' using errcode = 'P0002';
  end if;
end;
$$;

/**
 * Anular una deuda ya aceptada (p. ej. con el monto equivocado) requiere a los dos: el primero la pide
 * y el segundo la confirma con la misma función. Devuelve true cuando queda anulada.
 */
create function public.anular_deuda_compartida(p_id uuid, p_anular boolean default true)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_yo uuid := auth.uid();
  v compartido.deudas;
  v_otro uuid;
begin
  perform public._exigir_cuenta_activa();
  select * into v from compartido.deudas
  where id = p_id and v_yo in (acreedor, deudor) and estado = 'aceptada' for update;
  if not found then
    raise exception 'No se encontró la deuda' using errcode = 'P0002';
  end if;
  v_otro := case when v_yo = v.acreedor then v.deudor else v.acreedor end;
  if not p_anular then
    update compartido.deudas set anulacion_por = null where id = p_id;
    return false;
  end if;
  if exists (select 1 from compartido.pagos where deuda_id = p_id and estado = 'confirmado') then
    raise exception 'Ya tiene pagos confirmados: no se puede anular';
  end if;
  if v.anulacion_por is null then
    update compartido.deudas set anulacion_por = v_yo where id = p_id;
    perform compartido.avisar(v_otro, 'anulacion_pedida');
    return false;
  end if;
  if v.anulacion_por = v_yo then
    raise exception 'Ya pediste anularla: falta que la otra persona confirme';
  end if;
  perform set_config('plata.compartida', 'si', true);
  delete from public.prestamos_otorgados where id = v.prestamo_id and user_id = v.acreedor;
  delete from public.deudas where id = v.deuda_id and user_id = v.deudor;
  perform set_config('plata.compartida', '', true);
  update compartido.pagos set estado = 'cancelado', respondido_en = now() where deuda_id = p_id and estado = 'pendiente';
  update compartido.deudas set estado = 'anulada', respondida_en = now() where id = p_id;
  perform compartido.avisar(v_otro, 'deuda_anulada');
  return true;
end;
$$;

-- ---------------------------------------------------------------------
-- Pagos
-- ---------------------------------------------------------------------

/** Cualquiera de los dos registra el pago con su propia cuenta; el otro lo confirma con la suya. */
create function public.registrar_pago_compartido(
  p_deuda uuid, p_monto numeric, p_fecha date, p_cuenta uuid, p_nota text default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_yo uuid := auth.uid();
  v compartido.deudas;
  v_libre numeric;
  v_id uuid;
begin
  perform public._exigir_cuenta_activa();
  select * into v from compartido.deudas
  where id = p_deuda and v_yo in (acreedor, deudor) and estado = 'aceptada' for update;
  if not found then
    raise exception 'No se encontró la deuda' using errcode = 'P0002';
  end if;
  if p_cuenta is null then
    raise exception 'Elige la cuenta';
  end if;
  perform compartido.exigir_cuenta(p_cuenta, v_yo, true);
  if p_fecha > compartido.hoy() or p_fecha < v.fecha then
    raise exception 'La fecha debe estar entre la de la deuda y hoy';
  end if;
  select v.monto - coalesce(sum(p.monto), 0) into v_libre from compartido.pagos p
  where p.deuda_id = p_deuda and (p.estado = 'confirmado' or (p.estado = 'pendiente' and p.vence_en > now()));
  if p_monto > v_libre then
    raise exception 'El pago supera lo que falta (contando los pagos por confirmar)';
  end if;
  insert into compartido.pagos (deuda_id, registrado_por, monto, fecha, nota, cuenta_acreedor, cuenta_deudor)
  values (p_deuda, v_yo, p_monto, p_fecha, nullif(trim(p_nota), ''),
          case when v_yo = v.acreedor then p_cuenta end, case when v_yo = v.deudor then p_cuenta end)
  returning id into v_id;
  perform compartido.avisar(case when v_yo = v.acreedor then v.deudor else v.acreedor end, 'pago_por_confirmar');
  return v_id;
end;
$$;

create function public.responder_pago_compartido(p_id uuid, p_confirmar boolean, p_cuenta uuid default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_yo uuid := auth.uid();
  v compartido.deudas;
  p compartido.pagos;
begin
  perform public._exigir_cuenta_activa();
  -- Se bloquea la deuda primero, igual que al registrar: dos pagos no pueden pasarse del saldo.
  select d.* into v from compartido.deudas d join compartido.pagos x on x.deuda_id = d.id
  where x.id = p_id and v_yo in (d.acreedor, d.deudor) and d.estado = 'aceptada' for update of d;
  if found then
    select * into p from compartido.pagos where id = p_id and registrado_por <> v_yo and estado = 'pendiente' for update;
  end if;
  if p.id is null or p.vence_en <= now() then
    raise exception 'Ese pago ya no está pendiente: se canceló o pasaron 2 días' using errcode = 'P0002';
  end if;
  if not p_confirmar then
    update compartido.pagos set estado = 'rechazado', respondido_en = now() where id = p_id;
    perform compartido.avisar(p.registrado_por, 'pago_rechazado');
    return;
  end if;
  if p_cuenta is null then
    raise exception 'Elige la cuenta';
  end if;
  if v_yo = v.acreedor then
    p.cuenta_acreedor := p_cuenta;
  else
    p.cuenta_deudor := p_cuenta;
  end if;
  perform compartido.exigir_cuenta(p.cuenta_acreedor, v.acreedor, v_yo = v.acreedor);
  perform compartido.exigir_cuenta(p.cuenta_deudor, v.deudor, v_yo = v.deudor);

  perform set_config('plata.compartida', 'si', true);
  -- Si alguien restauró un respaldo anterior a la deuda, su registro no existe y ese lado se omite.
  insert into public.movimientos (user_id, fecha, tipo, monto, cuenta_id, prestamo_otorgado_id, descripcion)
  select v.acreedor, compartido.fecha_contable(v.acreedor, p.fecha), 'recuperacion_prestamo', p.monto,
         p.cuenta_acreedor, o.id, 'Pago de ' || o.deudor
  from public.prestamos_otorgados o where o.id = v.prestamo_id and o.user_id = v.acreedor;
  insert into public.pagos_deuda (user_id, deuda_id, cuenta_origen_id, fecha, monto, a_capital, nota)
  select v.deudor, o.id, p.cuenta_deudor, compartido.fecha_contable(v.deudor, p.fecha), p.monto, p.monto, p.nota
  from public.deudas o where o.id = v.deuda_id and o.user_id = v.deudor;

  update compartido.pagos
  set estado = 'confirmado', respondido_en = now(), cuenta_acreedor = p.cuenta_acreedor, cuenta_deudor = p.cuenta_deudor
  where id = p_id;
  update compartido.deudas set anulacion_por = null where id = v.id;
  if compartido.pagado(v.id) >= v.monto then
    update public.deudas set activa = false where id = v.deuda_id and user_id = v.deudor;
  end if;
  perform set_config('plata.compartida', '', true);
  perform compartido.avisar(p.registrado_por, 'pago_confirmado');
end;
$$;

create function public.cancelar_pago_compartido(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public._exigir_cuenta_activa();
  update compartido.pagos set estado = 'cancelado', respondido_en = now()
  where id = p_id and registrado_por = auth.uid() and estado = 'pendiente';
  if not found then
    raise exception 'Ese pago ya no está pendiente' using errcode = 'P0002';
  end if;
end;
$$;

/** Deudas de la sesión con sus pagos. Nunca incluye cuentas ni el registro contable del otro. */
create function public.mis_deudas_compartidas()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_yo uuid := auth.uid();
begin
  perform public._exigir_cuenta_activa();
  return (
    select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at desc), '[]'::jsonb)
    from (
      select d.id, o.id as amigo_id, compartido.nombre_de(o.id) as amigo, d.acreedor = v_yo as me_deben,
             d.creada_por = v_yo as creada_por_mi, d.monto, d.fecha, d.fecha_esperada, d.nota, d.created_at, d.vence_en,
             case when d.estado = 'pendiente' and d.vence_en <= now() then 'vencida' else d.estado end as estado,
             d.monto - compartido.pagado(d.id) as saldo,
             case when d.anulacion_por is null then null when d.anulacion_por = v_yo then 'mia' else 'suya' end as anulacion,
             case when d.acreedor = v_yo then d.prestamo_id else d.deuda_id end as registro_id,
             (select coalesce(jsonb_agg(jsonb_build_object(
                'id', p.id, 'monto', p.monto, 'fecha', p.fecha, 'nota', p.nota, 'vence_en', p.vence_en,
                'registrado_por_mi', p.registrado_por = v_yo,
                'estado', case when p.estado = 'pendiente' and p.vence_en <= now() then 'vencido' else p.estado end)
                order by p.fecha desc, p.created_at desc), '[]'::jsonb)
              from compartido.pagos p where p.deuda_id = d.id) as pagos
      from compartido.deudas d
      join auth.users o on o.id = case when d.acreedor = v_yo then d.deudor else d.acreedor end
      where v_yo in (d.acreedor, d.deudor)
    ) x
  );
end;
$$;

-- ---------------------------------------------------------------------
-- Avisos: el servidor los toma una sola vez, con los dispositivos o, si no hay, el correo
-- ---------------------------------------------------------------------
create function public.tomar_avisos()
returns table (user_id uuid, tipo text, email text, dispositivos jsonb)
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from compartido.avisos a where a.created_at < now() - interval '30 days';
  return query
  with tomados as (
    update compartido.avisos a set enviado_en = now()
    where a.id in (select x.id from compartido.avisos x where x.enviado_en is null for update skip locked)
    returning a.user_id, a.tipo, a.created_at
  )
  select distinct t.user_id, t.tipo, case when s.lista is null then u.email::text end, coalesce(s.lista, '[]'::jsonb)
  from tomados t
  join public.usuarios_activos() ac on ac.user_id = t.user_id
  join public.parametros p on p.user_id = t.user_id and p.avisos_amigos
  join auth.users u on u.id = t.user_id
  left join lateral (
    select jsonb_agg(jsonb_build_object('id', d.id, 'endpoint', d.endpoint, 'p256dh', d.p256dh, 'auth', d.auth)) as lista
    from public.suscripciones_push d where d.user_id = t.user_id
  ) s on true
  where t.created_at > now() - interval '1 day';
end;
$$;

-- ---------------------------------------------------------------------
-- Permisos
-- ---------------------------------------------------------------------
revoke all on all functions in schema compartido from public;

revoke all on function
  public.solicitar_amistad(text, text), public.responder_amistad(uuid, boolean), public.quitar_amistad(uuid),
  public.mis_amistades(), public.admin_listar_invitaciones(), public.admin_descartar_invitacion(uuid),
  public.crear_deuda_compartida(uuid, boolean, numeric, date, date, text, uuid),
  public.responder_deuda_compartida(uuid, boolean, uuid), public.cancelar_deuda_compartida(uuid),
  public.anular_deuda_compartida(uuid, boolean),
  public.registrar_pago_compartido(uuid, numeric, date, uuid, text),
  public.responder_pago_compartido(uuid, boolean, uuid), public.cancelar_pago_compartido(uuid),
  public.mis_deudas_compartidas(), public.tomar_avisos()
  from public, anon, authenticated;

grant execute on function
  public.solicitar_amistad(text, text), public.responder_amistad(uuid, boolean), public.quitar_amistad(uuid),
  public.mis_amistades(), public.admin_listar_invitaciones(), public.admin_descartar_invitacion(uuid),
  public.crear_deuda_compartida(uuid, boolean, numeric, date, date, text, uuid),
  public.responder_deuda_compartida(uuid, boolean, uuid), public.cancelar_deuda_compartida(uuid),
  public.anular_deuda_compartida(uuid, boolean),
  public.registrar_pago_compartido(uuid, numeric, date, uuid, text),
  public.responder_pago_compartido(uuid, boolean, uuid), public.cancelar_pago_compartido(uuid),
  public.mis_deudas_compartidas()
  to authenticated;
grant execute on function public.tomar_avisos() to service_role;
