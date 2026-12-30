import type { Metadata } from "next";
import { PantallaAmigos } from "@/components/amigos/pantalla-amigos";
import { obtenerAmistades, obtenerDeudasCompartidas } from "@/lib/amigos";
import { obtenerCatalogos } from "@/lib/datos";
import { hoyISO } from "@/lib/domain/obligaciones";
import { serverEnv } from "@/lib/env.server";

export const metadata: Metadata = { title: "Amigos" };

export default async function AmigosPage({ searchParams }: PageProps<"/amigos">) {
  const sp = await searchParams;
  const [amistades, deudas, catalogos] = await Promise.all([
    obtenerAmistades(),
    obtenerDeudasCompartidas(),
    obtenerCatalogos(),
  ]);
  const ahora = new Date();
  return (
    <PantallaAmigos
      // ?deuda=<id> llega desde Deudas y préstamos.
      key={typeof sp.deuda === "string" ? sp.deuda : ""}
      amistades={amistades}
      deudas={deudas}
      cuentas={catalogos.cuentas}
      hoy={hoyISO(ahora, serverEnv().APP_TIMEZONE)}
      ahora={ahora.getTime()}
      deudaInicial={deudas.find((d) => d.id === sp.deuda)?.id}
    />
  );
}
