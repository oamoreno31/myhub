-- =====================================================================
-- Tarjetas con deuda en dólares (docs/03 §10 y docs/09 §6).
--
--  · Cada tarjeta decide si maneja dólares (apagado: todo sigue igual que hoy).
--  · Si los maneja, lleva dos libros separados. Cada compra, extracto y pago dice a cuál pertenece.
--    El de dólares usa las mismas reglas del doc 03, con sus valores en dólares.
--  · El gasto siempre se cuenta en pesos: la compra con la TRM de su día y los otros cargos con la
--    TRM del corte. Al pagar, lo que sobre o falte frente a ese valor es diferencia en cambio y va
--    a "Costos financieros TC". Así lo gastado y lo pagado terminan iguales, sin contar dos veces.
--  · public.trm: tasa oficial (datos.gov.co). La escribe la tarea diaria; es la misma para todos.
-- =====================================================================

create table public.trm (
  vigente_desde  date primary key,
  vigente_hasta  date not null,
  valor          numeric(10,2) not null check (valor > 0),
  actualizado_en timestamptz not null default now(),
  check (vigente_hasta >= vigente_desde)
);
alter table public.trm enable row level security;
create policy lectura on public.trm for select to authenticated using (true);
revoke all on public.trm from anon, authenticated;
grant select on public.trm to authenticated;
grant select, insert, update on public.trm to service_role;

alter table public.tarjetas_credito
  add column maneja_usd boolean not null default false;

-- `monto` sigue siendo el valor en pesos (el gasto); en el libro de dólares la deuda es `monto_origen`.
-- Las compras en dólares que ya existían se quedan en el libro de pesos.
alter table public.compras_tc
  add column libro text not null default 'COP' check (libro in ('COP', 'USD')),
  add constraint compras_tc_libro_usd
    check (libro = 'COP' or (moneda = 'USD' and monto_origen is not null and monto_origen <> 0 and trm is not null));

-- Los valores del extracto van en su moneda. `otros_generados_cop` es su gasto en pesos.
alter table public.extractos_tc
  add column moneda text not null default 'COP' check (moneda in ('COP', 'USD')),
  add column trm numeric(10,2) check (trm is null or trm > 0),
  add column otros_generados_cop numeric(14,2),
  add constraint extractos_tc_trm_usd check ((moneda = 'USD') = (trm is not null)),
  drop constraint extractos_tc_tarjeta_id_fecha_corte_key,
  add constraint extractos_tc_corte_moneda_key unique (tarjeta_id, fecha_corte, moneda);

-- `monto` son los pesos que salieron de la cuenta; lo imputado va en la moneda del libro.
alter table public.pagos_tc
  add column moneda text not null default 'COP' check (moneda in ('COP', 'USD')),
  add column monto_origen numeric(14,2),
  add column trm numeric(10,2) check (trm is null or trm > 0),
  add column diferencia_cambio numeric(14,2) not null default 0,
  add constraint pagos_tc_usd check (
    (moneda = 'USD' and monto_origen is not null and monto_origen > 0 and trm is not null)
    or (moneda = 'COP' and monto_origen is null and trm is null)
  );

-- ---------------------------------------------------------------------
-- Validaciones
-- ---------------------------------------------------------------------
create or replace function public.exigir_tarjeta_usd(p_tarjeta uuid)
returns void
language plpgsql
stable
set search_path = ''
as $$
begin
  if not exists (select 1 from public.tarjetas_credito where id = p_tarjeta and maneja_usd) then
    raise exception 'Activa primero la deuda en dólares en los datos de la tarjeta';
  end if;
end;
$$;
revoke all on function public.exigir_tarjeta_usd(uuid) from public, anon;
grant execute on function public.exigir_tarjeta_usd(uuid) to authenticated, service_role;

create or replace function public.validar_tarjeta()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_tipo public.tipo_cuenta;
begin
  -- Con deuda (o saldo a favor) en dólares no se puede apagar: quedaría escondida.
  if tg_op = 'UPDATE' and old.maneja_usd and not new.maneja_usd
     and exists (select 1 from public.v_estado_tarjetas where id = new.id and deuda_usd <> 0) then
    raise exception 'La tarjeta aún tiene saldo en dólares: déjalo en cero antes de desactivarlos';
  end if;
  perform public.exigir_propietario('public.cuentas', new.cuenta_id, new.user_id, 'Cuenta');
  perform public.exigir_propietario('public.cuentas', new.cuenta_pago_default_id, new.user_id, 'Cuenta de pago');
  select tipo into v_tipo from public.cuentas where id = new.cuenta_id;
  if v_tipo <> 'tarjeta_credito' then
    raise exception 'La cuenta de una tarjeta debe ser de tipo tarjeta de crédito';
  end if;
  if new.cuenta_pago_default_id is not null then
    select tipo into v_tipo from public.cuentas where id = new.cuenta_pago_default_id;
    if v_tipo = 'tarjeta_credito' then
      raise exception 'La tarjeta no se puede pagar con otra tarjeta de crédito';
    end if;
  end if;
  return new;
end;
$$;

create or replace function public.validar_compra_tc()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_cat public.categorias%rowtype;
  v_tipo public.tipo_cuenta;
begin
  if tg_op = 'DELETE' and pg_trigger_depth() > 1 then
    return old;
  end if;
  if tg_op = 'UPDATE' and public.solo_cambia_reembolso(to_jsonb(old), to_jsonb(new)) then
    return new;
  end if;
  if tg_op in ('UPDATE', 'DELETE') then
    perform public.exigir_periodo_abierto(old.periodo_id);
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;

  new.periodo_id := public.periodo_de(new.user_id, new.fecha);
  perform public.exigir_periodo_abierto(new.periodo_id);
  perform public.exigir_propietario('public.tarjetas_credito', new.tarjeta_id, new.user_id, 'Tarjeta');
  perform public.exigir_propietario('public.categorias', new.categoria_id, new.user_id, 'Categoría');
  perform public.exigir_propietario('public.cuentas', new.cuenta_destino_id, new.user_id, 'Cuenta destino');

  new.descripcion := nullif(trim(new.descripcion), '');
  new.comercio := nullif(trim(new.comercio), '');

  if new.tipo in ('compra', 'devolucion') then
    if new.categoria_id is null then
      raise exception 'Elige la categoría de la compra';
    end if;
    select * into v_cat from public.categorias where id = new.categoria_id;
    if v_cat.tipo <> 'gasto' then
      raise exception 'La categoría "%" no es de gasto', v_cat.nombre;
    end if;
    if v_cat.requiere_descripcion and new.descripcion is null then
      raise exception 'La categoría "%" requiere una descripción', v_cat.nombre;
    end if;
    new.cuenta_destino_id := null;
  else
    new.categoria_id := null;
    new.reembolsable := false;
  end if;

  if new.tipo = 'avance' and new.cuenta_destino_id is not null then
    select tipo into v_tipo from public.cuentas where id = new.cuenta_destino_id;
    if v_tipo = 'tarjeta_credito' then
      raise exception 'El avance debe llegar a una cuenta que no sea tarjeta de crédito';
    end if;
  elsif new.tipo <> 'avance' then
    new.cuenta_destino_id := null;
  end if;

  if new.tipo in ('devolucion', 'ajuste') then
    new.num_cuotas := 1;
  end if;
  if new.tipo = 'ajuste' and new.descripcion is null then
    raise exception 'Describe el motivo del ajuste';
  end if;
  if new.moneda = 'COP' then
    new.monto_origen := null;
    new.trm := null;
    new.libro := 'COP';
  end if;
  if new.libro = 'USD' then
    if tg_op = 'INSERT' or (old.libro, old.tarjeta_id) is distinct from (new.libro, new.tarjeta_id) then
      perform public.exigir_tarjeta_usd(new.tarjeta_id);
    end if;
    if new.monto_origen is null or new.monto_origen = 0 or new.trm is null then
      raise exception 'Indica el valor en dólares y la TRM';
    end if;
    if new.tipo <> 'ajuste' and new.monto_origen < 0 then
      raise exception 'El valor en dólares debe ser positivo';
    end if;
    new.monto := round(new.monto_origen * new.trm, 2);
  end if;
  if not new.reembolsable or new.tipo <> 'compra' then
    new.reembolsado_por_id := null;
  end if;
  perform public.exigir_reembolso(new.reembolsado_por_id, new.user_id);
  return new;
