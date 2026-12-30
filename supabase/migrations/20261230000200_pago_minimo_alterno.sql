-- =====================================================================
-- Pago mínimo alterno (docs/03 §5 y docs/09 §2): algunos bancos aceptan menos que el mínimo sin
-- mora y difieren el saldo. Es un dato opcional del extracto; sin él, todo sigue igual.
-- La imputación (otros cargos y luego capital) no cambia.
-- =====================================================================
alter type public.tipo_pago_tc add value if not exists 'alterno';
alter type public.estado_extracto add value if not exists 'alterno_cubierto';

alter table public.extractos_tc
  add column pago_alterno_banco numeric(14,2),
  add constraint extractos_tc_pago_alterno_menor
    check (pago_alterno_banco is null or (pago_alterno_banco > 0 and pago_alterno_banco < pago_minimo_banco));

-- El pago alterno también es un dato del usuario: no se cambia con el mes cerrado.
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
                               old.tarjeta_id)
          is distinct from (new.fecha_corte, new.fecha_limite_pago, new.pago_total_banco, new.pago_minimo_banco,
                            new.pago_alterno_banco, new.intereses, new.cuota_manejo, new.seguros, new.otros_declarados,
                            new.tarjeta_id)) then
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
  return new;
end;
$$;

-- Mismo recálculo de siempre más la clasificación `alterno` (espejo de libroMayor en TypeScript).
create or replace function public.recalcular_tarjeta(p_tarjeta uuid)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_t public.tarjetas_credito%rowtype;
  v_nombre text;
  v_cat_tc uuid;
  v_tol numeric := 1000;
  v_umbral numeric := 20000;
  v_capital numeric := 0;
  v_otros numeric := 0;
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

  for ev in
    select 0 as orden, c.fecha, c.created_at, c.id, c.tipo::text as tipo, c.monto,
           null::numeric as total, null::numeric as minimo
    from public.compras_tc c where c.tarjeta_id = p_tarjeta
    union all
    select 1, x.fecha_corte, x.created_at, x.id, null, null, x.pago_total_banco, x.pago_minimo_banco
    from public.extractos_tc x where x.tarjeta_id = p_tarjeta
    union all
    select 2, g.fecha, g.created_at, g.id, null, g.monto, null, null
    from public.pagos_tc g where g.tarjeta_id = p_tarjeta
    order by 2, 1, 3, 4
  loop
    if ev.orden = 0 then
      v_capital := v_capital + case ev.tipo when 'devolucion' then -abs(ev.monto) when 'ajuste' then ev.monto else abs(ev.monto) end;

    elsif ev.orden = 1 then
      select * into v_ext from public.extractos_tc where id = ev.id;
      v_saldo := v_capital + v_otros;
      v_gen := v_ext.pago_total_banco - v_saldo;
      if v_gen > 0 then
        v_otros := v_otros + v_gen;
      end if;
      select coalesce(sum(q.valor), 0) into v_capfact
      from public.compras_tc c,
           lateral public.cuotas_de_compra(c.fecha, c.tipo, c.monto, c.num_cuotas, v_t.dia_corte) q
      where c.tarjeta_id = p_tarjeta and date_trunc('month', q.corte) = date_trunc('month', v_ext.fecha_corte);
      v_hay_decl := v_ext.intereses is not null or v_ext.cuota_manejo is not null
                    or v_ext.seguros is not null or v_ext.otros_declarados is not null;
      v_decl := coalesce(v_ext.intereses, 0) + coalesce(v_ext.cuota_manejo, 0)
                + coalesce(v_ext.seguros, 0) + coalesce(v_ext.otros_declarados, 0);
      v_dif := case when v_hay_decl then v_gen - v_decl end;

      update public.extractos_tc set
        saldo_sistema_al_corte = v_saldo,
        otros_generados = v_gen,
        capital_facturado = v_capfact,
        minimo_estimado = least(greatest(v_capfact, 0), greatest(v_capital, 0)) + v_otros,
        diferencia_no_explicada = v_dif,
        alerta = case when v_gen < 0 then 'conciliacion_negativa'
                      when v_dif is not null and abs(v_dif) > v_umbral then 'diferencia_no_explicada' end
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
      v_otros := v_otros - v_a_otros;
      v_resto := ev.monto - v_a_otros;
      v_a_capital := least(v_resto, greatest(v_capital, 0));
      v_a_favor := v_resto - v_a_capital;
      v_capital := v_capital - v_a_capital - v_a_favor;

      update public.pagos_tc set
        extracto_id = case when v_hay_ext then v_ext.id end,
        tipo_calculado = v_tipo,
        imputado_otros = v_a_otros,
        imputado_capital = v_a_capital,
        saldo_a_favor = v_a_favor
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
  where x.tarjeta_id = p_tarjeta;

  -- Obligación del mes por extracto (mes de la fecha límite; monto = pago mínimo, o lo que se
  -- pagó si el banco lo aceptó como pago mínimo alterno: ya no hay nada pendiente).
  select id into v_cat_tc from public.categorias
  where user_id = v_t.user_id and es_sistema and nombre = 'Tarjetas de crédito' and padre_id is null;

  for e in select * from public.extractos_tc where tarjeta_id = p_tarjeta loop
    v_esperado := case when e.estado = 'alterno_cubierto' then e.pagado else e.pago_minimo_banco end;
    v_periodo := public.periodo_de(v_t.user_id, e.fecha_limite_pago);
    select estado into v_estado_per from public.periodos where id = v_periodo;
    select * into v_op from public.obligaciones_periodo where extracto_id = e.id;
    if v_op.id is null then
      if v_estado_per = 'abierto' then
        insert into public.obligaciones_periodo
          (user_id, periodo_id, nombre, tipo, categoria_id, cuenta_default_id, monto_esperado, fecha_vencimiento, extracto_id, nota)
        values
          (v_t.user_id, v_periodo, 'Pago ' || v_nombre, 'tarjeta', v_cat_tc, v_t.cuenta_pago_default_id,
           v_esperado, e.fecha_limite_pago, e.id, 'Total para quedar en cero: ' || e.pago_total_banco);
      end if;
    elsif (v_op.periodo_id, v_op.monto_esperado, v_op.fecha_vencimiento, v_op.nombre)
          is distinct from (v_periodo, v_esperado, e.fecha_limite_pago, 'Pago ' || v_nombre)
          and v_estado_per = 'abierto'
          and (select estado from public.periodos where id = v_op.periodo_id) = 'abierto' then
      update public.obligaciones_periodo set
        periodo_id = v_periodo,
        nombre = 'Pago ' || v_nombre,
        monto_esperado = v_esperado,
        fecha_vencimiento = e.fecha_limite_pago,
        nota = 'Total para quedar en cero: ' || e.pago_total_banco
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
