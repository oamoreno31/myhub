-- =====================================================================
-- El parche (docs/09 §5): grupos que reparten los gastos de una salida o viaje
--  · Todo vive en el esquema `compartido` (sin acceso directo). Las funciones comprueban que quien llama sea
--    integrante, y solo quien creó el grupo anula o lo cierra. Nada se borra: queda en parche_eventos.
--  · Nadie escribe en las cuentas de otro: cada quien dice de qué cuenta salió o a cuál entró.
--  · Sin doble conteo: de lo que pagas, tu parte es gasto y el resto un préstamo que haces. Lo que recibes
--    recupera ese préstamo. Lo que pagas a otro es gasto. Al cerrar, el préstamo que se saldó con consumo
--    (te debían, pero tú también debías) pasa a gasto: entrada y salida por el mismo valor en una cuenta.
-- También cierra un hueco de 20261230000400: borrar el movimiento que originó un registro compartido.
-- =====================================================================

create table compartido.parches (
  id            uuid primary key default gen_random_uuid(),
  creador       uuid references auth.users (id) on delete set null,
  nombre        text not null check (length(trim(nombre)) between 1 and 60),
  fecha_inicio  date not null,
  fecha_fin     date check (fecha_fin >= fecha_inicio),
  cerrado_en    timestamptz,
  created_at    timestamptz not null default now()
);

create table compartido.integrantes (
  id          uuid primary key default gen_random_uuid(),
  parche_id   uuid not null references compartido.parches (id) on delete cascade,
  -- null: invitado, no entra a la app. Si alguien elimina su cuenta queda como invitado con su nombre.
  user_id     uuid references auth.users (id) on delete set null,
  nombre      text not null check (length(trim(nombre)) between 1 and 60),
  orden       int generated always as identity,
  unique (parche_id, user_id)
);
create index integrantes_user_idx on compartido.integrantes (user_id);

create table compartido.parche_gastos (
  id              uuid primary key default gen_random_uuid(),
  parche_id       uuid not null references compartido.parches (id) on delete cascade,
  concepto        text not null check (length(trim(concepto)) between 1 and 80),
  monto           numeric(14,2) not null check (monto > 0),
  fecha           date not null,
  pagador         uuid not null references compartido.integrantes (id),
  registrado_por  text not null,
  -- Cómo quedó en las cuentas de quien pagó (null: invitado). Privado de esa persona.
  conta           text check (conta in ('pendiente', 'cuenta', 'sin_cuenta')),
  anulado_en      timestamptz,
  created_at      timestamptz not null default now()
);
create index parche_gastos_parche_idx on compartido.parche_gastos (parche_id);

create table compartido.gasto_partes (
  gasto_id       uuid not null references compartido.parche_gastos (id) on delete cascade,
  integrante_id  uuid not null references compartido.integrantes (id),
  monto          numeric(14,2) not null check (monto > 0),
  primary key (gasto_id, integrante_id)
);

create table compartido.parche_pagos (
  id              uuid primary key default gen_random_uuid(),
  parche_id       uuid not null references compartido.parches (id) on delete cascade,
  de              uuid not null references compartido.integrantes (id),
  a               uuid not null references compartido.integrantes (id),
  monto           numeric(14,2) not null check (monto > 0),
  fecha           date not null,
  registrado_por  uuid,
  estado          text not null default 'pendiente'
                  check (estado in ('pendiente', 'confirmado', 'rechazado', 'cancelado', 'anulado')),
  conta_de        text check (conta_de in ('pendiente', 'cuenta', 'sin_cuenta')),
  cuenta_de       uuid,
  categoria_de    uuid,
  created_at      timestamptz not null default now(),
  check (de <> a)
);
create index parche_pagos_parche_idx on compartido.parche_pagos (parche_id);

-- Registros propios que nacieron de un parche. Sin llave foránea a propósito (ver 20261230000400).
create table compartido.asientos (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null references auth.users (id) on delete cascade,
  parche_id      uuid not null references compartido.parches (id) on delete cascade,
  gasto_id       uuid references compartido.parche_gastos (id) on delete cascade,
  pago_id        uuid references compartido.parche_pagos (id) on delete cascade,
  clase          text not null check (clase in ('gasto', 'prestamo', 'recuperacion', 'ingreso', 'compensacion')),
  monto          numeric(14,2) not null,
  movimiento_id  uuid,
  prestamo_id    uuid,
  created_at     timestamptz not null default now()
);
create index asientos_parche_idx on compartido.asientos (parche_id, user_id);
create index asientos_movimiento_idx on compartido.asientos (movimiento_id);
create index asientos_prestamo_idx on compartido.asientos (prestamo_id);

create table compartido.parche_eventos (
  id          bigint generated always as identity primary key,
  parche_id   uuid not null references compartido.parches (id) on delete cascade,
  actor       text not null,
  tipo        text not null,
  datos       jsonb not null default '{}',
  motivo      text check (length(motivo) <= 200),
  created_at  timestamptz not null default now()
);
create index parche_eventos_parche_idx on compartido.parche_eventos (parche_id, id);

alter table compartido.parches        enable row level security;
alter table compartido.integrantes    enable row level security;
alter table compartido.parche_gastos  enable row level security;
alter table compartido.gasto_partes   enable row level security;
alter table compartido.parche_pagos   enable row level security;
alter table compartido.asientos       enable row level security;
alter table compartido.parche_eventos enable row level security;

alter table compartido.avisos drop constraint avisos_tipo_check;
alter table compartido.avisos add constraint avisos_tipo_check check (tipo in (
  'amistad_solicitud', 'amistad_aceptada', 'invitacion', 'deuda_por_aceptar', 'deuda_aceptada',
  'deuda_rechazada', 'pago_por_confirmar', 'pago_confirmado', 'pago_rechazado', 'anulacion_pedida', 'deuda_anulada',
  'parche_agregado', 'parche_gasto_tuyo', 'parche_pago_por_confirmar', 'parche_pago_confirmado',
  'parche_pago_rechazado', 'parche_pago_tuyo', 'parche_anulado', 'parche_cerrado'));

