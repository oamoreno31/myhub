"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { createContext, type ReactNode, use, useOptimistic, useTransition } from "react";
import { cambiarPeriodo } from "@/actions/periodo";
import { nombrePeriodo, periodoDeRuta, type PeriodoId } from "@/lib/domain/periodos";
import { Esqueleto } from "./esqueleto";

type CambioPeriodo = {
  /** Mes en pantalla (o al que se está cambiando). */
  periodo: PeriodoId;
  actual: PeriodoId;
  pendiente: boolean;
  cambiar: (destino: PeriodoId) => void;
};

const Contexto = createContext<CambioPeriodo | null>(null);

export function useCambioPeriodo(): CambioPeriodo {
  const valor = use(Contexto);
  if (!valor) throw new Error("useCambioPeriodo debe usarse dentro de CambioPeriodoProvider");
  return valor;
}

/** Comparte el cambio de mes entre el selector y el contenido. */
export function CambioPeriodoProvider({
  seleccionado,
  actual,
  children,
}: {
  seleccionado: PeriodoId;
  actual: PeriodoId;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const busqueda = useSearchParams().toString();
  const ruta = busqueda ? `${pathname}?${busqueda}` : pathname;
  const [pendiente, startTransition] = useTransition();
  // Si la dirección ya lleva un mes (/mes/2026-12), ese es el que se está viendo.
  const [periodo, setPeriodo] = useOptimistic(periodoDeRuta(ruta) ?? seleccionado);

  const cambiar = (destino: PeriodoId) => {
    startTransition(async () => {
      setPeriodo(destino);
      await cambiarPeriodo(destino, ruta);
    });
  };

  return <Contexto value={{ periodo, actual, pendiente, cambiar }}>{children}</Contexto>;
}

/** Mientras llega el mes nuevo se ve "cargando", nunca los datos del mes anterior. */
export function ContenidoPeriodo({ children }: { children: ReactNode }) {
  const { pendiente, periodo } = useCambioPeriodo();
  return (
    <>
      {pendiente ? <Esqueleto etiqueta={`Cargando ${nombrePeriodo(periodo)}`} /> : null}
      <div hidden={pendiente}>{children}</div>
    </>
  );
}
