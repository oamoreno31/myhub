"use client";

import { BellIcon, BellOffIcon, BellRingIcon, Loader2Icon, SmartphoneIcon, Trash2Icon } from "lucide-react";
import { useCallback, useEffect, useState, useTransition } from "react";
import { toast } from "sonner";
import { guardarAvisos, probarDispositivo, quitarDispositivo, registrarDispositivo } from "@/actions/notificaciones";
import { HojaInstalar } from "@/components/pwa/instalar-app";
import { desuscribir, type EstadoPush, leerEstadoPush, suscribir } from "@/components/pwa/push";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Casilla } from "@/components/ui/campo";
import { Card } from "@/components/ui/card";
import type { EstadoAccion } from "@/lib/acciones";
import { useAccion } from "@/hooks/use-accion";

export type DispositivoFila = { id: string; nombre: string; endpoint: string; desde: string };

const mostrar = (r: EstadoAccion) => (r.ok ? toast.success(r.mensaje) : toast.error(r.error));

function EsteDispositivo({
  llavePublica,
  dispositivos,
}: {
  llavePublica: string | null;
  dispositivos: DispositivoFila[];
}) {
  const [estado, setEstado] = useState<EstadoPush>({ tipo: "cargando" });
  const [verPasos, setVerPasos] = useState(false);
  const [ocupado, startTransition] = useTransition();
  const leer = useCallback(
    () =>
      leerEstadoPush()
        .catch((): EstadoPush => ({ tipo: "no_soportado" }))
        .then(setEstado),
    [],
  );
  useEffect(() => {
    void leer();
  }, [leer]);

  const activo = estado.tipo === "listo" && dispositivos.some((d) => d.endpoint === estado.endpoint);

  const activar = () =>
    startTransition(async () => {
      try {
        const datos = await suscribir(llavePublica!);
        if (datos) mostrar(await registrarDispositivo(datos));
        else toast.error("No diste permiso para mostrar notificaciones.");
      } catch {
        toast.error("Este navegador no pudo activar las notificaciones. Intenta de nuevo.");
      }
      await leer();
    });
  const probar = () =>
    startTransition(async () => {
      if (estado.tipo === "listo" && estado.endpoint) mostrar(await probarDispositivo(estado.endpoint));
    });
  const desactivar = () =>
    startTransition(async () => {
      const endpoint = estado.tipo === "listo" ? estado.endpoint : null;
      await desuscribir().catch(() => null);
      if (endpoint) mostrar(await quitarDispositivo(endpoint));
      await leer();
    });

  const texto = !llavePublica
    ? "Las notificaciones aún no están configuradas en el servidor."
    : estado.tipo === "cargando"
      ? "Revisando este dispositivo…"
      : estado.tipo === "falta_instalar"
        ? "En iPhone y iPad primero agrega Plata Clara a tu pantalla de inicio y ábrela desde el ícono (iOS 16.4 o superior)."
        : estado.tipo === "no_soportado"
          ? "Este navegador no permite notificaciones. Prueba con Chrome, Edge, Firefox o Safari actualizados."
          : estado.tipo === "bloqueado"
            ? "Las notificaciones están bloqueadas. Permítelas para Plata Clara en los ajustes del celular o del navegador y vuelve a entrar."
            : activo
              ? "Recibirás un aviso aunque la app esté cerrada. Se desactiva al cerrar sesión."
              : "Recibe un aviso aunque la app esté cerrada. Nunca muestra montos.";

  return (
    <Card className="gap-4">
      <div className="flex items-start gap-3">
        <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-accent text-accent-foreground">
          {activo ? <BellRingIcon aria-hidden="true" /> : <BellIcon aria-hidden="true" />}
        </span>
        <div className="flex min-w-0 flex-col items-start gap-1">
          <h2 className="font-semibold">En este dispositivo</h2>
          {estado.tipo === "listo" && llavePublica ? (
            <Badge variant={activo ? "success" : "neutral"}>{activo ? "✓ Activadas" : "○ Desactivadas"}</Badge>
          ) : null}
          <p className="text-sm text-muted-foreground">{texto}</p>
        </div>
      </div>
      {!llavePublica ? null : estado.tipo === "falta_instalar" ? (
        <Button className="self-start" onClick={() => setVerPasos(true)}>
          <SmartphoneIcon /> Ver cómo instalarla
        </Button>
      ) : estado.tipo !== "listo" ? null : activo ? (
        <div className="flex flex-wrap gap-2">
          <Button onClick={probar} disabled={ocupado}>
            {ocupado ? <Loader2Icon className="animate-spin" /> : <BellRingIcon />} Enviar una de prueba
          </Button>
          <Button variant="outline" onClick={desactivar} disabled={ocupado}>
            <BellOffIcon /> Desactivar
          </Button>
        </div>
      ) : (
        <Button className="self-start" onClick={activar} disabled={ocupado}>
          {ocupado ? <Loader2Icon className="animate-spin" /> : <BellIcon />} Activar notificaciones
        </Button>
      )}
      <HojaInstalar open={verPasos} onOpenChange={setVerPasos} />
    </Card>
  );
}