end;
$$;

create or replace function public.validar_extracto_tc()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' and pg_trigger_depth() > 1 then
    return old;
  end if;
  -- Solo los datos del usuario disparan el bloqueo de mes cerrado; los campos calculados no.
  if tg_op = 'DELETE'
     or (tg_op = 'UPDATE' and (old.fecha_corte, old.fecha_limite_pago, old.pago_total_banco, old.pago_minimo_banco,
                               old.pago_alterno_banco, old.intereses, old.cuota_manejo, old.seguros, old.otros_declarados,
                               old.tarjeta_id, old.moneda, old.trm)
          is distinct from (new.fecha_corte, new.fecha_limite_pago, new.pago_total_banco, new.pago_minimo_banco,
                            new.pago_alterno_banco, new.intereses, new.cuota_manejo, new.seguros, new.otros_declarados,
                            new.tarjeta_id, new.moneda, new.trm)) then
    perform public.exigir_periodo_abierto(old.periodo_id);
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  if tg_op = 'INSERT' or old.fecha_corte is distinct from new.fecha_corte then
    new.periodo_id := public.periodo_de(new.user_id, new.fecha_corte);
    perform public.exigir_periodo_abierto(new.periodo_id);
  end if;
  perform public.exigir_propietario('public.tarjetas_credito', new.tarjeta_id, new.user_id, 'Tarjeta');
  if tg_op = 'UPDATE' and old.moneda <> new.moneda then
    raise exception 'La moneda de un extracto no se cambia: elimínalo y regístralo de nuevo';
  end if;
  if new.moneda = 'COP' then
    new.trm := null;
  else
    if tg_op = 'INSERT' or old.tarjeta_id is distinct from new.tarjeta_id then
      perform public.exigir_tarjeta_usd(new.tarjeta_id);
    end if;
    if new.trm is null then
      raise exception 'Indica la TRM del día de corte';
    end if;
  end if;
  return new;
end;
$$;

create or replace function public.sincronizar_pago_tc()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_tarjeta public.tarjetas_credito%rowtype;
  v_nombre text;
  v_categoria uuid;
  v_tipo public.tipo_cuenta;
  v_mov uuid;
  v_per uuid;
begin
  if tg_op = 'DELETE' then
    -- Un pago de un mes cerrado no se borra (salvo borrados en cascada).
    if pg_trigger_depth() <= 1 then
      select periodo_id into v_per from public.movimientos where id = old.movimiento_id;
      perform public.exigir_periodo_abierto(v_per);
    end if;
    return old;
  end if;
  -- En dólares, los pesos que salen son los dólares pagados por la TRM que cobró el banco.
  if new.moneda = 'USD' then
    if new.monto_origen is null or new.monto_origen <= 0 or new.trm is null then
      raise exception 'Indica cuántos dólares pagas y la TRM que cobró el banco';
    end if;
    new.monto := round(new.monto_origen * new.trm, 2);
  else
    new.monto_origen := null;
    new.trm := null;
  end if;
  if tg_op = 'UPDATE' and (old.fecha, old.monto, old.cuenta_origen_id, old.tarjeta_id, old.tipo_elegido, old.nota,
                           old.moneda, old.monto_origen, old.trm)
                          is not distinct from (new.fecha, new.monto, new.cuenta_origen_id, new.tarjeta_id, new.tipo_elegido, new.nota,
                                                new.moneda, new.monto_origen, new.trm) then
    return new; -- solo cambian campos calculados
  end if;
  if tg_op = 'UPDATE' then
    select periodo_id into v_per from public.movimientos where id = old.movimiento_id;
    perform public.exigir_periodo_abierto(v_per);
  end if;

  perform public.exigir_propietario('public.tarjetas_credito', new.tarjeta_id, new.user_id, 'Tarjeta');
  perform public.exigir_propietario('public.cuentas', new.cuenta_origen_id, new.user_id, 'Cuenta');
  if new.moneda = 'USD' and (tg_op = 'INSERT' or (old.moneda, old.tarjeta_id) is distinct from (new.moneda, new.tarjeta_id)) then
    perform public.exigir_tarjeta_usd(new.tarjeta_id);
  end if;
  select tipo into v_tipo from public.cuentas where id = new.cuenta_origen_id;
  if v_tipo = 'tarjeta_credito' then
    raise exception 'Una tarjeta no se paga con otra tarjeta de crédito';
  end if;
  new.nota := nullif(trim(new.nota), '');

  -- Solo cambios de datos del usuario afectan el movimiento (no los calculados).
  if tg_op = 'UPDATE' and (old.fecha, old.monto, old.cuenta_origen_id, old.tarjeta_id, old.moneda)
                          is not distinct from (new.fecha, new.monto, new.cuenta_origen_id, new.tarjeta_id, new.moneda) then
    return new;
  end if;

  select * into v_tarjeta from public.tarjetas_credito where id = new.tarjeta_id;
  select nombre into v_nombre from public.cuentas where id = v_tarjeta.cuenta_id;
  v_nombre := v_nombre || case when new.moneda = 'USD' then ' (US$)' else '' end;
  select id into v_categoria from public.categorias
  where user_id = new.user_id and es_sistema and nombre = 'Tarjetas de crédito' and padre_id is null;

  if tg_op = 'INSERT' or new.movimiento_id is null then
    insert into public.movimientos (user_id, fecha, tipo, monto, cuenta_id, cuenta_destino_id, categoria_id, descripcion)
    values (new.user_id, new.fecha, 'pago_tc', new.monto, new.cuenta_origen_id, v_tarjeta.cuenta_id, v_categoria,
            'Pago ' || v_nombre)
    returning id into v_mov;
    new.movimiento_id := v_mov;
  else
    update public.movimientos
    set fecha = new.fecha, monto = new.monto, cuenta_id = new.cuenta_origen_id, cuenta_destino_id = v_tarjeta.cuenta_id,
        descripcion = case when tg_op = 'UPDATE' and old.moneda <> new.moneda then 'Pago ' || v_nombre else descripcion end
    where id = new.movimiento_id;
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------
-- Libro mayor: el mismo recálculo, una vez por moneda (espejo de libroMayor en TypeScript)
-- ---------------------------------------------------------------------