-- ---------------------------------------------------------------------
-- Protección de los registros propios. En un parche cerrado vuelven a ser de cada quien.
-- ---------------------------------------------------------------------
create function compartido.origen_registro(p_prestamo uuid, p_deuda uuid) returns text
language sql stable set search_path = ''
as $$
  select case
    when exists (select 1 from compartido.deudas d where d.prestamo_id = p_prestamo or d.deuda_id = p_deuda) then 'Amigos'
    when exists (select 1 from compartido.asientos s join compartido.parches x on x.id = s.parche_id
                 where s.prestamo_id = p_prestamo and x.cerrado_en is null) then 'El parche'
  end
$$;

create or replace function compartido.proteger_registro()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_prestamo uuid;
  v_deuda uuid;
  v_origen text;
begin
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
      if tg_op = 'UPDATE' and compartido.origen_registro(null, new.deuda_id) is not null then
        v_deuda := new.deuda_id;
      end if;
    end if;
  elsif tg_table_name = 'movimientos' then
    if tg_op <> 'UPDATE' or (old.monto, old.prestamo_otorgado_id) is distinct from (new.monto, new.prestamo_otorgado_id) then
      v_prestamo := case when tg_op = 'INSERT' then new.prestamo_otorgado_id else old.prestamo_otorgado_id end;
      if tg_op = 'UPDATE' and compartido.origen_registro(new.prestamo_otorgado_id, null) is not null then
        v_prestamo := new.prestamo_otorgado_id;
      end if;
    end if;
  end if;

  v_origen := compartido.origen_registro(v_prestamo, v_deuda);
  if v_origen is not null then
    raise exception 'Este registro es compartido: cámbialo desde %, con las demás personas', v_origen;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

-- Borrar o cambiar directamente el movimiento también dañaría el registro compartido (la llave es en cascada).
create function compartido.proteger_movimiento()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_origen text;
begin
  if pg_trigger_depth() > 1 or current_setting('plata.compartida', true) = 'si' then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  if old.tipo = 'prestamo_otorgado' then
    select compartido.origen_registro(p.id, null) into v_origen
    from public.prestamos_otorgados p where p.movimiento_id = old.id;
  elsif old.tipo = 'desembolso_deuda' then
    select compartido.origen_registro(null, d.id) into v_origen
    from public.deudas d where d.movimiento_desembolso_id = old.id;
  elsif old.tipo = 'pago_deuda' then
    select compartido.origen_registro(null, p.deuda_id) into v_origen
    from public.pagos_deuda p where p.movimiento_id = old.id;
  elsif exists (select 1 from compartido.asientos s join compartido.parches x on x.id = s.parche_id
                where s.movimiento_id = old.id and x.cerrado_en is null) then
    v_origen := 'El parche';
  end if;
  if v_origen is not null then
    raise exception 'Este movimiento es compartido: cámbialo desde %, con las demás personas', v_origen;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;
create trigger movimientos_04_compartido_baja before delete on public.movimientos
  for each row execute function compartido.proteger_movimiento();
create trigger movimientos_04_compartido_cambio before update on public.movimientos
  for each row when ((old.monto, old.fecha, old.cuenta_id) is distinct from (new.monto, new.fecha, new.cuenta_id))
  execute function compartido.proteger_movimiento();

-- ---------------------------------------------------------------------
-- Ayudas internas
-- ---------------------------------------------------------------------
create function compartido.nombre_integrante(p_id uuid) returns text
language sql stable set search_path = ''
as $$
  select coalesce(compartido.nombre_de(i.user_id), i.nombre) from compartido.integrantes i where i.id = p_id
$$;

create function compartido.usuario_activo(p_user uuid) returns boolean
language sql stable set search_path = ''
as $$ select exists (select 1 from public.perfiles where user_id = p_user and estado = 'activo') $$;

/** Quien creó el parche; si ya no tiene acceso a la app, el integrante activo más antiguo, para que no quede trabado. */
create function compartido.encargado(p_parche uuid) returns uuid
language sql stable set search_path = ''
as $$
  select i.user_id from compartido.integrantes i join compartido.parches x on x.id = i.parche_id
  where i.parche_id = p_parche and compartido.usuario_activo(i.user_id)
  order by i.user_id = x.creador desc nulls last, i.orden limit 1
$$;

/** Bloquea el parche (los cambios van uno a la vez) y exige que la sesión sea integrante. */
create function compartido.abrir_parche(p_parche uuid, p_solo_creador boolean default false, p_cerrado_vale boolean default false)
returns compartido.parches
language plpgsql set search_path = ''
as $$
declare
  v compartido.parches;
begin
  perform public._exigir_cuenta_activa();
  select x.* into v from compartido.parches x
  where x.id = p_parche
    and exists (select 1 from compartido.integrantes i where i.parche_id = x.id and i.user_id = auth.uid())
  for update;
  if not found then
    raise exception 'No se encontró el parche' using errcode = 'P0002';
  end if;
  if v.cerrado_en is not null and not p_cerrado_vale then
    raise exception 'El parche ya está cerrado: es de solo lectura';
  end if;
  if p_solo_creador and compartido.encargado(p_parche) is distinct from auth.uid() then
    raise exception 'Solo quien creó el parche puede hacer esto';
  end if;
  return v;
end;
$$;

create function compartido.anotar(p_parche uuid, p_tipo text, p_datos jsonb default '{}', p_motivo text default null)
returns void
language sql set search_path = ''
as $$
  insert into compartido.parche_eventos (parche_id, actor, tipo, datos, motivo)
  values (p_parche, compartido.nombre_de(auth.uid()), p_tipo, p_datos, nullif(trim(p_motivo), ''))
$$;

/** Neto por integrante: positivo = le deben; negativo = debe. Con pendientes, cuenta también lo que espera confirmación. */
create function compartido.saldos_parche(p_parche uuid, p_pendientes boolean)
returns table (integrante_id uuid, neto numeric)
language sql stable set search_path = ''
as $$
  select i.id,
    coalesce((select sum(g.monto) from compartido.parche_gastos g where g.pagador = i.id and g.anulado_en is null), 0)
    - coalesce((select sum(p.monto) from compartido.gasto_partes p join compartido.parche_gastos g on g.id = p.gasto_id
                where p.integrante_id = i.id and g.anulado_en is null), 0)
    + coalesce((select sum(case when x.de = i.id then x.monto else -x.monto end) from compartido.parche_pagos x
                where i.id in (x.de, x.a) and (x.estado = 'confirmado' or (p_pendientes and x.estado = 'pendiente'))), 0)
  from compartido.integrantes i where i.parche_id = p_parche
$$;

