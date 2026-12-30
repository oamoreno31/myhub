-- =====================================================================
-- Alertas de Inicio que cada usuario ocultó (claves de texto, sin cifras).
-- Vive en `parametros`: hereda su RLS y entra solo en el respaldo.
-- =====================================================================
alter table public.parametros
  add column alertas_ocultas jsonb not null default '[]'::jsonb
  constraint parametros_alertas_ocultas_lista
    check (jsonb_typeof(alertas_ocultas) = 'array' and jsonb_array_length(alertas_ocultas) <= 200);

comment on column public.parametros.alertas_ocultas is
  'Claves de las alertas de Inicio ocultas. La clave incluye la situación (mes, corte…): una nueva vuelve a mostrarse.';