create or replace function public.recalcular_tarjeta(p_tarjeta uuid)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_t public.tarjetas_credito%rowtype;
  v_nombre text;
  v_libro text;
  v_nombre_op text;
  v_nota_op text;
  v_cat_tc uuid;
  v_tol numeric := 1000;
  v_umbral numeric := 20000;
  v_capital numeric := 0;
  v_otros numeric := 0;
  v_capital_cop numeric := 0;  -- cuánto se ha contado como gasto, en pesos, de lo que aún se debe
  v_otros_cop numeric := 0;
  v_gen_cop numeric;
  v_baja_cop numeric;
  v_parte_cop numeric;
  v_favor_cop numeric;
  v_pagado_cop numeric;
  v_ext public.extractos_tc%rowtype;
  v_hay_ext boolean := false;
  v_pagado jsonb := '{}'::jsonb;
  v_acum numeric;
  v_tipo public.tipo_pago_tc;
  v_a_otros numeric;
  v_a_capital numeric;
  v_a_favor numeric;
  v_resto numeric;
  v_saldo numeric;
  v_gen numeric;
  v_capfact numeric;
  v_decl numeric;
  v_hay_decl boolean;
  v_dif numeric;
  v_esperado numeric;
  ev record;
  e record;
  v_periodo uuid;
  v_estado_per public.estado_periodo;
  v_op public.obligaciones_periodo%rowtype;
  p record;
