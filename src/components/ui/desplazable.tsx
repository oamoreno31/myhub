"use client";

import { ArrowLeftRightIcon } from "lucide-react";
import type * as React from "react";
import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

/**
 * Contenedor con desplazamiento horizontal para tablas anchas en móvil. Cuando algo queda por fuera
 * lo avisa con un texto y una sombra en el borde donde hay más. Es enfocable y tiene nombre para
 * que también se pueda recorrer con el teclado (WCAG: scrollable-region-focusable).
 */
function Desplazable({
  etiqueta,
  className,
  children,
}: {
  etiqueta: string;
  className?: string;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [hay, setHay] = useState({ izquierda: false, derecha: false });

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const medir = () => {
      const izquierda = el.scrollLeft > 1;
      const derecha = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
      setHay((h) => (h.izquierda === izquierda && h.derecha === derecha ? h : { izquierda, derecha }));
    };
    medir();
    const observador = new ResizeObserver(medir);
    observador.observe(el);
    if (el.firstElementChild) observador.observe(el.firstElementChild);
    el.addEventListener("scroll", medir, { passive: true });
    return () => {
      observador.disconnect();
      el.removeEventListener("scroll", medir);
    };
  }, []);

  const sombra = "pointer-events-none absolute inset-y-0 w-8 from-foreground/15 to-transparent transition-opacity";
  return (
    <div className={cn("flex min-w-0 flex-col gap-1.5", className)}>
      {hay.izquierda || hay.derecha ? (
        <p className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
          <ArrowLeftRightIcon className="size-3.5 shrink-0" aria-hidden="true" /> Desliza la tabla para ver más
        </p>
      ) : null}
      <div className="relative overflow-hidden rounded-md">
        <div
          ref={ref}
          role="region"
          aria-label={etiqueta}
          tabIndex={0}
          className="relative overflow-x-auto rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        >
          {children}
        </div>
        <span aria-hidden="true" className={cn(sombra, "left-0 bg-linear-to-r", !hay.izquierda && "opacity-0")} />
        <span aria-hidden="true" className={cn(sombra, "right-0 bg-linear-to-l", !hay.derecha && "opacity-0")} />
      </div>
    </div>
  );
}

export { Desplazable };