/** Quién confirma que un integrante recibió: él mismo o, si no entra a la app, quien creó el parche. */
create function compartido.confirmador(p_integrante uuid) returns uuid
language sql stable set search_path = ''
as $$
  select case when compartido.usuario_activo(i.user_id) then i.user_id else compartido.encargado(i.parche_id) end
  from compartido.integrantes i where i.id = p_integrante
$$;

/** Movimiento de gasto o ingreso en las cuentas de una persona, enlazado al parche. */
create function compartido.asentar_movimiento(
  p_user uuid, p_parche uuid, p_gasto uuid, p_pago uuid, p_clase text, p_monto numeric, p_fecha date,
  p_cuenta uuid, p_categoria uuid, p_prestamo uuid, p_texto text)
returns void
language plpgsql set search_path = ''
as $$
declare
  v_id uuid;
begin
  insert into public.movimientos (user_id, fecha, tipo, monto, cuenta_id, categoria_id, prestamo_otorgado_id, descripcion)
  values (p_user, compartido.fecha_contable(p_user, p_fecha),
          case p_clase when 'recuperacion' then 'recuperacion_prestamo' when 'ingreso' then 'ingreso' else 'gasto' end::public.tipo_movimiento,
          p_monto, p_cuenta, p_categoria, p_prestamo, left('Parche ' || p_texto, 200))
  returning id into v_id;
  insert into compartido.asientos (user_id, parche_id, gasto_id, pago_id, clase, monto, movimiento_id, prestamo_id)
  values (p_user, p_parche, p_gasto, p_pago, p_clase, p_monto, v_id, p_prestamo);
end;
$$;

/** Reparte una entrada entre los préstamos del parche con saldo, del más antiguo al más nuevo. Devuelve lo que sobró. */
create function compartido.asentar_recuperacion(
  p_user uuid, p_parche uuid, p_pago uuid, p_monto numeric, p_fecha date, p_cuenta uuid, p_texto text)
returns numeric
language plpgsql set search_path = ''
as $$
declare
  r record;
  v_resta numeric := p_monto;
  v_abono numeric;
begin
  for r in
    select o.id, o.monto - coalesce((select sum(m.monto) from public.movimientos m
                                     where m.prestamo_otorgado_id = o.id and m.tipo = 'recuperacion_prestamo'), 0) as saldo
    from compartido.asientos s join public.prestamos_otorgados o on o.id = s.prestamo_id and o.user_id = p_user
    where s.parche_id = p_parche and s.user_id = p_user and s.clase = 'prestamo'
    order by o.fecha, s.created_at, o.id
  loop
    v_abono := least(v_resta, r.saldo);
    continue when v_abono <= 0;
    perform compartido.asentar_movimiento(p_user, p_parche, null, p_pago, 'recuperacion', v_abono, p_fecha, p_cuenta, null, r.id, p_texto);
    v_resta := v_resta - v_abono;
  end loop;
  return v_resta;
end;
$$;

/**
 * Al cerrar: lo que le quedó debiendo el grupo y ya se saldó con consumo pasa de préstamo a gasto.
 * Entra y sale lo mismo de una cuenta, así que ningún saldo cambia. Se puede repetir sin duplicar.
 */
create function compartido.liquidar(p_parche uuid, p_user uuid)
returns void
language plpgsql set search_path = ''
as $$
declare
  v_yo uuid;
  v_nombre text;
  v_consumo numeric;
  v_hecho numeric;
  v_en_prestamos numeric;
  v_monto numeric;
  v_cuenta uuid;
  v_categoria uuid;
begin
  select i.id, x.nombre into v_yo, v_nombre from compartido.integrantes i join compartido.parches x on x.id = i.parche_id
  where i.parche_id = p_parche and i.user_id = p_user;
  -- Consumo que ya es gasto: mi parte de lo que pagué, lo que le pagué a otros y lo compensado antes.
  select coalesce(sum(p.monto), 0),
         coalesce(sum(p.monto) filter (where g.pagador = v_yo), 0)
  into v_consumo, v_hecho
  from compartido.gasto_partes p join compartido.parche_gastos g on g.id = p.gasto_id
  where p.integrante_id = v_yo and g.anulado_en is null;
  v_hecho := v_hecho
    + coalesce((select sum(monto) from compartido.parche_pagos where de = v_yo and estado = 'confirmado'), 0)
    + coalesce((select sum(monto) filter (where clase = 'compensacion') - coalesce(sum(monto) filter (where clase = 'ingreso'), 0)
                from compartido.asientos where parche_id = p_parche and user_id = p_user), 0);
  select coalesce(sum(o.monto), 0) - coalesce((
      select sum(m.monto) from public.movimientos m
      where m.tipo = 'recuperacion_prestamo' and m.prestamo_otorgado_id in (
        select s.prestamo_id from compartido.asientos s
        where s.parche_id = p_parche and s.user_id = p_user and s.clase = 'prestamo')), 0)
  into v_en_prestamos
  from compartido.asientos s join public.prestamos_otorgados o on o.id = s.prestamo_id and o.user_id = p_user
  where s.parche_id = p_parche and s.user_id = p_user and s.clase = 'prestamo';
  v_monto := least(v_en_prestamos, v_consumo - v_hecho);
  if v_monto <= 0 then
    return;
  end if;

  select m.cuenta_id into v_cuenta from compartido.asientos s join public.movimientos m on m.id = s.movimiento_id
  join public.cuentas c on c.id = m.cuenta_id and c.activa
  where s.parche_id = p_parche and s.user_id = p_user order by s.created_at desc limit 1;
  if v_cuenta is null then
    select id into v_cuenta from public.cuentas
    where user_id = p_user and activa and tipo <> 'tarjeta_credito' order by orden, created_at limit 1;
  end if;
  select m.categoria_id into v_categoria from compartido.asientos s join public.movimientos m on m.id = s.movimiento_id
  where s.parche_id = p_parche and s.user_id = p_user and s.clase = 'gasto' and m.categoria_id is not null
  order by s.created_at desc limit 1;
  if v_categoria is null then
    select id into v_categoria from public.categorias
    where user_id = p_user and tipo = 'gasto' and nombre = 'Otros gastos' and padre_id is null limit 1;
  end if;
  if v_cuenta is null or v_categoria is null then
    return;
  end if;
  perform compartido.asentar_recuperacion(p_user, p_parche, null, v_monto, compartido.hoy(), v_cuenta, v_nombre || ': cuentas claras');
  perform compartido.asentar_movimiento(p_user, p_parche, null, null, 'compensacion', v_monto, compartido.hoy(), v_cuenta,
                                        v_categoria, null, v_nombre || ': mi parte, ya compensada');