begin
  select * into v_t from public.tarjetas_credito where id = p_tarjeta;
  if not found then
    return;
  end if;
  select nombre into v_nombre from public.cuentas where id = v_t.cuenta_id;
  select coalesce(umbral_conciliacion_abs, 20000) into v_umbral from public.parametros where user_id = v_t.user_id;
  v_umbral := coalesce(v_umbral, 20000);

  foreach v_libro in array array['COP', 'USD'] loop
  v_capital := 0;
  v_otros := 0;
  v_capital_cop := 0;
  v_otros_cop := 0;
  v_hay_ext := false;
  v_pagado := '{}'::jsonb;
  -- Tolerancia para clasificar pagos: $ 1.000 o US$ 0,30.
  v_tol := case when v_libro = 'USD' then 0.30 else 1000 end;

  for ev in
    select 0 as orden, c.fecha, c.created_at, c.id, c.tipo::text as tipo,
           case when v_libro = 'USD' then c.monto_origen else c.monto end as monto, c.monto as cop
    from public.compras_tc c where c.tarjeta_id = p_tarjeta and c.libro = v_libro
    union all
    select 1, x.fecha_corte, x.created_at, x.id, null, null, null
    from public.extractos_tc x where x.tarjeta_id = p_tarjeta and x.moneda = v_libro
    union all
    select 2, g.fecha, g.created_at, g.id, null, case when v_libro = 'USD' then g.monto_origen else g.monto end, g.monto
    from public.pagos_tc g where g.tarjeta_id = p_tarjeta and g.moneda = v_libro
    order by 2, 1, 3, 4
  loop
    if ev.orden = 0 then
      v_capital := v_capital + case ev.tipo when 'devolucion' then -abs(ev.monto) when 'ajuste' then ev.monto else abs(ev.monto) end;
      v_capital_cop := v_capital_cop + case ev.tipo when 'devolucion' then -abs(ev.cop) when 'ajuste' then ev.cop else abs(ev.cop) end;

    elsif ev.orden = 1 then
      select * into v_ext from public.extractos_tc where id = ev.id;
      v_saldo := v_capital + v_otros;
      v_gen := v_ext.pago_total_banco - v_saldo;
      v_gen_cop := 0;
      if v_gen > 0 then
        v_otros := v_otros + v_gen;
        v_gen_cop := round(v_gen * coalesce(v_ext.trm, 1), 2);
        v_otros_cop := v_otros_cop + v_gen_cop;
      end if;
      select coalesce(sum(q.valor), 0) into v_capfact
      from public.compras_tc c,
           lateral public.cuotas_de_compra(c.fecha, c.tipo, case when v_libro = 'USD' then c.monto_origen else c.monto end,
                                           c.num_cuotas, v_t.dia_corte) q
      where c.tarjeta_id = p_tarjeta and c.libro = v_libro and date_trunc('month', q.corte) = date_trunc('month', v_ext.fecha_corte);
      v_hay_decl := v_ext.intereses is not null or v_ext.cuota_manejo is not null
                    or v_ext.seguros is not null or v_ext.otros_declarados is not null;
      v_decl := coalesce(v_ext.intereses, 0) + coalesce(v_ext.cuota_manejo, 0)
                + coalesce(v_ext.seguros, 0) + coalesce(v_ext.otros_declarados, 0);
      v_dif := case when v_hay_decl then v_gen - v_decl end;

      update public.extractos_tc set
        saldo_sistema_al_corte = v_saldo,
        otros_generados = v_gen,
        otros_generados_cop = case when v_libro = 'USD' then v_gen_cop end,
        capital_facturado = v_capfact,
        minimo_estimado = least(greatest(v_capfact, 0), greatest(v_capital, 0)) + v_otros,
        diferencia_no_explicada = v_dif,
        alerta = case when v_gen < 0 then 'conciliacion_negativa'
                      when v_dif is not null and abs(v_dif) > case when v_libro = 'USD' then round(v_umbral / v_ext.trm, 2) else v_umbral end then 'diferencia_no_explicada' end
      where id = ev.id;

      v_hay_ext := true;
      v_pagado := jsonb_set(v_pagado, array[ev.id::text], '0'::jsonb);

    else
      v_tipo := 'otro';
      if v_hay_ext then
        v_acum := coalesce((v_pagado ->> v_ext.id::text)::numeric, 0) + ev.monto;
        v_pagado := jsonb_set(v_pagado, array[v_ext.id::text], to_jsonb(v_acum));
        v_tipo := case
          when v_acum >= v_ext.pago_total_banco - v_tol then 'total'
          when abs(v_acum - v_ext.pago_minimo_banco) <= v_tol then 'minimo'
          when v_acum > v_ext.pago_minimo_banco then 'otro'
          when v_acum >= v_ext.pago_alterno_banco - v_tol then 'alterno'
          else 'inferior_minimo' end;
      end if;
      v_a_otros := least(ev.monto, greatest(v_otros, 0));
      -- Valor en pesos con que se había contado lo que este pago cubre (promedio de lo pendiente).
      v_baja_cop := case when v_a_otros = v_otros then v_otros_cop
                         when v_a_otros > 0 then round(v_otros_cop * v_a_otros / v_otros, 2) else 0 end;
      v_otros_cop := v_otros_cop - v_baja_cop;
      v_otros := v_otros - v_a_otros;
      v_resto := ev.monto - v_a_otros;
      v_a_capital := least(v_resto, greatest(v_capital, 0));
      v_a_favor := v_resto - v_a_capital;
      v_parte_cop := case when v_a_capital = v_capital then v_capital_cop
                          when v_a_capital > 0 then round(v_capital_cop * v_a_capital / v_capital, 2) else 0 end;
      -- El saldo a favor queda guardado al precio de este pago: no genera diferencia.
      v_favor_cop := case when v_a_favor = ev.monto then ev.cop else round(ev.cop * v_a_favor / ev.monto, 2) end;
      v_capital_cop := v_capital_cop - v_parte_cop - v_favor_cop;
      v_capital := v_capital - v_a_capital - v_a_favor;

      update public.pagos_tc set
        extracto_id = case when v_hay_ext then v_ext.id end,
        tipo_calculado = v_tipo,
        imputado_otros = v_a_otros,
        imputado_capital = v_a_capital,
        saldo_a_favor = v_a_favor,
        diferencia_cambio = case when v_libro = 'USD' then ev.cop - v_favor_cop - v_baja_cop - v_parte_cop else 0 end
      where id = ev.id;
    end if;
  end loop;

  -- Estado de cada extracto según lo pagado.
  update public.extractos_tc x set
    pagado = coalesce((v_pagado ->> x.id::text)::numeric, 0),
    estado = case
      when coalesce((v_pagado ->> x.id::text)::numeric, 0) >= x.pago_total_banco - v_tol then 'pagado_total'
      when coalesce((v_pagado ->> x.id::text)::numeric, 0) > 0
           and coalesce((v_pagado ->> x.id::text)::numeric, 0) >= x.pago_minimo_banco - v_tol then 'minimo_cubierto'
      when coalesce((v_pagado ->> x.id::text)::numeric, 0) > 0
           and coalesce((v_pagado ->> x.id::text)::numeric, 0) >= x.pago_alterno_banco - v_tol then 'alterno_cubierto'
      when coalesce((v_pagado ->> x.id::text)::numeric, 0) > 0 then 'parcial'
      else 'pendiente' end::public.estado_extracto
  where x.tarjeta_id = p_tarjeta and x.moneda = v_libro;
  end loop;

  -- Obligación del mes por extracto (mes de la fecha límite; monto = pago mínimo, o lo que se
  -- pagó si el banco lo aceptó como pago mínimo alterno: ya no hay nada pendiente).
  select id into v_cat_tc from public.categorias
  where user_id = v_t.user_id and es_sistema and nombre = 'Tarjetas de crédito' and padre_id is null;

  for e in select * from public.extractos_tc where tarjeta_id = p_tarjeta loop
    v_nombre_op := 'Pago ' || v_nombre || case when e.moneda = 'USD' then ' (US$)' else '' end;
    v_nota_op := 'Total para quedar en cero: ' || case when e.moneda = 'USD' then 'US$ ' else '' end || e.pago_total_banco;
    if e.moneda = 'USD' then
      -- En pesos: lo pagado cuenta por lo que costó y lo que falta, con la TRM del extracto.
      select coalesce(sum(g.monto), 0) into v_pagado_cop from public.pagos_tc g where g.extracto_id = e.id;
      v_esperado := case
        when e.estado = 'alterno_cubierto' then v_pagado_cop
        when e.estado in ('minimo_cubierto', 'pagado_total') and e.pagado > 0
          then least(round(e.pago_minimo_banco * e.trm, 2), v_pagado_cop)
        else v_pagado_cop + round(greatest(e.pago_minimo_banco - e.pagado, 0) * e.trm, 2) end;
    else
      v_esperado := case when e.estado = 'alterno_cubierto' then e.pagado else e.pago_minimo_banco end;
    end if;
    v_periodo := public.periodo_de(v_t.user_id, e.fecha_limite_pago);
    select estado into v_estado_per from public.periodos where id = v_periodo;
    select * into v_op from public.obligaciones_periodo where extracto_id = e.id;
    if v_op.id is null then
      if v_estado_per = 'abierto' then
        insert into public.obligaciones_periodo
          (user_id, periodo_id, nombre, tipo, categoria_id, cuenta_default_id, monto_esperado, fecha_vencimiento, extracto_id, nota)
        values
          (v_t.user_id, v_periodo, v_nombre_op, 'tarjeta', v_cat_tc, v_t.cuenta_pago_default_id,
           v_esperado, e.fecha_limite_pago, e.id, v_nota_op);
      end if;
    elsif (v_op.periodo_id, v_op.monto_esperado, v_op.fecha_vencimiento, v_op.nombre)
          is distinct from (v_periodo, v_esperado, e.fecha_limite_pago, v_nombre_op)
          and v_estado_per = 'abierto'
          and (select estado from public.periodos where id = v_op.periodo_id) = 'abierto' then
      update public.obligaciones_periodo set
        periodo_id = v_periodo,
        nombre = v_nombre_op,
        monto_esperado = v_esperado,
        fecha_vencimiento = e.fecha_limite_pago,
        nota = v_nota_op
      where id = v_op.id;
    end if;
  end loop;

  -- Cada pago queda ligado a la obligación de su extracto; si esa obligación se pasó
  -- al mes siguiente al cerrar, se sigue la cadena hasta la instancia vigente.
  for p in
    select g.movimiento_id, m.obligacion_periodo_id as actual, pm.estado as estado_mov,
           (with recursive cadena as (
              select op.id, op.resolucion, 0 as n
              from public.obligaciones_periodo op where op.extracto_id = g.extracto_id
              union all
              select h.id, h.resolucion, c.n + 1
              from cadena c join public.obligaciones_periodo h on h.arrastrada_de_id = c.id
              where c.resolucion = 'arrastrada' and c.n < 24
            )
            select id from cadena where resolucion is null order by n limit 1) as destino
    from public.pagos_tc g
    join public.movimientos m on m.id = g.movimiento_id
    join public.periodos pm on pm.id = m.periodo_id
    where g.tarjeta_id = p_tarjeta
  loop
    if p.estado_mov = 'abierto' and p.actual is distinct from p.destino then
      update public.movimientos set obligacion_periodo_id = p.destino where id = p.movimiento_id;
    end if;
  end loop;
end;
$$;

drop function public.crear_tarjeta(text, text, text, numeric, smallint, smallint, numeric, numeric, uuid, text);

create or replace function public.crear_tarjeta(
  p_nombre text,
  p_franquicia text,
  p_ultimos4 text,
  p_cupo numeric,
  p_dia_corte smallint,
  p_dia_limite_pago smallint,
  p_tasa_ea_ref numeric default null,
  p_cuota_manejo_ref numeric default null,
  p_cuenta_pago_default_id uuid default null,
  p_entidad text default null,
  p_maneja_usd boolean default false
)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  v_cuenta uuid;
  v_tarjeta uuid;
begin
  insert into public.cuentas (nombre, tipo, entidad, orden)
  values (trim(p_nombre), 'tarjeta_credito', nullif(trim(p_entidad), ''), 50)
  returning id into v_cuenta;
  insert into public.tarjetas_credito
    (cuenta_id, franquicia, ultimos4, cupo, dia_corte, dia_limite_pago, tasa_ea_ref, cuota_manejo_ref, cuenta_pago_default_id,
     maneja_usd)
  values
    (v_cuenta, p_franquicia, nullif(p_ultimos4, ''), p_cupo, p_dia_corte, p_dia_limite_pago, p_tasa_ea_ref,
     p_cuota_manejo_ref, p_cuenta_pago_default_id, coalesce(p_maneja_usd, false))
  returning id into v_tarjeta;
  return v_tarjeta;
