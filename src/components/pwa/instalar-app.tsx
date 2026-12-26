"use client";

import { DownloadIcon, EllipsisVerticalIcon, ShareIcon, SmartphoneIcon, SquarePlusIcon, XIcon } from "lucide-react";
import { type ReactNode, useSyncExternalStore } from "react";
import { HojaFormulario } from "@/components/formularios/hoja-formulario";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { type EstadoInstalacion, instalar, useInstalacion } from "./instalacion";

function Paso({ n, icono, children }: { n: number; icono: ReactNode; children: ReactNode }) {
  return (
    <li className="flex items-center gap-3 rounded-xl border bg-card p-3">
      <span
        className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-accent text-accent-foreground [&_svg]:size-6"
        aria-hidden="true"
      >
        {icono}
      </span>
      <span className="text-sm">
        <strong>{n}.</strong> {children}
      </span>
    </li>
  );
}

function Pasos({ estado }: { estado: EstadoInstalacion }) {
  if (estado === "iphone")
    return (
      <div className="flex flex-col gap-3">
        <ol className="flex flex-col gap-2">
          <Paso n={1} icono={<ShareIcon />}>
            En Safari, toca <strong>Compartir</strong> (el cuadrado con la flecha hacia arriba). Si no lo ves, toca
            primero los tres puntos <strong>···</strong>.
          </Paso>
          <Paso n={2} icono={<SquarePlusIcon />}>
            Baja en la lista y elige <strong>Agregar a inicio</strong>.
          </Paso>
          <Paso n={3} icono={<SmartphoneIcon />}>
            Toca <strong>Agregar</strong>. Plata Clara queda como una app más en tu pantalla.
          </Paso>
        </ol>
        <p className="text-sm text-muted-foreground">
          Si abriste el enlace desde el correo o WhatsApp, ábrelo primero en Safari. La primera vez que entres desde el
          ícono tendrás que iniciar sesión.
        </p>
      </div>
    );
  return (
    <div className="flex flex-col gap-3">
      <ol className="flex flex-col gap-2">
        <Paso n={1} icono={<EllipsisVerticalIcon />}>
          En Chrome, abre el <strong>menú</strong> (los tres puntos, arriba a la derecha).
        </Paso>
        <Paso n={2} icono={<SquarePlusIcon />}>
          Elige <strong>Instalar app</strong> o <strong>Agregar a la pantalla principal</strong>.
        </Paso>
        <Paso n={3} icono={<SmartphoneIcon />}>
          Confirma con <strong>Instalar</strong>. Plata Clara queda como una app más.
        </Paso>
      </ol>
      <p className="text-sm text-muted-foreground">Si no aparece la opción, puede que ya la tengas instalada.</p>
    </div>
  );
}

/** Pasos para instalar cuando el navegador no permite hacerlo con un botón (iPhone y otros). */
export function HojaInstalar({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const estado = useInstalacion();
  return (
    <HojaFormulario
      titulo="Instalar Plata Clara"
      descripcion="Ábrela desde un ícono en tu pantalla, a pantalla completa y sin buscar la dirección."
      open={open}
      onOpenChange={onOpenChange}
    >
      {() => <Pasos estado={estado} />}
    </HojaFormulario>
  );
}

const CLAVE = "plata-clara:ocultar-instalar";
const oyentes = new Set<() => void>();
const suscribir = (f: () => void) => {
  oyentes.add(f);
  return () => {
    oyentes.delete(f);
  };
};
/** El almacenamiento puede estar bloqueado (modo privado): en ese caso solo se oculta en esta visita. */
let ocultoEnVisita = false;
const estaOculto = () => {
  try {
    return ocultoEnVisita || localStorage.getItem(CLAVE) === "1";
  } catch {
    return ocultoEnVisita;
  }
};
const ocultar = () => {
  ocultoEnVisita = true;
  try {
    localStorage.setItem(CLAVE, "1");
  } catch {}
  oyentes.forEach((f) => f());
};

/** Aviso en Inicio, solo en celular y mientras no esté instalada. Se puede cerrar para siempre. */
export function AvisoInstalar() {
  const estado = useInstalacion();
  const oculto = useSyncExternalStore(suscribir, estaOculto, () => true);
  if (oculto || (estado !== "lista" && estado !== "iphone")) return null;

  return (
    <Card className="flex-row items-center gap-3 p-4 lg:hidden">
      <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-accent text-accent-foreground">
        <SmartphoneIcon className="size-5" aria-hidden="true" />
      </span>
      <div className="flex min-w-0 flex-1 flex-col items-start gap-2">
        <span className="text-sm">
          <strong>Instala Plata Clara</strong> y ábrela desde un ícono en tu pantalla.
        </span>
        {estado === "lista" ? (
          <Button size="sm" onClick={() => void instalar()}>
            <DownloadIcon /> Instalar app
          </Button>
        ) : (
          <HojaFormulario
            trigger={
              <Button size="sm">
                <DownloadIcon /> Ver cómo instalarla
              </Button>
            }
            titulo="Instalar Plata Clara"
            descripcion="Son tres toques y queda en tu pantalla de inicio."
          >
            {() => <Pasos estado={estado} />}
          </HojaFormulario>
        )}
      </div>
      <button
        type="button"
        onClick={ocultar}
        aria-label="No volver a mostrar este aviso"
        className="flex size-11 shrink-0 items-center justify-center self-start rounded-lg text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
      >
        <XIcon className="size-5" aria-hidden="true" />
      </button>
    </Card>
  );
}
