"use client";

import { useState } from "react";
import { type Moneda, montoParaCampo, parsearMontoCOP } from "@/lib/domain/dinero";
import { cn } from "@/lib/utils";

/**
 * Campo de monto (en pesos o, con `moneda`, en dólares): teclado numérico en móvil, con centavos opcionales (coma o punto).
 * En reposo muestra puntos de miles ("1.250,50"); al editar los quita ("1250,5"), así un punto
 * escrito por la persona no se confunde con uno puesto por el formato. Envía el texto y el
 * servidor lo interpreta con parsearMontoCOP.
 */
export function MontoInput({
  name,
  id,
  defaultValue,
  onValor,
  className,
  grande,
  moneda = "COP",
  ...props
}: Omit<React.ComponentProps<"input">, "defaultValue" | "onChange" | "type"> & {
  name: string;
  defaultValue?: number | string | null;
  onValor?: (valor: number | null) => void;
  grande?: boolean;
  moneda?: Moneda;
}) {
  const inicial =
    defaultValue === undefined || defaultValue === null || defaultValue === "" ? null : Number(defaultValue);
  const [texto, setTexto] = useState(montoParaCampo(inicial));

  return (
    <div className="relative">
      <span
        className={cn(
          "pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 font-bold text-muted-foreground",
          grande ? "text-xl" : "text-sm",
        )}
        aria-hidden="true"
      >
        {moneda === "USD" ? "US$" : "$"}
      </span>
      <input
        {...props}
        id={id}
        name={name}
        type="text"
        inputMode="decimal"
        autoComplete="off"
        value={texto}
        onChange={(e) => {
          const limpio = e.target.value.replace(/[^\d.,]/g, "");
          setTexto(limpio);
          onValor?.(parsearMontoCOP(limpio));
        }}
        onFocus={() => setTexto((t) => montoParaCampo(parsearMontoCOP(t), true))}
        onBlur={() => setTexto((t) => montoParaCampo(parsearMontoCOP(t)))}
        className={cn(
          "w-full min-w-0 rounded-lg border border-input bg-card pr-3 font-bold outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/40 aria-invalid:border-destructive",
          grande ? "h-14 pl-8 text-2xl" : "h-11 pl-7 text-base md:text-sm",
          moneda === "USD" && (grande ? "pl-16" : "pl-11"),
          className,
        )}
      />
    </div>
  );
}