end;
$$;

revoke all on function public.crear_tarjeta(text, text, text, numeric, smallint, smallint, numeric, numeric, uuid, text, boolean) from public, anon;
grant execute on function public.crear_tarjeta(text, text, text, numeric, smallint, smallint, numeric, numeric, uuid, text, boolean) to authenticated;

-- ---------------------------------------------------------------------
-- Vistas: lo de dólares se suma en pesos; las columnas nuevas van al final
-- ---------------------------------------------------------------------

-- `capital` y `otros_pendientes` son del libro de pesos; `deuda_total` suma los dos libros,
-- con la última TRM conocida (la oficial o, si aún no hay, la última que se registró).
create or replace view public.v_estado_tarjetas with (security_invoker = true) as
select
  t.id, t.user_id, t.cuenta_id, cu.nombre, cu.entidad, t.franquicia, t.ultimos4, t.cupo,
  t.dia_corte, t.dia_limite_pago, t.tasa_ea_ref, t.cuota_manejo_ref, t.cuenta_pago_default_id, t.activa,
  l.capital,
  l.otros as otros_pendientes,
  (l.capital + l.otros + round((l.capital_usd + l.otros_usd) * coalesce(tr.valor, 0), 2))::numeric(14,2) as deuda_total,
  (coalesce(ex.costo_anio, 0) + coalesce(pg.dif_anio, 0))::numeric(14,2) as costo_financiero_anio,
  (coalesce(ex.costo_total, 0) + coalesce(pg.dif_total, 0))::numeric(14,2) as costo_financiero_total,
  coalesce(pg.pagado_anio, 0)::numeric(14,2) as pagado_anio,
  coalesce(cp.n_compras, 0)::int as n_compras,
  least(cp.primera, pg.primero) as primera_actividad,
  ue.id as ultimo_extracto_id, ue.fecha_corte as ultimo_corte, ue.fecha_limite_pago as ultima_fecha_limite,
  ue.pago_total_banco as ultimo_pago_total, ue.pago_minimo_banco as ultimo_pago_minimo,
  ue.pagado as ultimo_pagado, ue.estado as ultimo_estado, ue.alerta as ultima_alerta,
  t.maneja_usd,
  l.capital_usd,
  l.otros_usd as otros_pendientes_usd,
  (l.capital_usd + l.otros_usd)::numeric(14,2) as deuda_usd,
  tr.valor as trm,
  tr.fecha as trm_fecha,
  least(cp.primera_usd, pg.primero_usd) as primera_actividad_usd,
  uu.id as ultimo_usd_extracto_id, uu.fecha_corte as ultimo_usd_corte, uu.fecha_limite_pago as ultima_usd_fecha_limite,
  uu.pago_total_banco as ultimo_usd_pago_total, uu.pago_minimo_banco as ultimo_usd_pago_minimo,
  uu.pagado as ultimo_usd_pagado, uu.estado as ultimo_usd_estado, uu.alerta as ultima_usd_alerta
from public.tarjetas_credito t
join public.cuentas cu on cu.id = t.cuenta_id
left join lateral (
  select
    sum(z.valor) filter (where c.libro = 'COP') as capital_compras,
    sum(z.valor) filter (where c.libro = 'USD') as capital_compras_usd,
    count(*) filter (where c.tipo in ('compra', 'avance')) as n_compras,
    min(c.fecha) filter (where c.libro = 'COP') as primera,
    min(c.fecha) filter (where c.libro = 'USD') as primera_usd
  from public.compras_tc c,
  lateral (select case when c.libro = 'USD' then c.monto_origen else c.monto end as m) y,
  lateral (select case c.tipo when 'devolucion' then -abs(y.m) when 'ajuste' then y.m else abs(y.m) end as valor) z
  where c.tarjeta_id = t.id
) cp on true
left join lateral (
  select
    sum(greatest(x.otros_generados, 0)) filter (where x.moneda = 'COP') as otros,
    sum(greatest(x.otros_generados, 0)) filter (where x.moneda = 'USD') as otros_usd,
    sum(greatest(coalesce(x.otros_generados_cop, x.otros_generados), 0))
      filter (where date_trunc('year', x.fecha_corte) = date_trunc('year', now() at time zone 'America/Bogota')) as costo_anio,
    sum(greatest(coalesce(x.otros_generados_cop, x.otros_generados), 0)) as costo_total
  from public.extractos_tc x where x.tarjeta_id = t.id
) ex on true
left join lateral (
  select
    sum(g.imputado_capital + g.saldo_a_favor) filter (where g.moneda = 'COP') as a_capital,
    sum(g.imputado_capital + g.saldo_a_favor) filter (where g.moneda = 'USD') as a_capital_usd,
    sum(g.imputado_otros) filter (where g.moneda = 'COP') as a_otros,
    sum(g.imputado_otros) filter (where g.moneda = 'USD') as a_otros_usd,
    sum(g.monto) filter (where date_trunc('year', g.fecha) = date_trunc('year', now() at time zone 'America/Bogota')) as pagado_anio,
    sum(g.diferencia_cambio) filter (where date_trunc('year', g.fecha) = date_trunc('year', now() at time zone 'America/Bogota')) as dif_anio,
    sum(g.diferencia_cambio) as dif_total,
    min(g.fecha) filter (where g.moneda = 'COP') as primero,
    min(g.fecha) filter (where g.moneda = 'USD') as primero_usd
  from public.pagos_tc g where g.tarjeta_id = t.id
) pg on true
cross join lateral (
  select
    (coalesce(cp.capital_compras, 0) - coalesce(pg.a_capital, 0))::numeric(14,2) as capital,
    greatest(coalesce(ex.otros, 0) - coalesce(pg.a_otros, 0), 0)::numeric(14,2) as otros,
    (coalesce(cp.capital_compras_usd, 0) - coalesce(pg.a_capital_usd, 0))::numeric(14,2) as capital_usd,
    greatest(coalesce(ex.otros_usd, 0) - coalesce(pg.a_otros_usd, 0), 0)::numeric(14,2) as otros_usd
) l
left join lateral (
  select * from public.extractos_tc x where x.tarjeta_id = t.id and x.moneda = 'COP' order by x.fecha_corte desc limit 1
) ue on true
left join lateral (
  select * from public.extractos_tc x where x.tarjeta_id = t.id and x.moneda = 'USD' order by x.fecha_corte desc limit 1
) uu on true
left join lateral (
  select w.valor, w.fecha
  from (
    (select 0 as orden, r.valor, least(r.vigente_hasta, (now() at time zone 'America/Bogota')::date) as fecha
     from public.trm r
     where r.vigente_desde <= (now() at time zone 'America/Bogota')::date
     order by r.vigente_desde desc limit 1)
    union all
    (select 1, c.trm, c.fecha from public.compras_tc c
     where c.user_id = t.user_id and c.libro = 'USD' order by c.fecha desc limit 1)
    union all
    (select 1, x.trm, x.fecha_corte from public.extractos_tc x
     where x.user_id = t.user_id and x.moneda = 'USD' order by x.fecha_corte desc limit 1)
    union all
    (select 1, g.trm, g.fecha from public.pagos_tc g
     where g.user_id = t.user_id and g.moneda = 'USD' order by g.fecha desc limit 1)
  ) w
  order by w.orden, w.fecha desc
  limit 1
) tr on true;

