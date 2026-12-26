-- =====================================================================
-- Ajustes de usuarios (docs/07):
-- 1. La categoría de Devtopia solo se crea para el superadmin y se quita a los demás.
-- 2. El correo de recordatorios avisa solo de lo que vence ese mismo día.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Datos iniciales: igual que antes, sin Devtopia para los usuarios normales
-- ---------------------------------------------------------------------
create or replace function public.inicializar_usuario(p_user uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_otros uuid;
  v_superadmin boolean := exists (
    select 1 from public.perfiles where user_id = p_user and rol = 'superadmin'
  );
begin
  insert into public.parametros (user_id) values (p_user)
  on conflict (user_id) do nothing;

  insert into public.cuentas (user_id, nombre, tipo, orden)
  values (p_user, 'Efectivo', 'efectivo', 0)
  on conflict (user_id, nombre) do nothing;

  -- Categorías de nivel 1
  insert into public.categorias
    (user_id, tipo, grupo, nombre, icono, color, bolsa, es_fija, requiere_descripcion, es_sistema, orden)
  select p_user, c.tipo::public.tipo_categoria, c.grupo, c.nombre, c.icono, c.color,
         c.bolsa::public.bolsa_503020, c.es_fija, c.req, c.sis, c.orden
  from (values
    -- INGRESOS
    ('ingreso','Laborales',          'Sueldo / honorarios',       'briefcase',      '#1F5A45','no_aplica',   true,  false, false, 10),
    ('ingreso','Laborales',          'Otros laborales',           'award',          '#1F5A45','no_aplica',   false, false, false, 11),
    ('ingreso','Recuperación',       'Recuperación de préstamos', 'hand-coins',     '#1D4E89','no_aplica',   false, false, true,  20),
    ('ingreso','Otros ingresos',     'Freelance / proyectos',     'laptop',         '#6B8F3A','no_aplica',   false, false, false, 30),
    ('ingreso','Otros ingresos',     'Rendimientos',              'trending-up',    '#6B8F3A','no_aplica',   false, false, false, 31),
    ('ingreso','Otros ingresos',     'Ventas',                    'tag',            '#6B8F3A','no_aplica',   false, false, false, 32),
    ('ingreso','Otros ingresos',     'Devoluciones',              'rotate-ccw',     '#6B8F3A','no_aplica',   false, false, false, 33),
    ('ingreso','Otros ingresos',     'Regalos',                   'gift',           '#6B8F3A','no_aplica',   false, false, false, 34),
    ('ingreso','Otros ingresos',     'Otros ingresos',            'plus-circle',    '#6B8F3A','no_aplica',   false, true,  false, 35),
    -- GASTOS
    ('gasto',  'Vivienda',           'Arriendo',                  'home',           '#1F5A45','necesidad',   true,  false, false, 100),
    ('gasto',  'Servicios públicos', 'Energía (luz)',             'zap',            '#3A6EA5','necesidad',   false, false, false, 110),
    ('gasto',  'Servicios públicos', 'Agua',                      'droplet',        '#3A6EA5','necesidad',   false, false, false, 111),
    ('gasto',  'Servicios públicos', 'Gas',                       'flame',          '#3A6EA5','necesidad',   false, false, false, 112),
    ('gasto',  'Telecomunicaciones', 'Internet',                  'wifi',           '#8C4F7D','necesidad',   true,  false, false, 120),
    ('gasto',  'Telecomunicaciones', 'Plan de celular',           'smartphone',     '#8C4F7D','necesidad',   true,  false, false, 121),
    ('gasto',  'Financiero',         'Tarjetas de crédito',       'credit-card',    '#B8483A','no_aplica',   false, false, true,  130),
    ('gasto',  'Financiero',         'Costos financieros TC',     'percent',        '#B8483A','necesidad',   false, false, true,  131),
    ('gasto',  'Financiero',         'Préstamos',                 'landmark',       '#B8483A','necesidad',   true,  false, false, 132),
    ('gasto',  'Financiero',         'Intereses de préstamos',    'percent',        '#B8483A','necesidad',   false, false, true,  133),
    ('gasto',  'Financiero',         'Cooperativas',              'users',          '#B8483A','necesidad',   true,  false, false, 134),
    ('gasto',  'Financiero',         'GMF (4x1000)',              'receipt',        '#B8483A','necesidad',   false, false, false, 135),
    ('gasto',  'Empresa',            'Devtopia – otros gastos',   'building-2',     '#C9772B','no_aplica',   false, true,  false, 140),
    ('gasto',  'Seguridad social',   'Seguridad social (PILA)',   'shield-check',   '#6B8F3A','necesidad',   true,  false, false, 150),
    ('gasto',  'Ahorro',             'Ahorro y metas',            'piggy-bank',     '#1F5A45','ahorro_deuda',false, false, false, 160),
    ('gasto',  'Otros',              'Otros gastos',              'shopping-bag',   '#8A8577','no_aplica',   false, true,  false, 190)
  ) as c(tipo, grupo, nombre, icono, color, bolsa, es_fija, req, sis, orden)
  -- Devtopia (gastos que la empresa reembolsa) solo le sirve al superadmin.
  where c.nombre <> 'Devtopia – otros gastos' or v_superadmin
  on conflict do nothing;

  -- Subcategorías de "Otros gastos"
  select id into v_otros
  from public.categorias
  where user_id = p_user and tipo = 'gasto' and padre_id is null and nombre = 'Otros gastos';

  insert into public.categorias
    (user_id, tipo, grupo, nombre, padre_id, icono, color, bolsa, requiere_descripcion, orden)
  select p_user, 'gasto', 'Otros', s.nombre, v_otros, s.icono, '#8A8577', s.bolsa::public.bolsa_503020, s.req, s.orden
  from (values
    ('Mercado',                   'shopping-cart',  'necesidad', false, 1),
    ('Restaurantes y domicilios', 'utensils',       'deseo',     false, 2),
    ('Transporte',                'car',            'necesidad', false, 3),
    ('Salud y droguería',         'heart-pulse',    'necesidad', false, 4),
    ('Educación',                 'graduation-cap', 'necesidad', false, 5),
    ('Ocio y suscripciones',      'clapperboard',   'deseo',     false, 6),
    ('Ropa',                      'shirt',          'deseo',     false, 7),
    ('Hogar',                     'sofa',           'necesidad', false, 8),
    ('Mascotas',                  'paw-print',      'necesidad', false, 9),
    ('Regalos',                   'gift',           'deseo',     false, 10),
    ('Viajes',                    'plane',          'deseo',     false, 11),
    ('Impuestos y trámites',      'file-text',      'necesidad', false, 12),
    ('Imprevistos',               'alert-triangle', 'necesidad', false, 13),
    ('Otro',                      'circle-help',    'no_aplica', true,  14)
  ) as s(nombre, icono, bolsa, req, orden)
  on conflict do nothing;
end;
$$;

-- Usuarios que ya la tienen: se borra si nunca la usaron; si la usaron, solo se desactiva.
delete from public.categorias c
using public.perfiles p
where p.user_id = c.user_id
  and p.rol <> 'superadmin'
  and c.nombre = 'Devtopia – otros gastos'
  and c.padre_id is null
  and not exists (select 1 from public.movimientos x where x.categoria_id = c.id)
  and not exists (select 1 from public.compras_tc x where x.categoria_id = c.id)
  and not exists (select 1 from public.obligaciones x where x.categoria_id = c.id)
  and not exists (select 1 from public.obligaciones_periodo x where x.categoria_id = c.id)
  and not exists (select 1 from public.presupuestos x where x.categoria_id = c.id)
  and not exists (select 1 from public.categorias x where x.padre_id = c.id);

update public.categorias c
set activa = false
from public.perfiles p
where p.user_id = c.user_id
  and p.rol <> 'superadmin'
  and c.nombre = 'Devtopia – otros gastos'
  and c.padre_id is null
  and c.activa;

-- ---------------------------------------------------------------------
-- Recordatorios: solo lo que vence en p_hoy y sigue pendiente
-- ---------------------------------------------------------------------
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
      ) order by o.nombre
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
    and o.fecha_vencimiento = p_hoy
  group by p.user_id, u.email;
$$;
