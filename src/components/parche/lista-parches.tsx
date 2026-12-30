"use client";

import { ChevronRightIcon, PartyPopperIcon, PlusIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { crearParche } from "@/actions/parche";
import { HojaFormulario } from "@/components/formularios/hoja-formulario";
import { BotonGuardar, VistaPrevia } from "@/components/formularios/vista-previa";
import { EncabezadoPagina } from "@/components/layout/encabezado-pagina";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ariaCampo, Campo, Casilla } from "@/components/ui/campo";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useAccion } from "@/hooks/use-accion";
import { formatearCOP } from "@/lib/domain/dinero";
import type { ParcheResumen } from "@/lib/domain/parche";
import { fechasParche, MiNeto } from "./piezas";

type Amigo = { id: string; nombre: string };

export function ListaParches({ parches, amigos, hoy }: { parches: ParcheResumen[]; amigos: Amigo[]; hoy: string }) {
  const [creando, setCreando] = useState(false);
  const abiertos = parches.filter((p) => !p.cerrado);
  const cerrados = parches.filter((p) => p.cerrado);
  return (
    <div className="flex flex-col gap-6">
      <EncabezadoPagina
        titulo="El parche"
        descripcion="Reparte los gastos de una salida o un viaje y mira cuánto le toca a cada quien."
        acciones={
          <Button onClick={() => setCreando(true)}>
            <PlusIcon /> Nuevo parche
          </Button>
        }
      />
      {abiertos.length > 0 ? (
        <Lista parches={abiertos} />
      ) : (
        <Card className="items-center gap-3 py-10 text-center">
          <span className="flex size-12 items-center justify-center rounded-2xl bg-accent text-accent-foreground">
            <PartyPopperIcon className="size-6" aria-hidden="true" />
          </span>
          <span className="font-bold">No tienes parches abiertos</span>
          <span className="max-w-md text-sm text-muted-foreground">
            Crea uno con tus amigos o con personas que no usan la app: de ellas solo se anota el nombre.
          </span>
        </Card>
      )}
      {cerrados.length > 0 ? (
        <details>
          <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold text-muted-foreground">
            Cerrados ({cerrados.length})
          </summary>
          <Lista parches={cerrados} />
        </details>
      ) : null}
      <HojaFormulario titulo="Nuevo parche" open={creando} onOpenChange={setCreando}>
        {() => <NuevoParcheForm amigos={amigos} hoy={hoy} />}
      </HojaFormulario>
    </div>
  );
}

function Lista({ parches }: { parches: ParcheResumen[] }) {
  return (
    <Card className="gap-0 py-2">
      <ul>
        {parches.map((p) => (
          <li key={p.id} className="border-t first:border-t-0">
            <Link
              href={`/parche/${p.id}`}
              className="flex items-center gap-3 py-3 outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span className="flex min-w-0 flex-1 flex-col items-start gap-0.5">
                <span className="max-w-full truncate font-semibold">{p.nombre}</span>
                <span className="text-xs text-muted-foreground">
                  {fechasParche(p)} · {p.personas === 1 ? "1 persona" : `${p.personas} personas`}
                </span>
                <span className="text-xs text-muted-foreground">Total {formatearCOP(p.total)}</span>
                {p.pendientes > 0 ? (
                  <Badge variant="warning">
                    ! {p.pendientes === 1 ? "1 por responder" : `${p.pendientes} por responder`}
                  </Badge>
                ) : null}
              </span>
              <MiNeto valor={p.mi_neto} cerrado={p.cerrado} />
              <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function NuevoParcheForm({ amigos, hoy }: { amigos: Amigo[]; hoy: string }) {
  const router = useRouter();
  const { onSubmit, pendiente, errores } = useAccion(crearParche, (e) => router.push(`/parche/${e.id}`));
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
      <Campo id="pa-nombre" etiqueta="Nombre" error={errores.nombre}>
        <Input
          {...ariaCampo("pa-nombre", errores.nombre)}
          name="nombre"
          maxLength={60}
          placeholder="Ej.: Paseo a Villa de Leyva"
          autoComplete="off"
          autoFocus
        />
      </Campo>
      <div className="grid grid-cols-2 items-end gap-3">
        <Campo id="pa-inicio" etiqueta="Desde" error={errores.fecha_inicio}>
          <Input {...ariaCampo("pa-inicio", errores.fecha_inicio)} type="date" name="fecha_inicio" defaultValue={hoy} />
        </Campo>
        <Campo id="pa-fin" etiqueta="Hasta (opcional)" error={errores.fecha_fin}>
          <Input {...ariaCampo("pa-fin", errores.fecha_fin)} type="date" name="fecha_fin" />
        </Campo>
      </div>
      <fieldset className="flex flex-col">
        <legend className="text-sm font-semibold">Amigos que usan la app</legend>
        {amigos.length > 0 ? (
          amigos.map((a) => (
            <Casilla key={a.id} name="amigos" value={a.id}>
              {a.nombre}
            </Casilla>
          ))
        ) : (
          <p className="text-sm text-muted-foreground">
            Aún no tienes.{" "}
            <Link href="/amigos" className="font-semibold text-primary hover:underline">
              Agrégalos en Amigos
            </Link>{" "}
            para que también registren gastos.
          </p>
        )}
      </fieldset>
      <Campo
        id="pa-invitados"
        etiqueta="Personas sin la app (opcional)"
        error={errores.invitados ?? errores["invitados.0"]}
        ayuda="Sus nombres, separados por comas."
      >
        <Input
          {...ariaCampo("pa-invitados", errores.invitados)}
          name="invitados"
          placeholder="Ej.: Carlos, Marcela"
          autoComplete="off"
        />
      </Campo>
      <VistaPrevia>
        <span>
          Tú quedas a cargo: solo tú agregas personas, anulas y cierras el parche. Todos ven los gastos del grupo; nadie
          ve tus cuentas.
        </span>
      </VistaPrevia>
      <BotonGuardar pendiente={pendiente}>Crear el parche</BotonGuardar>
    </form>
  );
}