create or replace view public.v_compras_tc with (security_invoker = true) as
select
  c.id, c.user_id, c.tarjeta_id, c.periodo_id, c.fecha, c.tipo, c.descripcion, c.comercio, c.categoria_id,
  c.cuenta_destino_id, c.monto, c.num_cuotas, c.moneda, c.monto_origen, c.trm, c.reembolsable, c.created_at,
  p.mes, p.estado as estado_periodo,
  cu.nombre as tarjeta_nombre, t.dia_corte,
  cat.nombre as categoria_nombre, cat.padre_id as categoria_padre_id, cp.nombre as categoria_padre_nombre,
  cd.nombre as cuenta_destino_nombre,
  public.corte_de_compra(c.fecha, t.dia_corte) as primer_corte,
  c.reembolsado_por_id,
  c.adjunto_path,
  c.origen_registro,
  c.por_revisar,
  c.libro
from public.compras_tc c
join public.tarjetas_credito t on t.id = c.tarjeta_id
join public.cuentas cu on cu.id = t.cuenta_id
join public.periodos p on p.id = c.periodo_id
left join public.categorias cat on cat.id = c.categoria_id
left join public.categorias cp on cp.id = cat.padre_id
left join public.cuentas cd on cd.id = c.cuenta_destino_id;

-- `valor` va en la moneda del libro.
create or replace view public.v_cuotas_tc with (security_invoker = true) as
select
  c.user_id, c.tarjeta_id, c.id as compra_id, c.fecha, c.descripcion, c.comercio, c.num_cuotas,
  q.numero, q.corte, q.valor,
  c.libro as moneda
from public.compras_tc c
join public.tarjetas_credito t on t.id = c.tarjeta_id,
lateral public.cuotas_de_compra(c.fecha, c.tipo, case when c.libro = 'USD' then c.monto_origen else c.monto end,
                                c.num_cuotas, t.dia_corte) q;

-- Obligaciones: `pago_total_tc` y `pago_minimo_tc` siempre en pesos; los dólares, aparte.
create or replace view public.v_obligaciones_mes with (security_invoker = true) as
select
  op.id, op.user_id, op.periodo_id, op.obligacion_id, op.nombre, op.tipo, op.es_ingreso,
  op.categoria_id, op.cuenta_default_id, op.monto_esperado, op.fecha_vencimiento,
  op.resolucion, op.motivo, op.arrastrada_de_id, op.nota, op.created_at,
  p.mes, p.estado as estado_periodo,
  c.nombre as categoria_nombre, c.icono as categoria_icono, c.color as categoria_color,
  cu.nombre as cuenta_default_nombre,
  o.es_variable, o.referencia_pago, o.frecuencia,
  coalesce(pg.pagado, 0)::numeric(14,2) as pagado,
  coalesce(pg.n_pagos, 0)::int as n_pagos,
  pg.ultimo_pago,
  (coalesce(pg.pagado, 0) > 0 and coalesce(pg.pagado, 0) >= op.monto_esperado) as pagada,
  case
    when op.resolucion is not null then 0
    else greatest(op.monto_esperado - coalesce(pg.pagado, 0), 0)
  end::numeric(14,2) as pendiente,
  op.extracto_id,
  x.tarjeta_id,
  round(x.pago_total_banco * coalesce(x.trm, 1), 2)::numeric(14,2) as pago_total_tc,
  round(x.pago_minimo_banco * coalesce(x.trm, 1), 2)::numeric(14,2) as pago_minimo_tc,
  coalesce(o.deuda_id, oa.deuda_id) as deuda_id,
  x.moneda as moneda_tc,
  x.estado::text as estado_tc,
  case when x.moneda = 'USD' then x.pago_total_banco end as pago_total_usd,
  case when x.moneda = 'USD' then x.pago_minimo_banco end as pago_minimo_usd
from public.obligaciones_periodo op
join public.periodos p on p.id = op.periodo_id
join public.categorias c on c.id = op.categoria_id
left join public.cuentas cu on cu.id = op.cuenta_default_id
left join public.obligaciones o on o.id = op.obligacion_id
left join public.extractos_tc x on x.id = op.extracto_id
-- Una obligación arrastrada al mes siguiente conserva la deuda de su origen.
left join public.obligaciones_periodo opa on opa.id = op.arrastrada_de_id
left join public.obligaciones oa on oa.id = opa.obligacion_id
left join lateral (
  select sum(m.monto) as pagado, count(*) as n_pagos, max(m.fecha) as ultimo_pago
  from public.movimientos m
  where m.obligacion_periodo_id = op.id
) pg on true;

create or replace view public.v_resumen_periodo with (security_invoker = true) as
select
  p.id as periodo_id, p.user_id, p.mes, p.estado, p.cerrado_en,
  coalesce(mv.ingresos, 0)::numeric(14,2)        as ingresos,
  coalesce(mv.recuperaciones, 0)::numeric(14,2)  as recuperaciones,
  (coalesce(mv.gastos, 0) + coalesce(tc.compras, 0) + coalesce(tc.costos, 0) + coalesce(dx.costos, 0))::numeric(14,2) as gastos,
  coalesce(mv.salidas_caja, 0)::numeric(14,2)    as salidas_caja,
  (coalesce(mv.reembolsables, 0) + coalesce(tc.reembolsables, 0))::numeric(14,2) as gastos_reembolsables,
  coalesce(mv.n_movimientos, 0)::int             as n_movimientos,
  coalesce(ob.total, 0)::int                     as obligaciones_total,
  coalesce(ob.pagadas, 0)::int                   as obligaciones_pagadas,
  coalesce(ob.pendientes, 0)::int                as obligaciones_pendientes,
  coalesce(ob.omitidas, 0)::int                  as obligaciones_omitidas,
  coalesce(ob.arrastradas, 0)::int               as obligaciones_arrastradas,
  coalesce(ob.monto_esperado, 0)::numeric(14,2)  as monto_obligaciones,
  coalesce(ob.monto_pagado, 0)::numeric(14,2)    as monto_pagado_obligaciones,
  coalesce(ob.monto_pendiente, 0)::numeric(14,2) as monto_pendiente_obligaciones,
  coalesce(ie.esperado, 0)::numeric(14,2)        as ingresos_esperados,
  coalesce(ie.recibido, 0)::numeric(14,2)        as ingresos_esperados_recibidos,
  coalesce(ie.pendiente, 0)::numeric(14,2)       as ingresos_esperados_pendientes,
  coalesce(tc.compras, 0)::numeric(14,2)         as gastos_tc,
  coalesce(tc.costos, 0)::numeric(14,2)          as costos_financieros_tc,
  coalesce(mv.pagos_tc, 0)::numeric(14,2)        as pagos_tc,
  coalesce(mv.gastos, 0)::numeric(14,2)          as gastos_cuentas,
  coalesce(dx.costos, 0)::numeric(14,2)          as costos_financieros_deudas,
  coalesce(dx.capital, 0)::numeric(14,2)         as abonos_capital_deudas,
  coalesce(mv.pagos_deuda, 0)::numeric(14,2)     as pagos_deuda,
  coalesce(mv.aportes, 0)::numeric(14,2)         as aportes,
  coalesce(mv.prestamos, 0)::numeric(14,2)       as prestamos_otorgados,
  coalesce(mv.desembolsos, 0)::numeric(14,2)     as desembolsos,
  coalesce(mv.reembolsos, 0)::numeric(14,2)      as reembolsos
