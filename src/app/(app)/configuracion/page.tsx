import type { Metadata } from "next";
import { PreferenciasForm } from "@/components/configuracion/formularios";
import {
  type CuentaFila,
  type PlantillaFila,
  SeccionCategorias,
  SeccionCuentas,
  SeccionObligaciones,
} from "@/components/configuracion/secciones";
import { SeccionAtajos } from "@/components/configuracion/seccion-atajos";
import { SeccionNotificaciones } from "@/components/configuracion/seccion-notificaciones";
import { SeccionDatos } from "@/components/configuracion/seccion-datos";
import { obtenerDatosAtajos } from "@/lib/atajos-datos";
import { EncabezadoPagina } from "@/components/layout/encabezado-pagina";
import { BUCKET_RESPALDOS } from "@/lib/respaldos";
import { Card } from "@/components/ui/card";
import { fechaCorta } from "@/components/tarjetas/piezas";
import { Pestanas } from "@/components/ui/pestanas";
import { obtenerCatalogos } from "@/lib/datos";
import { type Frecuencia, hoyISO } from "@/lib/domain/obligaciones";
import { serverEnv } from "@/lib/env.server";
import { obtenerPeriodoActual } from "@/lib/periodo-seleccionado";
import { llavePublicaPush } from "@/lib/push";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Configuración" };

const SECCIONES = [
  { clave: "obligaciones", etiqueta: "Obligaciones recurrentes" },
  { clave: "cuentas", etiqueta: "Cuentas" },
  { clave: "categorias", etiqueta: "Categorías" },
  { clave: "notificaciones", etiqueta: "Notificaciones" },
  { clave: "preferencias", etiqueta: "Preferencias" },
  { clave: "datos", etiqueta: "Datos y respaldo" },
  { clave: "atajos", etiqueta: "Atajos de iPhone" },
] as const;

type Seccion = (typeof SECCIONES)[number]["clave"];

export default async function ConfiguracionPage({ searchParams }: PageProps<"/configuracion">) {
  const { seccion: s } = await searchParams;
  const seccion: Seccion = SECCIONES.find((x) => x.clave === s)?.clave ?? "obligaciones";
  const supabase = await createClient();
  const hoy = hoyISO(new Date(), serverEnv().APP_TIMEZONE);
  const periodoActual = obtenerPeriodoActual();
  const catalogos = await obtenerCatalogos();

  let contenido: React.ReactNode = null;

  if (seccion === "cuentas") {
    const { data, error } = await supabase
      .from("v_saldos_cuentas")
      .select("*")
      .order("activa", { ascending: false })
      .order("orden")
      .order("nombre");
    if (error) throw new Error(error.message);
    const cuentas: CuentaFila[] = (data ?? []).map((c) => ({
      id: c.id!,
      nombre: c.nombre!,
      tipo: c.tipo!,
      entidad: c.entidad,
      saldo_inicial: Number(c.saldo_inicial ?? 0),
      fecha_saldo_inicial: c.fecha_saldo_inicial,
      saldo: Number(c.saldo ?? 0),
      activa: Boolean(c.activa),
      n_movimientos: c.n_movimientos ?? 0,
    }));
    contenido = <SeccionCuentas cuentas={cuentas} hoy={hoy} />;
  } else if (seccion === "categorias") {
    const { data, error } = await supabase.from("categorias").select("*").order("orden").order("nombre");
    if (error) throw new Error(error.message);
    contenido = <SeccionCategorias categorias={data ?? []} />;
  } else if (seccion === "obligaciones") {
    const { data, error } = await supabase
      .from("obligaciones")
      .select("*, categoria:categorias(nombre), cuenta:cuentas(nombre)")
      .order("activa", { ascending: false })
      .order("dia_vencimiento")
      .order("nombre");
    if (error) throw new Error(error.message);
    const plantillas: PlantillaFila[] = (data ?? []).map((p) => ({
      id: p.id,
      nombre: p.nombre,
      tipo: p.tipo,
      categoria_id: p.categoria_id,
      monto_estimado: Number(p.monto_estimado),
      es_variable: p.es_variable,
      estimar_con_promedio: p.estimar_con_promedio,
      dia_vencimiento: p.dia_vencimiento,
      frecuencia: p.frecuencia as Frecuencia,
      fecha_inicio: p.fecha_inicio,
      mes_ancla: p.mes_ancla,
      fecha_fin: p.fecha_fin,
      cuenta_default_id: p.cuenta_default_id,
      referencia_pago: p.referencia_pago,
      notas: p.notas,
      activa: p.activa,
      es_ingreso: Boolean(p.es_ingreso),
      categoria_nombre: p.categoria?.nombre ?? "",
      cuenta_nombre: p.cuenta?.nombre ?? null,
    }));
    contenido = (
      <SeccionObligaciones
        plantillas={plantillas}
        categorias={catalogos.categorias}
        cuentas={catalogos.cuentas.map((c) => ({ id: c.id, nombre: c.nombre, tipo: c.tipo }))}
        periodoActual={periodoActual}
      />
    );
  } else if (seccion === "atajos") {
    const datos = await obtenerDatosAtajos();
    contenido = (
      <SeccionAtajos
        {...datos}
        cuentas={catalogos.todasLasCuentas.map((c) => ({ id: c.id, nombre: c.nombre, tipo: c.tipo, activa: c.activa }))}
      />
    );
  } else if (seccion === "datos") {
    const { data: sesion } = await supabase.auth.getClaims();
    const { data: archivos } = await supabase.storage
      .from(BUCKET_RESPALDOS)
      .list(sesion?.claims.sub ?? "-", { limit: 100 });
    const semanales = (archivos ?? [])
      .map((a) => a.name)
      .filter((n) => /^\d{4}-\d{2}-\d{2}\.json$/.test(n))
      .sort()
      .reverse();
    contenido = <SeccionDatos periodoActual={periodoActual} semanales={semanales} />;
  } else if (seccion === "notificaciones") {
    const [parametros, dispositivos] = await Promise.all([
      supabase.from("parametros").select("recordatorios_email, recordatorios_push, avisos_amigos").maybeSingle(),
      supabase
        .from("suscripciones_push")
        .select("id, nombre, endpoint, created_at")
        .order("created_at", { ascending: false }),
    ]);
    if (dispositivos.error) throw new Error(dispositivos.error.message);
    contenido = (
      <SeccionNotificaciones
        llavePublica={llavePublicaPush()}
        dispositivos={(dispositivos.data ?? []).map((d) => ({
          id: d.id,
          nombre: d.nombre,
          endpoint: d.endpoint,
          desde: fechaCorta(hoyISO(new Date(d.created_at), serverEnv().APP_TIMEZONE)),
        }))}
        correo={parametros.data?.recordatorios_email ?? true}
        push={parametros.data?.recordatorios_push ?? true}
        amigos={parametros.data?.avisos_amigos ?? true}
      />
    );
  } else {
    const { data } = await supabase.from("parametros").select("meta_ahorro_pct").maybeSingle();
    contenido = (
      <Card>
        <PreferenciasForm metaAhorro={Number(data?.meta_ahorro_pct ?? 0.2)} />
      </Card>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <EncabezadoPagina
        titulo="Configuración"
        descripcion="Tus obligaciones recurrentes, cuentas, categorías, notificaciones, preferencias, tus datos y los atajos del iPhone."
      />
      <Pestanas
        etiqueta="Secciones de configuración"
        items={SECCIONES.map((x) => ({ ...x, href: `/configuracion?seccion=${x.clave}` }))}
        valor={seccion}
      />
      {contenido}
    </div>
  );
}
