import type { Metadata } from "next";
import { ListaParches } from "@/components/parche/lista-parches";
import { obtenerAmistades } from "@/lib/amigos";
import { hoyISO } from "@/lib/domain/obligaciones";
import { serverEnv } from "@/lib/env.server";
import { obtenerParches } from "@/lib/parche";

export const metadata: Metadata = { title: "El parche" };

export default async function ParchesPage() {
  const [parches, amistades] = await Promise.all([obtenerParches(), obtenerAmistades()]);
  return (
    <ListaParches
      parches={parches}
      amigos={amistades.flatMap((a) =>
        a.estado === "aceptada" && a.amigo_id ? [{ id: a.amigo_id, nombre: a.nombre }] : [],
      )}
      hoy={hoyISO(new Date(), serverEnv().APP_TIMEZONE)}
    />
  );
}