from public.periodos p
left join lateral (
  select
    sum(m.monto) filter (where m.tipo = 'ingreso' and not coalesce(c.grupo = 'Recuperación', false)) as ingresos,
    sum(m.monto) filter (where m.tipo in ('ingreso', 'recuperacion_prestamo') and coalesce(c.grupo = 'Recuperación', false)
                            or m.tipo = 'recuperacion_prestamo') as recuperaciones,
    sum(m.monto) filter (where m.tipo = 'gasto') as gastos,
    sum(m.monto) filter (where m.tipo in ('gasto', 'pago_tc', 'pago_deuda', 'aporte', 'prestamo_otorgado')) as salidas_caja,
    sum(m.monto) filter (where m.tipo = 'gasto' and m.reembolsable) as reembolsables,
    sum(m.monto) filter (where m.tipo = 'pago_tc') as pagos_tc,
    sum(m.monto) filter (where m.tipo = 'pago_deuda') as pagos_deuda,
    sum(m.monto) filter (where m.tipo = 'aporte') as aportes,
    sum(m.monto) filter (where m.tipo = 'prestamo_otorgado') as prestamos,
    sum(m.monto) filter (where m.tipo = 'desembolso_deuda') as desembolsos,
    sum(m.monto) filter (where m.tipo = 'reembolso_devtopia') as reembolsos,
    count(*) as n_movimientos
  from public.movimientos m
  left join public.categorias c on c.id = m.categoria_id
  where m.periodo_id = p.id
) mv on true
left join lateral (
  select
    (select sum(case c.tipo when 'devolucion' then -c.monto else c.monto end)
       from public.compras_tc c where c.periodo_id = p.id and c.tipo in ('compra', 'devolucion')) as compras,
    (select sum(case c.tipo when 'devolucion' then -c.monto else c.monto end)
       from public.compras_tc c where c.periodo_id = p.id and c.tipo in ('compra', 'devolucion') and c.reembolsable) as reembolsables,
    coalesce((select sum(greatest(coalesce(x.otros_generados_cop, x.otros_generados), 0))
       from public.extractos_tc x where x.periodo_id = p.id), 0)
    + coalesce((select sum(g.diferencia_cambio)
       from public.pagos_tc g join public.movimientos m on m.id = g.movimiento_id where m.periodo_id = p.id), 0) as costos
) tc on true
left join lateral (
  select sum(pd.a_intereses + pd.a_seguros) as costos, sum(pd.a_capital) as capital
  from public.pagos_deuda pd
  join public.movimientos m on m.id = pd.movimiento_id
  where m.periodo_id = p.id
) dx on true
left join lateral (
  select
    count(*) filter (where resolucion is distinct from 'arrastrada') as total,
    count(*) filter (where pagada) as pagadas,
    count(*) filter (where resolucion is null and not pagada) as pendientes,
    count(*) filter (where resolucion = 'omitida') as omitidas,
    count(*) filter (where resolucion = 'arrastrada') as arrastradas,
    sum(monto_esperado) filter (where resolucion is null) as monto_esperado,
    sum(pagado) as monto_pagado,
    sum(pendiente) as monto_pendiente
  from public.v_obligaciones_mes v
  where v.periodo_id = p.id and not v.es_ingreso
) ob on true
left join lateral (
  select
    sum(monto_esperado) filter (where resolucion is null) as esperado,
    sum(pagado) as recibido,
    sum(pendiente) as pendiente
  from public.v_obligaciones_mes v
  where v.periodo_id = p.id and v.es_ingreso
) ie on true;

create or replace view public.v_gasto_categoria_mes with (security_invoker = true) as
with gastos as (
  select m.user_id, m.periodo_id, m.categoria_id, m.monto
  from public.movimientos m where m.tipo = 'gasto'
  union all
  select c.user_id, c.periodo_id, c.categoria_id, case c.tipo when 'devolucion' then -c.monto else c.monto end
  from public.compras_tc c where c.tipo in ('compra', 'devolucion')
  union all
  select x.user_id, x.periodo_id, cat.id, coalesce(x.otros_generados_cop, x.otros_generados)
  from public.extractos_tc x
  join public.categorias cat on cat.user_id = x.user_id and cat.es_sistema and cat.nombre = 'Costos financieros TC'
  where x.otros_generados > 0
  union all
  -- Diferencia en cambio de los pagos en dólares: a favor resta.
  select g.user_id, m.periodo_id, cat.id, g.diferencia_cambio
  from public.pagos_tc g
  join public.movimientos m on m.id = g.movimiento_id
  join public.categorias cat on cat.user_id = g.user_id and cat.es_sistema and cat.nombre = 'Costos financieros TC'
  where g.diferencia_cambio <> 0
  union all
  select pd.user_id, m.periodo_id, cat.id, pd.a_intereses + pd.a_seguros
  from public.pagos_deuda pd
  join public.movimientos m on m.id = pd.movimiento_id
  join public.categorias cat on cat.user_id = pd.user_id and cat.es_sistema and cat.nombre = 'Intereses de préstamos'
  where pd.a_intereses + pd.a_seguros > 0
)
select
  g.user_id, g.periodo_id, p.mes,
  c.id as categoria_id, c.nombre as categoria_nombre, c.color, c.icono, c.bolsa, c.es_fija,
  cp.id as padre_id, cp.nombre as padre_nombre, coalesce(cp.grupo, c.grupo) as grupo,
  sum(g.monto)::numeric(14,2) as total,
  count(*)::int as n_movimientos
from gastos g
join public.periodos p on p.id = g.periodo_id
join public.categorias c on c.id = g.categoria_id
left join public.categorias cp on cp.id = c.padre_id
group by g.user_id, g.periodo_id, p.mes, c.id, cp.id;

