import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { DetalleParche } from "@/components/parche/detalle-parche";
import { obtenerAmistades } from "@/lib/amigos";
import { obtenerCatalogos } from "@/lib/datos";
import { hoyISO } from "@/lib/domain/obligaciones";
import { serverEnv } from "@/lib/env.server";
import { obtenerParche } from "@/lib/parche";
import { uuid } from "@/lib/validaciones";

export const metadata: Metadata = { title: "El parche" };

export default async function ParchePage({ params }: PageProps<"/parche/[id]">) {
  const { id } = await params;
  if (!uuid.safeParse(id).success) notFound();
  const [parche, amistades, catalogos] = await Promise.all([obtenerParche(id), obtenerAmistades(), obtenerCatalogos()]);
  if (!parche) notFound();
  const dentro = new Set(parche.integrantes.map((i) => i.amigo_id));
  return (
    <DetalleParche
      parche={parche}
      amigos={amistades.flatMap((a) =>
        a.estado === "aceptada" && a.amigo_id && !dentro.has(a.amigo_id) ? [{ id: a.amigo_id, nombre: a.nombre }] : [],
      )}
      cuentas={catalogos.cuentas}
      categorias={catalogos.categorias}
      hoy={hoyISO(new Date(), serverEnv().APP_TIMEZONE)}
    />
  );
}