end;
$$;

/** Lo que pagué por el grupo: mi parte es gasto y lo demás, un préstamo. Sin cuenta solo se registra lo que me deben. */
create function compartido.asentar_gasto(p_gasto uuid, p_user uuid, p_cuenta uuid, p_categoria uuid)
returns void
language plpgsql set search_path = ''
as $$
declare
  g compartido.parche_gastos;
  v_nombre text;
  v_mia numeric;
  v_prestamo uuid;
  v_mov uuid;
begin
  select * into g from compartido.parche_gastos where id = p_gasto;
  select nombre into v_nombre from compartido.parches where id = g.parche_id;
  select coalesce(sum(monto), 0) into v_mia from compartido.gasto_partes where gasto_id = p_gasto and integrante_id = g.pagador;
  perform compartido.exigir_cuenta(p_cuenta, p_user, true);
  if p_cuenta is not null and v_mia > 0 and p_categoria is null then
    raise exception 'Elige la categoría de tu parte';
  end if;
  perform set_config('plata.compartida', 'si', true);
  if p_cuenta is not null and v_mia > 0 then
    perform compartido.asentar_movimiento(p_user, g.parche_id, g.id, null, 'gasto', v_mia, g.fecha, p_cuenta, p_categoria, null,
                                          v_nombre || ': ' || g.concepto);
  end if;
  if g.monto > v_mia then
    insert into public.prestamos_otorgados (user_id, deudor, monto, fecha, cuenta_origen_id)
    values (p_user, 'Parche ' || left(v_nombre, 40) || ' (' || left(g.concepto, 28) || ')', g.monto - v_mia,
            compartido.fecha_contable(p_user, g.fecha), p_cuenta)
    returning id, movimiento_id into v_prestamo, v_mov;
    insert into compartido.asientos (user_id, parche_id, gasto_id, clase, monto, movimiento_id, prestamo_id)
    values (p_user, g.parche_id, g.id, 'prestamo', g.monto - v_mia, v_mov, v_prestamo);
  end if;
  perform set_config('plata.compartida', '', true);
  update compartido.parche_gastos set conta = case when p_cuenta is null then 'sin_cuenta' else 'cuenta' end where id = p_gasto;
end;
$$;

/** Lo que le pagué a otro integrante: es mi consumo, así que es gasto. */
create function compartido.asentar_pago(p_pago uuid, p_user uuid, p_cuenta uuid, p_categoria uuid)
returns void
language plpgsql set search_path = ''
as $$
declare
  p compartido.parche_pagos;
begin
  select * into p from compartido.parche_pagos where id = p_pago;
  if p_cuenta is not null then
    perform compartido.exigir_cuenta(p_cuenta, p_user, true);
    if p_categoria is null then
      raise exception 'Elige la categoría';
    end if;
    perform set_config('plata.compartida', 'si', true);
    perform compartido.asentar_movimiento(p_user, p.parche_id, null, p.id, 'gasto', p.monto, p.fecha, p_cuenta, p_categoria, null,
      (select nombre from compartido.parches where id = p.parche_id) || ': pago a ' || compartido.nombre_integrante(p.a));
    perform set_config('plata.compartida', '', true);
  end if;
  update compartido.parche_pagos set conta_de = case when p_cuenta is null then 'sin_cuenta' else 'cuenta' end where id = p_pago;
end;
$$;

/** Lo que recibí: recupera lo que presté. Si sobra (se anuló un gasto después), entra como recuperación, no como ingreso. */
create function compartido.asentar_recibo(p_pago uuid, p_user uuid, p_cuenta uuid)
returns void
language plpgsql set search_path = ''
as $$
declare
  p compartido.parche_pagos;
  v_texto text;
  v_sobra numeric;
  v_categoria uuid;
begin
  if p_cuenta is null then
    raise exception 'Elige la cuenta a la que llegó';
  end if;
  perform compartido.exigir_cuenta(p_cuenta, p_user, true);
  select * into p from compartido.parche_pagos where id = p_pago;
  if exists (select 1 from compartido.parche_gastos g where g.pagador = p.a and g.conta = 'pendiente' and g.anulado_en is null) then
    raise exception 'Primero indica de qué cuenta salieron los gastos que pagaste en este parche';
  end if;
  v_texto := (select nombre from compartido.parches where id = p.parche_id) || ': pago de ' || compartido.nombre_integrante(p.de);
  perform set_config('plata.compartida', 'si', true);
  v_sobra := compartido.asentar_recuperacion(p_user, p.parche_id, p.id, p.monto, p.fecha, p_cuenta, v_texto);
  if v_sobra > 0 then
    select id into v_categoria from public.categorias
    where user_id = p_user and tipo = 'ingreso' and grupo = 'Recuperación' and padre_id is null
    order by es_sistema desc, orden limit 1;
    perform compartido.asentar_movimiento(p_user, p.parche_id, null, p.id, 'ingreso', v_sobra, p.fecha, p_cuenta, v_categoria, null, v_texto);
  end if;
  perform set_config('plata.compartida', '', true);
end;
$$;

/** Quita de las cuentas de todos lo que generó un gasto o un pago. */
create function compartido.deshacer_asientos(p_gasto uuid, p_pago uuid)
returns void
language plpgsql set search_path = ''
as $$
begin
  if exists (select 1 from compartido.asientos s join public.movimientos m on m.id = s.movimiento_id
             join public.periodos p on p.id = m.periodo_id
             where (s.gasto_id = p_gasto or s.pago_id = p_pago) and p.estado = 'cerrado') then
    raise exception 'No se puede anular: ya quedó en un mes cerrado de alguno de los integrantes';
  end if;
  if exists (select 1 from compartido.asientos s join public.movimientos m on m.prestamo_otorgado_id = s.prestamo_id
             where s.gasto_id = p_gasto and s.clase = 'prestamo' and m.tipo = 'recuperacion_prestamo') then
    raise exception 'Ese gasto ya se empezó a pagar: anula primero los pagos que recibió quien lo pagó';
  end if;
  perform set_config('plata.compartida', 'si', true);
  delete from public.prestamos_otorgados o using compartido.asientos s
  where s.gasto_id = p_gasto and s.clase = 'prestamo' and o.id = s.prestamo_id and o.user_id = s.user_id;
  delete from public.movimientos m using compartido.asientos s
  where (s.gasto_id = p_gasto or s.pago_id = p_pago) and m.id = s.movimiento_id and m.user_id = s.user_id;
  perform set_config('plata.compartida', '', true);
  delete from compartido.asientos where gasto_id = p_gasto or pago_id = p_pago;
