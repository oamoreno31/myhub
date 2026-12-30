"use client";

import {
  AlertTriangleIcon,
  BellOffIcon,
  ChevronDownIcon,
  CreditCardIcon,
  HandCoinsIcon,
  InboxIcon,
  LockIcon,
  type LucideIcon,
  PiggyBankIcon,
  RotateCcwIcon,
  XIcon,
} from "lucide-react";
import Link from "next/link";
import { useOptimistic, useTransition } from "react";
import { toast } from "sonner";
import { cambiarAlerta } from "@/actions/alertas";
import { type AlertaInicio, conOculta, type IconoAlerta, repartirAlertas, sinOculta } from "@/lib/domain/alertas";
import { cn } from "@/lib/utils";

const ICONOS: Record<IconoAlerta, LucideIcon> = {
  revisar: InboxIcon,
  vencida: AlertTriangleIcon,
  tarjeta: CreditCardIcon,
  presupuesto: PiggyBankIcon,
  deuda: HandCoinsIcon,
  cierre: LockIcon,
};

/** Alertas de Inicio: se ocultan con la X y quedan plegadas al final. */
export function AlertasInicio({ alertas, ocultas }: { alertas: AlertaInicio[]; ocultas: string[] }) {
  const [, startTransition] = useTransition();
  const [claves, cambiarClaves] = useOptimistic(ocultas, (previas, c: { clave: string; ocultar: boolean }) =>
    c.ocultar ? conOculta(previas, c.clave) : sinOculta(previas, c.clave),
  );
  const grupos = repartirAlertas(alertas, claves);
  if (alertas.length === 0) return null;

  const cambiar = (clave: string, ocultar: boolean) =>
    startTransition(async () => {
      cambiarClaves({ clave, ocultar });
      const r = await cambiarAlerta(clave, ocultar);
      if (!r.ok) toast.error(r.error);
    });

  return (
    <section aria-label="Alertas" className="flex flex-col gap-2">
      {grupos.visibles.map((a) => {
        const Icono = ICONOS[a.icono];
        return (
          <div
            key={a.clave}
            className={cn(
              "flex items-center rounded-xl text-sm font-semibold",
              a.tono === "grave" ? "bg-destructive-soft text-destructive" : "bg-warning-soft text-warning",
            )}
          >
            <Link href={a.href} className="flex min-w-0 flex-1 items-center gap-2 py-3 pl-4 hover:underline">
              <Icono className="size-4 shrink-0" aria-hidden="true" />
              <span className="min-w-0">{a.texto}</span>
              <span className="ml-auto whitespace-nowrap">{a.accion} →</span>
            </Link>
            <button
              type="button"
              onClick={() => cambiar(a.clave, true)}
              aria-label={`Ocultar alerta: ${a.texto}`}
              className="flex size-11 shrink-0 items-center justify-center rounded-xl outline-none hover:bg-foreground/5 focus-visible:ring-2 focus-visible:ring-ring"
            >
              <XIcon className="size-4" aria-hidden="true" />
            </button>
          </div>
        );
      })}

      {grupos.ocultas.length > 0 ? (
        <details className="group rounded-xl border bg-card text-sm">
          <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-xl px-4 font-semibold text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
            <BellOffIcon className="size-4 shrink-0" aria-hidden="true" />
            Alertas ocultas ({grupos.ocultas.length})
            <ChevronDownIcon className="ml-auto size-4 transition-transform group-open:rotate-180" aria-hidden="true" />
          </summary>
          <ul className="px-4 pb-2">
            {grupos.ocultas.map((a) => (
              <li key={a.clave} className="flex items-center gap-2 border-t py-1">
                <Link href={a.href} className="min-w-0 flex-1 text-muted-foreground hover:underline">
                  {a.texto}
                </Link>
                <button
                  type="button"
                  onClick={() => cambiar(a.clave, false)}
                  aria-label={`Volver a mostrar: ${a.texto}`}
                  className="flex h-11 shrink-0 items-center gap-1 rounded-lg px-2 font-semibold text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <RotateCcwIcon className="size-4" aria-hidden="true" /> Mostrar
                </button>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </section>
  );
}
