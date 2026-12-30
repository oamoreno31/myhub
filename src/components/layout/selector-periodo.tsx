"use client";

import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import { desplazarPeriodo, nombreCortoPeriodo, nombrePeriodo } from "@/lib/domain/periodos";
import { cn } from "@/lib/utils";
import { useCambioPeriodo } from "./cambio-periodo";

export function SelectorPeriodo() {
  const { periodo, actual, pendiente, cambiar } = useCambioPeriodo();

  return (
    <div className="flex items-center gap-2">
      <div
        className={cn("flex items-center rounded-xl border bg-card p-1 transition-opacity", pendiente && "opacity-70")}
        aria-busy={pendiente}
      >
        <button
          type="button"
          onClick={() => cambiar(desplazarPeriodo(periodo, -1))}
          aria-label="Mes anterior"
          className="flex size-9 items-center justify-center rounded-lg outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
        >
          <ChevronLeftIcon className="size-5" />
        </button>
        <span className="min-w-24 px-1 text-center text-sm font-bold sm:min-w-36" aria-live="polite">
          <span className="sm:hidden">{nombreCortoPeriodo(periodo)}</span>
          <span className="hidden sm:inline">{nombrePeriodo(periodo)}</span>
        </span>
        <button
          type="button"
          onClick={() => cambiar(desplazarPeriodo(periodo, 1))}
          aria-label="Mes siguiente"
          className="flex size-9 items-center justify-center rounded-lg outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
        >
          <ChevronRightIcon className="size-5" />
        </button>
      </div>
      {periodo !== actual ? (
        <button
          type="button"
          onClick={() => cambiar(actual)}
          className="hidden h-9 rounded-lg px-2 text-xs font-bold text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring sm:block"
        >
          Ir a hoy
        </button>
      ) : null}
    </div>
  );
}