end;
$$;

-- ---------------------------------------------------------------------
-- Parches e integrantes
-- ---------------------------------------------------------------------
create function public.crear_parche(p_nombre text, p_inicio date, p_fin date, p_amigos uuid[], p_invitados text[])
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_yo uuid := auth.uid();
  v_id uuid;
  v_x uuid;
  v_nombre text;
begin
  perform public._exigir_cuenta_activa();
  if (select count(*) from compartido.parches where creador = v_yo and cerrado_en is null) >= 20 then
    raise exception 'Tienes 20 parches abiertos: cierra alguno antes de crear otro';
  end if;
  insert into compartido.parches (creador, nombre, fecha_inicio, fecha_fin)
  values (v_yo, trim(p_nombre), p_inicio, p_fin) returning id into v_id;
  insert into compartido.integrantes (parche_id, user_id, nombre) values (v_id, v_yo, compartido.nombre_de(v_yo));
  perform compartido.anotar(v_id, 'creado');
  foreach v_x in array coalesce(p_amigos, '{}') loop
    perform public.agregar_integrante(v_id, v_x, null);
  end loop;
  foreach v_nombre in array coalesce(p_invitados, '{}') loop
    perform public.agregar_integrante(v_id, null, v_nombre);
  end loop;
  return v_id;
end;
$$;