create or replace view public.v_consumo_mes with (security_invoker = true) as
with filas as (
  select m.user_id, m.periodo_id, m.categoria_id, 'cuenta'::text as origen, m.reembolsable, m.monto
  from public.movimientos m
  where m.tipo = 'gasto'
  union all
  select c.user_id, c.periodo_id, c.categoria_id, 'tarjeta',
         c.reembolsable, case c.tipo when 'devolucion' then -c.monto else c.monto end
  from public.compras_tc c
  where c.tipo in ('compra', 'devolucion')
  union all
  select x.user_id, x.periodo_id, cat.id, 'cargos_tarjeta', false, coalesce(x.otros_generados_cop, x.otros_generados)
  from public.extractos_tc x
  join public.categorias cat on cat.user_id = x.user_id and cat.es_sistema and cat.nombre = 'Costos financieros TC'
  where x.otros_generados > 0
  union all
  -- Diferencia en cambio de los pagos en dólares: a favor resta.
  select g.user_id, m.periodo_id, cat.id, 'cargos_tarjeta', false, g.diferencia_cambio
  from public.pagos_tc g
  join public.movimientos m on m.id = g.movimiento_id
  join public.categorias cat on cat.user_id = g.user_id and cat.es_sistema and cat.nombre = 'Costos financieros TC'
  where g.diferencia_cambio <> 0
  union all
  select pd.user_id, m.periodo_id, cat.id, 'intereses_prestamos', false, pd.a_intereses + pd.a_seguros
  from public.pagos_deuda pd
  join public.movimientos m on m.id = pd.movimiento_id
  join public.categorias cat on cat.user_id = pd.user_id and cat.es_sistema and cat.nombre = 'Intereses de préstamos'
  where pd.a_intereses + pd.a_seguros > 0
)
select
  f.user_id, f.periodo_id, p.mes, p.estado as estado_periodo,
  c.id as categoria_id, c.nombre as categoria_nombre, c.padre_id, cp.nombre as padre_nombre,
  coalesce(c.padre_id, c.id) as raiz_id,
  coalesce(cp.grupo, c.grupo) as grupo,
  c.bolsa, (c.es_fija or coalesce(cp.es_fija, false)) as es_fija,
  f.origen, f.reembolsable,
  sum(f.monto)::numeric(14,2) as total,
  count(*)::int as n
from filas f
join public.periodos p on p.id = f.periodo_id
join public.categorias c on c.id = f.categoria_id
left join public.categorias cp on cp.id = c.padre_id
group by f.user_id, f.periodo_id, p.mes, p.estado, c.id, cp.id, f.origen, f.reembolsable;

-- Salud: la forma de pago de un extracto en dólares se mide con su propia tolerancia.
create or replace function public.insumos_salud(p_periodo uuid)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  with p as (
    select id, user_id, mes from public.periodos where id = p_periodo
  ),
  hoy as (
    select (now() at time zone 'America/Bogota')::date as d
  ),
  r as (
    select r.* from public.v_resumen_periodo r join p on p.id = r.periodo_id
  ),
  consumo as (
    select
      coalesce(sum(c.total) filter (where not c.reembolsable and c.bolsa <> 'ahorro_deuda'), 0) as gasto_personal,
      coalesce(sum(c.total) filter (where not c.reembolsable and c.bolsa = 'ahorro_deuda'), 0) as ahorro_registrado,
      coalesce(sum(c.total) filter (
        where c.categoria_nombre in ('Costos financieros TC', 'Intereses de préstamos')
      ), 0) as costo_financiero
    from public.v_consumo_mes c join p on p.id = c.periodo_id
  ),
  -- Gasto esencial (bolsa "necesidad") promedio de los 3 meses anteriores con datos;
  -- si aún no hay meses anteriores, el del mismo mes.
  esencial_prev as (
    select c.mes, sum(c.total) as total
    from public.v_consumo_mes c, p
    where c.user_id = p.user_id and c.mes < p.mes and c.mes >= (p.mes - interval '3 months')::date
      and c.bolsa = 'necesidad' and not c.reembolsable
    group by c.mes
  ),
  esencial as (
    select coalesce(
      (select avg(total) from esencial_prev),
      (select sum(c.total) from public.v_consumo_mes c join p on p.id = c.periodo_id
        where c.bolsa = 'necesidad' and not c.reembolsable),
      0
    ) as gasto_esencial
  ),
  oblig as (
    select
      o.*,
      coalesce(d.aporte_mensual, 0) as aporte
    from public.v_obligaciones_mes o
    join p on p.id = o.periodo_id
    left join public.deudas d on d.id = o.deuda_id
    where not coalesce(o.es_ingreso, false)
  ),
  obligaciones as (
    select
      -- Carga de deuda: mínimos de tarjetas + cuotas de préstamos (sin el aporte social de la cooperativa).
      coalesce(sum(case
        when o.tarjeta_id is not null then o.monto_esperado
        when o.deuda_id is not null then greatest(o.monto_esperado - o.aporte, 0)
      end) filter (where o.arrastrada_de_id is null), 0) as pagos_deuda,
      -- Gastos fijos: todo lo comprometido del mes, sin ahorro ni aportes.
      coalesce(sum(greatest(o.monto_esperado - o.aporte, 0))
        filter (where o.arrastrada_de_id is null and o.tipo <> 'ahorro'), 0) as obligaciones_fijas,
      -- Puntualidad: solo lo que ya venció o ya se pagó; lo omitido o pasado al mes siguiente no cuenta.
      count(*) filter (where o.resolucion is null and (o.pagada or o.fecha_vencimiento < (select d from hoy))) as evaluables,
      count(*) filter (where o.resolucion is null and o.pagada and o.ultimo_pago <= o.fecha_vencimiento) as a_tiempo
    from oblig o
  ),
  -- Forma de pago de las tarjetas: extractos cuya fecha límite cae en el mes (y ya venció o ya se pagó total).
  extractos as (
    select
      count(*) filter (where x.pagado >= x.pago_total_banco) as tc_total,
      count(*) filter (where x.pagado < x.pago_total_banco and x.pagado > x.pago_minimo_banco + case when x.moneda = 'USD' then 0.30 else 1000 end) as tc_otro,
      count(*) filter (where x.pagado < x.pago_total_banco and x.pagado <= x.pago_minimo_banco + case when x.moneda = 'USD' then 0.30 else 1000 end) as tc_minimo
    from public.extractos_tc x, p
    where x.user_id = p.user_id
      and x.fecha_limite_pago >= p.mes and x.fecha_limite_pago < (p.mes + interval '1 month')::date
      and x.pago_total_banco > 0
      and (x.pagado >= x.pago_total_banco or x.fecha_limite_pago < (select d from hoy))
  ),
  tarjetas as (
    select coalesce(sum(greatest(t.deuda_total, 0)), 0) as deuda_tc, coalesce(sum(t.cupo), 0) as cupo_tc
    from public.v_estado_tarjetas t, p
    where t.user_id = p.user_id and t.activa
  ),
  liquido as (
    select coalesce(sum(s.saldo), 0) as ahorro_liquido
    from public.v_saldos_cuentas s, p
    where s.user_id = p.user_id and s.activa
      and s.tipo in ('ahorros', 'corriente', 'efectivo', 'billetera', 'inversion')
  )
  select jsonb_build_object(
    'version', 1,
    'ingresos', coalesce((select ingresos from r), 0),
    'gasto_personal', consumo.gasto_personal,
    'ahorro_registrado', consumo.ahorro_registrado,
    'costo_financiero', consumo.costo_financiero,
    'pagos_deuda', obligaciones.pagos_deuda,
    'obligaciones_fijas', obligaciones.obligaciones_fijas,
    'oblig_evaluables', obligaciones.evaluables,
    'oblig_a_tiempo', obligaciones.a_tiempo,
    'tc_total', extractos.tc_total,
    'tc_otro', extractos.tc_otro,
    'tc_minimo', extractos.tc_minimo,
    'deuda_tc', tarjetas.deuda_tc,
    'cupo_tc', tarjetas.cupo_tc,
    'ahorro_liquido', liquido.ahorro_liquido,
    'gasto_esencial', round(esencial.gasto_esencial, 2),
    'calculado_en', (select d from hoy)
  )
  from p, consumo, obligaciones, extractos, tarjetas, liquido, esencial;
$$;
