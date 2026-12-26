"use client";

import { CheckIcon, ChevronDownIcon } from "lucide-react";
import Link from "next/link";
import { useLayoutEffect, useRef, useState } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

export type ItemPestana<T extends string = string> = {
  clave: T;
  etiqueta: string;
  conteo?: number;
  /** Con dirección es navegación (enlaces); sin ella, pestañas de la misma pantalla. */
  href?: string;
};

const estilo = (activa: boolean) =>
  cn(
    "flex h-10 flex-1 items-center justify-center rounded-lg px-3 text-sm font-bold whitespace-nowrap outline-none focus-visible:ring-2 focus-visible:ring-ring",
    activa ? "bg-card shadow-sm" : "text-muted-foreground hover:text-foreground",
  );

function Contenido({ item }: { item: ItemPestana }) {
  return (
    <>
      {item.etiqueta}
      {item.conteo ? <span className="ml-1 text-xs opacity-70">{item.conteo}</span> : null}
    </>
  );
}

/**
 * Secciones de una pantalla. Si todas caben en una fila se ven como pestañas; si no (celular),
 * se convierten en un menú desplegable que dice en cuál estás y cuántas hay, para que ninguna
 * opción quede escondida fuera de la pantalla.
 */
export function Pestanas<T extends string>({
  etiqueta,
  items,
  valor,
  onCambio,
}: {
  etiqueta: string;
  items: ItemPestana<T>[];
  valor: T;
  onCambio?: (clave: T) => void;
}) {
  const medida = useRef<HTMLDivElement>(null);
  const [caben, setCaben] = useState(true);
  const firma = items.map((i) => `${i.etiqueta}${i.conteo ?? ""}`).join("|");

  // Se mide una copia invisible de la fila: así se sabe si cabe aunque se esté mostrando el menú.
  useLayoutEffect(() => {
    const el = medida.current;
    if (!el) return;
    const medir = () => setCaben(el.scrollWidth <= el.clientWidth);
    medir();
    const observador = new ResizeObserver(medir);
    observador.observe(el);
    document.fonts?.ready.then(medir);
    return () => observador.disconnect();
  }, [firma]);

  const enlaces = items.some((i) => i.href);
  const indice = Math.max(
    items.findIndex((i) => i.clave === valor),
    0,
  );
  const actual = items[indice];

  return (
    <div className="relative">
      <div
        ref={medida}
        aria-hidden="true"
        className="pointer-events-none invisible absolute inset-x-0 top-0 flex h-0 gap-1 overflow-hidden px-1"
      >
        {items.map((i) => (
          <span key={i.clave} className={cn(estilo(false), "shrink-0")}>
            <Contenido item={i} />
          </span>
        ))}
      </div>

      {caben ? (
        enlaces ? (
          <nav aria-label={etiqueta}>
            <ul className="flex gap-1 rounded-xl bg-secondary p-1">
              {items.map((i) => (
                <li key={i.clave} className="flex flex-1">
                  <Link
                    href={i.href!}
                    aria-current={i.clave === valor ? "page" : undefined}
                    className={estilo(i.clave === valor)}
                  >
                    <Contenido item={i} />
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        ) : (
          <div role="tablist" aria-label={etiqueta} className="flex gap-1 rounded-xl bg-secondary p-1">
            {items.map((i) => (
              <button
                key={i.clave}
                type="button"
                role="tab"
                id={`tab-${i.clave}`}
                aria-selected={i.clave === valor}
                aria-controls={i.clave === valor ? `panel-${i.clave}` : undefined}
                onClick={() => onCambio?.(i.clave)}
                className={estilo(i.clave === valor)}
              >
                <Contenido item={i} />
              </button>
            ))}
          </div>
        )
      ) : (
        <DropdownMenu>
          <DropdownMenuTrigger
            id={`tab-${actual.clave}`}
            className="group flex min-h-12 w-full items-center gap-2 rounded-xl border bg-card px-4 text-left outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
          >
            <span className="flex min-w-0 flex-1 items-center font-bold">
              <Contenido item={actual} />
            </span>
            <span className="text-xs font-semibold whitespace-nowrap text-muted-foreground">
              Ver las {items.length} secciones
            </span>
            <ChevronDownIcon
              className="size-5 shrink-0 text-muted-foreground transition-transform group-data-[state=open]:rotate-180"
              aria-hidden="true"
            />
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="start"
            aria-label={etiqueta}
            className="w-(--radix-dropdown-menu-trigger-width) max-w-[calc(100vw-2rem)]"
          >
            {items.map((i) => {
              const activa = i.clave === valor;
              const clase = cn("min-h-12", activa && "bg-accent text-accent-foreground");
              const cuerpo = (
                <>
                  <span className="flex flex-1 items-center">
                    <Contenido item={i} />
                  </span>
                  {activa ? <CheckIcon aria-hidden="true" /> : null}
                </>
              );
              return i.href ? (
                <DropdownMenuItem key={i.clave} asChild className={clase}>
                  <Link href={i.href} aria-current={activa ? "page" : undefined}>
                    {cuerpo}
                  </Link>
                </DropdownMenuItem>
              ) : (
                <DropdownMenuItem
                  key={i.clave}
                  className={clase}
                  aria-current={activa ? "true" : undefined}
                  onSelect={() => onCambio?.(i.clave)}
                >
                  {cuerpo}
                </DropdownMenuItem>
              );
            })}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
}