/** Un amigo de quien creó el parche o, solo con el nombre, un invitado que no entra a la app. */
create function public.agregar_integrante(p_parche uuid, p_amigo uuid default null, p_nombre text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_nombre text := left(trim(p_nombre), 60);
begin
  perform compartido.abrir_parche(p_parche, true);
  if (select count(*) from compartido.integrantes where parche_id = p_parche) >= 30 then
    raise exception 'Un parche puede tener hasta 30 personas';
  end if;
  if p_amigo is not null then
    if not compartido.son_amigos(auth.uid(), p_amigo) then
      raise exception 'Primero deben ser amigos en Plata Clara';
    end if;
    v_nombre := compartido.nombre_de(p_amigo);
  elsif coalesce(v_nombre, '') = '' then
    raise exception 'Escribe el nombre';
  end if;
  if exists (select 1 from compartido.integrantes i where i.parche_id = p_parche
             and (i.user_id = p_amigo or (p_amigo is null and lower(compartido.nombre_integrante(i.id)) = lower(v_nombre)))) then
    raise exception '% ya está en el parche', v_nombre;
  end if;
  insert into compartido.integrantes (parche_id, user_id, nombre) values (p_parche, p_amigo, v_nombre);
  perform compartido.anotar(p_parche, 'integrante_agregado', jsonb_build_object('nombre', v_nombre));
  if p_amigo is not null then
    perform compartido.avisar(p_amigo, 'parche_agregado');
  end if;
end;
$$;

/** Quien creó el parche saca a alguien, o alguien se sale; solo si no aparece en ningún gasto ni pago. */
create function public.quitar_integrante(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  i compartido.integrantes;
  x compartido.parches;
  v_nombre text := compartido.nombre_integrante(p_id);
begin
  select * into i from compartido.integrantes where id = p_id;
  x := compartido.abrir_parche(i.parche_id);
  if auth.uid() is distinct from compartido.encargado(i.parche_id) and auth.uid() is distinct from i.user_id then
    raise exception 'Solo quien creó el parche puede hacer esto';
  end if;
  if i.user_id = x.creador then
    raise exception 'Quien creó el parche no puede salirse';
  end if;
  if exists (select 1 from compartido.parche_gastos where pagador = p_id)
     or exists (select 1 from compartido.gasto_partes where integrante_id = p_id)
     or exists (select 1 from compartido.parche_pagos where p_id in (de, a)) then
    raise exception '% ya aparece en gastos o pagos del parche', v_nombre;
  end if;
  perform compartido.anotar(i.parche_id, 'integrante_quitado', jsonb_build_object('nombre', v_nombre));
  delete from compartido.integrantes where id = p_id;
end;
$$;

/** Con saldos o pagos sin confirmar exige p_forzar. Cerrado queda de solo lectura. */
create function public.cerrar_parche(p_id uuid, p_forzar boolean default false)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  v_abierto boolean;
begin
  perform compartido.abrir_parche(p_id, true);
  v_abierto := exists (select 1 from compartido.saldos_parche(p_id, false) where neto <> 0)
            or exists (select 1 from compartido.parche_pagos where parche_id = p_id and estado = 'pendiente');
  if v_abierto and not p_forzar then
    raise exception 'Todavía hay cuentas sin saldar';
  end if;
  update compartido.parche_pagos set estado = 'cancelado' where parche_id = p_id and estado = 'pendiente';
  perform set_config('plata.compartida', 'si', true);
  for r in select user_id from compartido.integrantes where parche_id = p_id and user_id is not null loop
    perform compartido.liquidar(p_id, r.user_id);
    if r.user_id <> auth.uid() then
      perform compartido.avisar(r.user_id, 'parche_cerrado');
    end if;
  end loop;
  perform set_config('plata.compartida', '', true);
  update compartido.parches set cerrado_en = now() where id = p_id;
  perform compartido.anotar(p_id, case when v_abierto then 'cerrado_con_saldos' else 'cerrado' end);
end;
$$;

-- ---------------------------------------------------------------------
-- Gastos
-- ---------------------------------------------------------------------

/**
 * p_partes: [{"integrante": uuid, "monto": número}] y debe sumar exacto. p_conta solo aplica si pagué yo:
 * 'cuenta' (con p_cuenta y p_categoria), 'sin_cuenta' o 'pendiente' (lo digo después).
 */
create function public.registrar_gasto_parche(
  p_parche uuid, p_concepto text, p_monto numeric, p_fecha date, p_pagador uuid, p_partes jsonb,
  p_conta text default 'pendiente', p_cuenta uuid default null, p_categoria uuid default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_yo uuid := auth.uid();
  v_paga uuid;
  v_id uuid;
begin
  perform compartido.abrir_parche(p_parche);
  if p_fecha > compartido.hoy() then
    raise exception 'La fecha no puede ser futura';
  end if;
  select user_id into v_paga from compartido.integrantes where id = p_pagador and parche_id = p_parche;
  if not found then
    raise exception 'Elige quién pagó';
  end if;
  if exists (select 1 from jsonb_array_elements(p_partes) e
             where not exists (select 1 from compartido.integrantes i
                               where i.id = (e ->> 'integrante')::uuid and i.parche_id = p_parche)) then
    raise exception 'Elige entre quiénes se divide';
  end if;
  -- Redondeado como se guarda, para que las partes siempre sumen el gasto.
  if (select coalesce(sum((e ->> 'monto')::numeric(14,2)), 0) from jsonb_array_elements(p_partes) e) <> p_monto::numeric(14,2) then
    raise exception 'Las partes no suman el total del gasto';
  end if;
  if (select count(*) from compartido.parche_gastos where parche_id = p_parche) >= 500 then
    raise exception 'El parche llegó al máximo de 500 gastos';
  end if;
  insert into compartido.parche_gastos (parche_id, concepto, monto, fecha, pagador, registrado_por, conta)
  values (p_parche, trim(p_concepto), p_monto, p_fecha, p_pagador, compartido.nombre_de(v_yo),
          case when v_paga is not null then 'pendiente' end)
  returning id into v_id;
  insert into compartido.gasto_partes (gasto_id, integrante_id, monto)
  select v_id, (e ->> 'integrante')::uuid, (e ->> 'monto')::numeric from jsonb_array_elements(p_partes) e;
  perform compartido.anotar(p_parche, 'gasto', jsonb_build_object(
    'concepto', trim(p_concepto), 'monto', p_monto, 'de', compartido.nombre_integrante(p_pagador)));
  if v_paga = v_yo then
    if p_conta = 'cuenta' and p_cuenta is null then
      raise exception 'Elige la cuenta';
    end if;
    if p_conta in ('cuenta', 'sin_cuenta') then
      perform compartido.asentar_gasto(v_id, v_yo, case when p_conta = 'cuenta' then p_cuenta end, p_categoria);
    end if;
  elsif v_paga is not null then
    perform compartido.avisar(v_paga, 'parche_gasto_tuyo');
  end if;
  return v_id;
end;
$$;

/** Quien pagó dice de qué cuenta salió (null: ya lo registró aparte). También con el parche cerrado. */
create function public.contabilizar_gasto_parche(p_id uuid, p_cuenta uuid default null, p_categoria uuid default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_parche uuid;
  x compartido.parches;
begin
  select parche_id into v_parche from compartido.parche_gastos where id = p_id;
  x := compartido.abrir_parche(v_parche, false, true);
  if not exists (select 1 from compartido.parche_gastos g join compartido.integrantes i on i.id = g.pagador
                 where g.id = p_id and i.user_id = auth.uid() and g.conta = 'pendiente' and g.anulado_en is null) then
    raise exception 'Ese gasto no espera tu respuesta' using errcode = 'P0002';
  end if;
  perform compartido.asentar_gasto(p_id, auth.uid(), p_cuenta, p_categoria);
  if x.cerrado_en is not null then
    perform set_config('plata.compartida', 'si', true);
    perform compartido.liquidar(v_parche, auth.uid());
    perform set_config('plata.compartida', '', true);
  end if;
end;
$$;

create function public.anular_gasto_parche(p_id uuid, p_motivo text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  g compartido.parche_gastos;
  v_paga uuid;
begin
  select * into g from compartido.parche_gastos where id = p_id;
  perform compartido.abrir_parche(g.parche_id, true);
  if coalesce(trim(p_motivo), '') = '' then
    raise exception 'Escribe el motivo';
  end if;
  update compartido.parche_gastos set anulado_en = now() where id = p_id and anulado_en is null;
  if not found then
    raise exception 'Ese gasto ya estaba anulado' using errcode = 'P0002';
  end if;
  perform compartido.deshacer_asientos(p_id, null);
  perform compartido.anotar(g.parche_id, 'gasto_anulado', jsonb_build_object(
    'concepto', g.concepto, 'monto', g.monto, 'de', compartido.nombre_integrante(g.pagador)), p_motivo);
  select user_id into v_paga from compartido.integrantes where id = g.pagador;
  if v_paga is distinct from auth.uid() and v_paga is not null then
    perform compartido.avisar(v_paga, 'parche_anulado');
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- Pagos entre integrantes
-- ---------------------------------------------------------------------

/**
 * Lo registra quien paga ("ya pagué": espera confirmación), quien recibe ("me pagó": queda confirmado) o, por un
 * invitado, quien creó el parche. p_cuenta y p_categoria son de quien llama; al pagar, sin cuenta = no registrar.
 */
create function public.registrar_pago_parche(
  p_parche uuid, p_de uuid, p_a uuid, p_monto numeric, p_fecha date, p_cuenta uuid default null, p_categoria uuid default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_yo uuid := auth.uid();
  v_de uuid;
  v_a uuid;
  v_confirma uuid;
  v_max numeric;
  v_id uuid;
begin
  perform compartido.abrir_parche(p_parche);
  select user_id into v_de from compartido.integrantes where id = p_de and parche_id = p_parche;
  if not found then
    raise exception 'Elige quién paga';
  end if;
  select user_id into v_a from compartido.integrantes where id = p_a and parche_id = p_parche;
  if not found then
    raise exception 'Elige quién recibe';
  end if;
  v_confirma := compartido.confirmador(p_a);
  if v_yo is distinct from v_de and v_yo is distinct from v_confirma
     and not (v_yo = compartido.encargado(p_parche) and not compartido.usuario_activo(v_de)) then
    raise exception 'Solo pueden registrarlo quien paga o quien recibe';
  end if;
  if p_fecha > compartido.hoy() then
    raise exception 'La fecha no puede ser futura';
  end if;
  select least((select -neto from compartido.saldos_parche(p_parche, true) where integrante_id = p_de),
               (select neto from compartido.saldos_parche(p_parche, true) where integrante_id = p_a)) into v_max;
  if p_monto > v_max then
    raise exception 'El pago supera lo que falta entre los dos (contando los pagos por confirmar)';
  end if;
  if v_yo = v_de and p_cuenta is not null then
    perform compartido.exigir_cuenta(p_cuenta, v_yo, true);
    if not exists (select 1 from public.categorias where id = p_categoria and user_id = v_yo and tipo = 'gasto') then
      raise exception 'Elige la categoría';
    end if;
  end if;

  insert into compartido.parche_pagos (parche_id, de, a, monto, fecha, registrado_por, conta_de, cuenta_de, categoria_de)
  values (p_parche, p_de, p_a, p_monto, p_fecha, v_yo,
          case when v_de is null then null when v_yo = v_de and p_cuenta is null then 'sin_cuenta' else 'pendiente' end,
          case when v_yo = v_de then p_cuenta end, case when v_yo = v_de then p_categoria end)
  returning id into v_id;
  perform compartido.anotar(p_parche, 'pago', jsonb_build_object(
    'monto', p_monto, 'de', compartido.nombre_integrante(p_de), 'a', compartido.nombre_integrante(p_a)));

  if v_yo = v_confirma then
    perform compartido.confirmar_pago(v_id, case when v_yo = v_a then p_cuenta end);
    if v_de is not null and v_de <> v_yo then
      perform compartido.avisar(v_de, 'parche_pago_tuyo');
    end if;
  elsif v_confirma is not null then
    perform compartido.avisar(v_confirma, 'parche_pago_por_confirmar');
  end if;
  return v_id;
end;
$$;

create function compartido.confirmar_pago(p_pago uuid, p_cuenta uuid)
returns void
language plpgsql set search_path = ''
as $$
declare
  p compartido.parche_pagos;
  v_de uuid;
  v_a uuid;
begin
  update compartido.parche_pagos set estado = 'confirmado' where id = p_pago returning * into p;
  select user_id into v_de from compartido.integrantes where id = p.de;
  select user_id into v_a from compartido.integrantes where id = p.a;
  if v_a = auth.uid() then
    perform compartido.asentar_recibo(p_pago, v_a, p_cuenta);
  end if;
  -- Quien pagó ya había elegido su cuenta. Si dejó de servir, se le vuelve a preguntar.
  if p.cuenta_de is not null
     and exists (select 1 from public.cuentas where id = p.cuenta_de and user_id = v_de and activa and tipo <> 'tarjeta_credito')
     and exists (select 1 from public.categorias where id = p.categoria_de and user_id = v_de) then
    perform compartido.asentar_pago(p_pago, v_de, p.cuenta_de, p.categoria_de);
  end if;
end;
$$;

create function public.responder_pago_parche(p_id uuid, p_confirmar boolean, p_cuenta uuid default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  p compartido.parche_pagos;
begin
  select * into p from compartido.parche_pagos where id = p_id;
  perform compartido.abrir_parche(p.parche_id);
  select * into p from compartido.parche_pagos where id = p_id;
  if p.estado <> 'pendiente' or compartido.confirmador(p.a) is distinct from auth.uid() then
    raise exception 'Ese pago no espera tu respuesta' using errcode = 'P0002';
  end if;
  if p_confirmar then
    perform compartido.confirmar_pago(p_id, p_cuenta);
  else
    update compartido.parche_pagos set estado = 'rechazado' where id = p_id;
  end if;
  perform compartido.anotar(p.parche_id, case when p_confirmar then 'pago_confirmado' else 'pago_rechazado' end, jsonb_build_object(
    'monto', p.monto, 'de', compartido.nombre_integrante(p.de), 'a', compartido.nombre_integrante(p.a)));
  if p.registrado_por is not null and p.registrado_por <> auth.uid() then
    perform compartido.avisar(p.registrado_por, case when p_confirmar then 'parche_pago_confirmado' else 'parche_pago_rechazado' end);
  end if;
end;
$$;

/** Quien pagó dice de qué cuenta salió, cuando el pago lo registró otra persona. */
create function public.contabilizar_pago_parche(p_id uuid, p_cuenta uuid default null, p_categoria uuid default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_parche uuid;
begin
  select parche_id into v_parche from compartido.parche_pagos where id = p_id;
  perform compartido.abrir_parche(v_parche, false, true);
  if not exists (select 1 from compartido.parche_pagos x join compartido.integrantes i on i.id = x.de
                 where x.id = p_id and i.user_id = auth.uid() and x.conta_de = 'pendiente' and x.estado = 'confirmado') then
    raise exception 'Ese pago no espera tu respuesta' using errcode = 'P0002';
  end if;
  perform compartido.asentar_pago(p_id, auth.uid(), p_cuenta, p_categoria);
end;
$$;

/** Quien lo registró lo retira antes de que lo confirmen. */
create function public.cancelar_pago_parche(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  p compartido.parche_pagos;
begin
  select * into p from compartido.parche_pagos where id = p_id;
  perform compartido.abrir_parche(p.parche_id);
  update compartido.parche_pagos set estado = 'cancelado'
  where id = p_id and registrado_por = auth.uid() and estado = 'pendiente';
  if not found then
    raise exception 'Ese pago ya no está pendiente' using errcode = 'P0002';
  end if;
  perform compartido.anotar(p.parche_id, 'pago_cancelado', jsonb_build_object(
    'monto', p.monto, 'de', compartido.nombre_integrante(p.de), 'a', compartido.nombre_integrante(p.a)));
end;
$$;

create function public.anular_pago_parche(p_id uuid, p_motivo text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  p compartido.parche_pagos;
begin
  select * into p from compartido.parche_pagos where id = p_id;
  perform compartido.abrir_parche(p.parche_id, true);
  if coalesce(trim(p_motivo), '') = '' then
    raise exception 'Escribe el motivo';
  end if;
  update compartido.parche_pagos set estado = 'anulado' where id = p_id and estado in ('pendiente', 'confirmado');
  if not found then
    raise exception 'Ese pago ya no se puede anular' using errcode = 'P0002';
  end if;
  perform compartido.deshacer_asientos(null, p_id);
  perform compartido.anotar(p.parche_id, 'pago_anulado', jsonb_build_object(
    'monto', p.monto, 'de', compartido.nombre_integrante(p.de), 'a', compartido.nombre_integrante(p.a)), p_motivo);
  perform compartido.avisar(i.user_id, 'parche_anulado') from compartido.integrantes i
  where i.id in (p.de, p.a) and i.user_id is not null and i.user_id <> auth.uid();
end;
$$;

-- ---------------------------------------------------------------------
-- Lecturas
-- ---------------------------------------------------------------------

/** Lo que espera a la sesión en cada parche: pagos por confirmar y cuentas por indicar. */
create function compartido.pendientes_parche(p_parche uuid) returns int
language sql stable set search_path = ''
as $$
  select (select count(*) from compartido.parche_pagos x join compartido.parches g on g.id = x.parche_id
          where x.parche_id = p_parche and x.estado = 'pendiente' and g.cerrado_en is null and compartido.confirmador(x.a) = auth.uid())::int
       + (select count(*) from compartido.parche_gastos g join compartido.integrantes i on i.id = g.pagador
          where g.parche_id = p_parche and i.user_id = auth.uid() and g.conta = 'pendiente' and g.anulado_en is null)::int
       + (select count(*) from compartido.parche_pagos x join compartido.integrantes i on i.id = x.de
          where x.parche_id = p_parche and i.user_id = auth.uid() and x.conta_de = 'pendiente' and x.estado = 'confirmado')::int
$$;

create function public.mis_parches()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public._exigir_cuenta_activa();
  return (
    select coalesce(jsonb_agg(to_jsonb(t) order by t.cerrado, t.created_at desc), '[]'::jsonb)
    from (
      select x.id, x.nombre, x.fecha_inicio, x.fecha_fin, x.cerrado_en is not null as cerrado, x.created_at,
             (select count(*) from compartido.integrantes n where n.parche_id = x.id) as personas,
             (select coalesce(sum(g.monto), 0) from compartido.parche_gastos g where g.parche_id = x.id and g.anulado_en is null) as total,
             (select s.neto from compartido.saldos_parche(x.id, false) s where s.integrante_id = i.id) as mi_neto,
             compartido.pendientes_parche(x.id) as pendientes,
             (select coalesce(jsonb_agg(a.prestamo_id), '[]'::jsonb) from compartido.asientos a
              where a.parche_id = x.id and a.user_id = auth.uid() and a.clase = 'prestamo') as prestamos
      from compartido.parches x join compartido.integrantes i on i.parche_id = x.id and i.user_id = auth.uid()
    ) t
  );
end;
$$;

/** Todo el parche para un integrante. `mi_conta` solo llega en lo propio; nunca viajan cuentas ni usuarios. */
create function public.detalle_parche(p_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_yo uuid := auth.uid();
  v_mio uuid;
begin
  perform public._exigir_cuenta_activa();
  select id into v_mio from compartido.integrantes where parche_id = p_id and user_id = v_yo;
  if not found then
    return null;
  end if;
  return (
    select jsonb_build_object(
      'id', x.id, 'nombre', x.nombre, 'fecha_inicio', x.fecha_inicio, 'fecha_fin', x.fecha_fin,
      'cerrado', x.cerrado_en is not null, 'soy_creador', coalesce(compartido.encargado(x.id) = v_yo, false), 'yo', v_mio,
      'integrantes', (
        select jsonb_agg(jsonb_build_object(
          'id', i.id, 'nombre', compartido.nombre_integrante(i.id), 'invitado', i.user_id is null,
          'activo', compartido.usuario_activo(i.user_id),
          'creador', i.user_id is not null and i.user_id = x.creador,
          'amigo_id', case when i.user_id <> v_yo and compartido.encargado(x.id) = v_yo then i.user_id end,
          'neto', s.neto, 'neto_pendiente', t.neto) order by i.orden)
        from compartido.integrantes i
        join compartido.saldos_parche(x.id, false) s on s.integrante_id = i.id
        join compartido.saldos_parche(x.id, true) t on t.integrante_id = i.id
        where i.parche_id = x.id),
      'gastos', (
        select coalesce(jsonb_agg(jsonb_build_object(
          'id', g.id, 'concepto', g.concepto, 'monto', g.monto, 'fecha', g.fecha, 'pagador', g.pagador,
          'registrado_por', g.registrado_por, 'anulado', g.anulado_en is not null,
          'mi_conta', case when g.pagador = v_mio then g.conta end,
          'partes', (select jsonb_agg(jsonb_build_object('integrante', p.integrante_id, 'monto', p.monto) order by n.orden)
                     from compartido.gasto_partes p join compartido.integrantes n on n.id = p.integrante_id
                     where p.gasto_id = g.id)) order by g.fecha desc, g.created_at desc), '[]'::jsonb)
        from compartido.parche_gastos g where g.parche_id = x.id),
      'pagos', (
        select coalesce(jsonb_agg(jsonb_build_object(
          'id', p.id, 'de', p.de, 'a', p.a, 'monto', p.monto, 'fecha', p.fecha, 'estado', p.estado,
          'puedo_confirmar', p.estado = 'pendiente' and x.cerrado_en is null and coalesce(compartido.confirmador(p.a) = v_yo, false),
          'puedo_cancelar', p.estado = 'pendiente' and x.cerrado_en is null and coalesce(p.registrado_por = v_yo, false),
          'mi_conta', case when p.de = v_mio then p.conta_de end) order by p.fecha desc, p.created_at desc), '[]'::jsonb)
        from compartido.parche_pagos p where p.parche_id = x.id),
      'eventos', (
        select coalesce(jsonb_agg(jsonb_build_object(
          'id', e.id, 'actor', e.actor, 'tipo', e.tipo, 'datos', e.datos, 'motivo', e.motivo, 'fecha', e.created_at)
          order by e.id desc), '[]'::jsonb)
        from compartido.parche_eventos e where e.parche_id = x.id))
    from compartido.parches x where x.id = p_id
  );
end;
$$;

-- ---------------------------------------------------------------------
-- Permisos
-- ---------------------------------------------------------------------
revoke all on all functions in schema compartido from public, anon, authenticated, service_role;

do $$
declare
  f regprocedure;
begin
  for f in
    select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in (
      'crear_parche', 'agregar_integrante', 'quitar_integrante', 'cerrar_parche', 'registrar_gasto_parche',
      'contabilizar_gasto_parche', 'anular_gasto_parche', 'registrar_pago_parche', 'responder_pago_parche',
      'contabilizar_pago_parche', 'cancelar_pago_parche', 'anular_pago_parche', 'mis_parches', 'detalle_parche')
  loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end;
$$;