function Dispositivos({ dispositivos }: { dispositivos: DispositivoFila[] }) {
  const [ocupado, startTransition] = useTransition();
  if (dispositivos.length === 0) return null;
  return (
    <Card className="gap-3">
      <h2 className="font-semibold">Dispositivos activados</h2>
      <ul className="flex flex-col divide-y">
        {dispositivos.map((d) => (
          <li key={d.id} className="flex items-center justify-between gap-3 py-2">
            <span className="min-w-0 text-sm">
              <strong className="block">{d.nombre}</strong>
              <span className="text-muted-foreground">Desde el {d.desde}</span>
            </span>
            <Button
              variant="ghost"
              size="icon"
              disabled={ocupado}
              aria-label={`Quitar ${d.nombre}`}
              onClick={() => startTransition(async () => void mostrar(await quitarDispositivo(d.endpoint)))}
            >
              <Trash2Icon />
            </Button>
          </li>
        ))}
      </ul>
    </Card>
  );
}

export function SeccionNotificaciones({
  llavePublica,
  dispositivos,
  correo,
  push,
  amigos,
}: {
  llavePublica: string | null;
  dispositivos: DispositivoFila[];
  correo: boolean;
  push: boolean;
  amigos: boolean;
}) {
  const { onSubmit, pendiente } = useAccion(guardarAvisos);
  return (
    <div className="flex max-w-xl flex-col gap-4">
      <EsteDispositivo llavePublica={llavePublica} dispositivos={dispositivos} />
      <Card className="gap-3">
        <h2 className="font-semibold">Cuando algo vence</h2>
        <p className="text-sm text-muted-foreground">
          Entre las 9 y las 10 a. m., solo los días en que vence algo que no has pagado.
        </p>
        <form onSubmit={onSubmit} className="flex flex-col gap-2">
          <Casilla name="recordatorios_push" defaultChecked={push}>
            Notificación en mis dispositivos activados
          </Casilla>
          <Casilla name="recordatorios_email" defaultChecked={correo}>
            Correo con el detalle
          </Casilla>
          <h2 className="mt-2 border-t pt-4 font-semibold">Cuando un amigo te escribe</h2>
          <p className="text-sm text-muted-foreground">
            Solicitudes, deudas por aceptar, pagos por confirmar y novedades de El parche. Llegan a tus dispositivos
            activados o, si no tienes ninguno, a tu correo. Nunca muestran nombres ni montos.
          </p>
          <Casilla name="avisos_amigos" defaultChecked={amigos}>
            Avisarme de mis amigos
          </Casilla>
          <Button type="submit" disabled={pendiente} className="mt-1 self-start">
            {pendiente ? <Loader2Icon className="animate-spin" /> : null} Guardar avisos
          </Button>
        </form>
      </Card>
      <Dispositivos dispositivos={dispositivos} />
    </div>
  );
}
