-- =====================================================================
-- Notificaciones push (docs/09 §3): un registro por dispositivo y una preferencia para el aviso
-- de las 9 a. m. El servidor hace una petición a la dirección que entrega el navegador, así que
-- solo se aceptan las de los servicios de push conocidos (espejo de esEndpointPush en TypeScript).
-- =====================================================================
alter table public.parametros add column recordatorios_push boolean not null default true;

create table public.suscripciones_push (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  endpoint    text not null unique
              check (length(endpoint) <= 1000 and endpoint ~ '^https://(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|([a-z0-9-]+\.)+push\.apple\.com|([a-z0-9-]+\.)+notify\.windows\.com)/'),
  p256dh      text not null check (p256dh ~ '^[A-Za-z0-9_-]{80,100}$'),
  auth        text not null check (auth ~ '^[A-Za-z0-9_-]{16,40}$'),
  nombre      text not null check (length(trim(nombre)) between 1 and 60),
  created_at  timestamptz not null default now()
);

create index suscripciones_push_user_idx on public.suscripciones_push (user_id);

alter table public.suscripciones_push enable row level security;
create policy propietario on public.suscripciones_push
  for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy cuenta_activa on public.suscripciones_push
  as restrictive for all to authenticated
  using ((select public.cuenta_activa())) with check ((select public.cuenta_activa()));

-- Se registra solo con la función; el usuario puede ver y quitar sus dispositivos.
revoke all on public.suscripciones_push from anon, authenticated;
grant select, delete on public.suscripciones_push to authenticated;
grant select, delete on public.suscripciones_push to service_role;

/**
 * Registra el dispositivo para quien tiene la sesión. Si antes lo usaba otra persona (celular
 * compartido), deja de ser suyo: así nadie recibe avisos ajenos. Conserva los 10 más recientes.
 */
create or replace function public.registrar_dispositivo_push(p_endpoint text, p_p256dh text, p_auth text, p_nombre text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  perform public._exigir_cuenta_activa();
  delete from public.suscripciones_push where endpoint = p_endpoint;
  insert into public.suscripciones_push (user_id, endpoint, p256dh, auth, nombre)
  values (auth.uid(), p_endpoint, p_p256dh, p_auth, p_nombre)
  returning id into v_id;
  delete from public.suscripciones_push s
  where s.user_id = auth.uid()
    and s.id <> v_id
    and s.id not in (
      select x.id from public.suscripciones_push x
      where x.user_id = auth.uid() and x.id <> v_id
      order by x.created_at desc, x.id
      limit 9
    );
  return v_id;
end;
$$;

revoke all on function public.registrar_dispositivo_push(text, text, text, text) from public, anon;
grant execute on function public.registrar_dispositivo_push(text, text, text, text) to authenticated;

/** Quién recibe el aviso de hoy: mismas reglas que el correo, sin nombres ni montos. */
create or replace function public.recordatorios_push_hoy(p_hoy date)
returns table (user_id uuid, vencen integer, dispositivos jsonb)
language sql
stable
security definer
set search_path = ''
as $$
  select
    p.user_id,
    o.n,
    (select jsonb_agg(jsonb_build_object('id', s.id, 'endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth))
     from public.suscripciones_push s where s.user_id = p.user_id)
  from public.usuarios_activos() a
  join public.parametros p on p.user_id = a.user_id
  cross join lateral (
    select count(*)::int as n
    from public.v_obligaciones_mes v
    where v.user_id = p.user_id
      and not coalesce(v.es_ingreso, false)
      and v.resolucion is null
      and not v.pagada
      and v.estado_periodo = 'abierto'
      and v.fecha_vencimiento = p_hoy
  ) o
  where p.recordatorios_push
    and o.n > 0
    and exists (select 1 from public.suscripciones_push s where s.user_id = p.user_id);
$$;

revoke all on function public.recordatorios_push_hoy(date) from public, anon, authenticated;
grant execute on function public.recordatorios_push_hoy(date) to service_role;
