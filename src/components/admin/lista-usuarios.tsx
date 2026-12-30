"use client";

import {
  BanIcon,
  CircleCheckIcon,
  InfoIcon,
  Loader2Icon,
  LockOpenIcon,
  MailIcon,
  UserPlusIcon,
  XIcon,
} from "lucide-react";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import {
  bloquearUsuario,
  crearUsuario,
  desbloquearUsuario,
  descartarInvitacion,
  enviarRecuperacion,
} from "@/actions/admin";
import { BotonConfirmar } from "@/components/formularios/boton-confirmar";
import { HojaFormulario } from "@/components/formularios/hoja-formulario";
import { EncabezadoPagina } from "@/components/layout/encabezado-pagina";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ariaCampo, Campo } from "@/components/ui/campo";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useAccion } from "@/hooks/use-accion";
import type { EstadoAccion } from "@/lib/acciones";

export type UsuarioFila = {
  id: string;
  nombre: string | null;
  email: string;
  esSuperadmin: boolean;
  bloqueado: boolean;
  motivoBloqueo: string | null;
  bloqueadoEn: string | null;
  ultimoIngreso: string | null;
};

/** Alguien que un usuario quiso agregar como amigo y que no tiene cuenta. */
export type Invitacion = {
  id: string;
  email: string;
  nombre: string | null;
  invitado_por: string;
  created_at: string;
};

const fecha = (iso: string) =>
  new Date(iso).toLocaleString("es-CO", { dateStyle: "medium", timeStyle: "short", timeZone: "America/Bogota" });

export function ListaUsuarios({
  usuarios,
  invitaciones,
  activos,
  tope,
}: {
  usuarios: UsuarioFila[];
  invitaciones: Invitacion[];
  activos: number;
  tope: number;
}) {
  const lleno = activos >= tope;
  return (
    <div className="flex flex-col gap-6">
      <EncabezadoPagina
        titulo="Usuarios"
        descripcion={`${activos} de ${tope} cupos activos. Cada quien ve solo sus propias cuentas y movimientos.`}
        acciones={
          <HojaFormulario
            titulo="Nuevo usuario"
            descripcion="La persona crea su propia contraseña desde el correo que recibe."
            trigger={
              <Button disabled={lleno}>
                <UserPlusIcon /> Nuevo usuario
              </Button>
            }
          >
            {(cerrar) => <FormularioUsuario activos={activos} tope={tope} onListo={cerrar} />}
          </HojaFormulario>
        }
      />
      {lleno ? (
        <p className="flex items-center gap-2 rounded-xl bg-warning-soft px-4 py-3 text-sm font-semibold text-warning">
          <InfoIcon className="size-4 shrink-0" aria-hidden="true" />
          No quedan cupos. Bloquea una cuenta que ya no se use para liberar uno.
        </p>
      ) : null}
      {invitaciones.length > 0 ? (
        <section className="flex flex-col gap-2">
          <h2 className="text-xs font-extrabold tracking-wider text-muted-foreground uppercase">
            Invitaciones de tus usuarios ({invitaciones.length})
          </h2>
          <Card className="gap-0 py-1">
            <ul className="divide-y">
              {invitaciones.map((i) => (
                <FilaInvitacion key={i.id} invitacion={i} activos={activos} tope={tope} />
              ))}
            </ul>
          </Card>
        </section>
      ) : null}
      <Card className="gap-0 py-1">
        <ul className="divide-y">
          {usuarios.map((u) => (
            <Fila key={u.id} usuario={u} />
          ))}
        </ul>
      </Card>
    </div>
  );
}

function FilaInvitacion({ invitacion: i, activos, tope }: { invitacion: Invitacion; activos: number; tope: number }) {
  const [pendiente, startTransition] = useTransition();
  const quien = i.nombre ?? i.email;
  return (
    <li className="flex flex-col gap-2 py-3 lg:flex-row lg:items-center lg:justify-between" aria-label={quien}>
      <div className="flex min-w-0 flex-col">
        <span className="font-bold break-words">{quien}</span>
        {i.nombre ? <span className="text-sm break-all">{i.email}</span> : null}
        <span className="text-xs text-muted-foreground">
          La invitó {i.invitado_por} · {fecha(i.created_at)}
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <HojaFormulario
          titulo={`Crear la cuenta de ${quien}`}
          descripcion="La persona crea su propia contraseña desde el correo que recibe."
          trigger={
            <Button disabled={pendiente || activos >= tope}>
              <UserPlusIcon /> Crear cuenta
            </Button>
          }
        >
          {(cerrar) => <FormularioUsuario activos={activos} tope={tope} inicial={i} onListo={cerrar} />}
        </HojaFormulario>
        <BotonConfirmar
          etiqueta="Descartar"
          icono={<XIcon />}
          titulo={`¿Descartar la invitación a ${quien}?`}
          detalle={`${i.invitado_por} verá que su solicitud no fue aceptada.`}
          confirmar="Descartar"
          disabled={pendiente}
          onConfirmar={() =>
            startTransition(async () => {
              const r = await descartarInvitacion(i.id);
              if (r.ok) toast.success(r.mensaje);
              else toast.error(r.error);
            })
          }
        />
      </div>
    </li>
  );
}

function Fila({ usuario: u }: { usuario: UsuarioFila }) {
  const [pendiente, startTransition] = useTransition();
  const quien = u.nombre ?? u.email;

  const ejecutar = (accion: () => Promise<EstadoAccion>) =>
    startTransition(async () => {
      const r = await accion();
      if (!r.ok) toast.error(r.error ?? "Ocurrió un error inesperado.");
      else if (r.mensaje) (r.aviso ? toast.warning : toast.success)(r.mensaje);
    });

  return (
    <li className="flex flex-col gap-3 py-4 lg:flex-row lg:items-center lg:justify-between" aria-label={quien}>
      <div className="flex min-w-0 flex-col gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-bold break-words">{u.nombre ?? (u.esSuperadmin ? "Tú" : "Sin nombre")}</span>
          {u.bloqueado ? (
            <Badge variant="danger">
              <BanIcon className="size-3" aria-hidden="true" /> Bloqueado
            </Badge>
          ) : (
            <Badge variant="success">
              <CircleCheckIcon className="size-3" aria-hidden="true" /> Activo
            </Badge>
          )}
          {u.esSuperadmin ? <Badge>Superadmin</Badge> : null}
        </div>
        <span className="text-sm break-all">{u.email}</span>
        <span className="text-xs text-muted-foreground">
          {u.ultimoIngreso ? `Último ingreso: ${fecha(u.ultimoIngreso)}` : "Aún no ha entrado"}
        </span>
        {u.bloqueado && u.bloqueadoEn ? (
          <span className="text-xs text-muted-foreground">
            Bloqueado el {fecha(u.bloqueadoEn)}
            {u.motivoBloqueo ? ` · ${u.motivoBloqueo}` : ""}
          </span>
        ) : null}
      </div>

      <div className="-ml-4 flex flex-wrap items-center lg:ml-0 lg:shrink-0">
        {u.bloqueado ? (
          <BotonConfirmar
            etiqueta="Desbloquear"
            icono={pendiente ? <Loader2Icon className="animate-spin" /> : <LockOpenIcon />}
            titulo={`¿Desbloquear a ${quien}?`}
            detalle="Podrá entrar de nuevo con su contraseña y encontrará sus datos como los dejó."
            confirmar="Desbloquear"
            destructivo={false}
            disabled={pendiente}
            onConfirmar={() => ejecutar(() => desbloquearUsuario(u.id))}
          />
        ) : (
          <BotonConfirmar
            etiqueta="Correo de recuperación"
            icono={pendiente ? <Loader2Icon className="animate-spin" /> : <MailIcon />}
            titulo="¿Enviar el correo de recuperación?"
            detalle={`Llega a ${u.email} con un enlace para elegir una contraseña. Vence en 1 hora y anula cualquier enlace anterior.`}
            confirmar="Enviar correo"
            destructivo={false}
            disabled={pendiente}
            onConfirmar={() => ejecutar(() => enviarRecuperacion(u.id))}
          />
        )}
        {u.esSuperadmin || u.bloqueado ? null : (
          <HojaFormulario
            titulo={`Bloquear a ${quien}`}
            trigger={
              <Button variant="ghost" className="text-destructive" disabled={pendiente}>
                <BanIcon /> Bloquear
              </Button>
            }
          >
            {(cerrar) => <FormularioBloqueo id={u.id} onListo={cerrar} />}
          </HojaFormulario>
        )}
      </div>
    </li>
  );
}

function FormularioUsuario({
  activos,
  tope,
  inicial,
  onListo,
}: {
  activos: number;
  tope: number;
  inicial?: { nombre: string | null; email: string };
  onListo: () => void;
}) {
  const { onSubmit, pendiente, errores } = useAccion(crearUsuario, onListo);
  const [email, setEmail] = useState(inicial?.email ?? "");

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
      <Campo id="us-nombre" etiqueta="Nombre" error={errores.nombre}>
        <Input
          {...ariaCampo("us-nombre", errores.nombre)}
          name="nombre"
          defaultValue={inicial?.nombre ?? ""}
          maxLength={80}
          autoComplete="off"
          required
        />
      </Campo>
      <Campo id="us-email" etiqueta="Correo" error={errores.email}>
        <Input
          {...ariaCampo("us-email", errores.email)}
          name="email"
          type="email"
          inputMode="email"
          autoComplete="off"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
        />
      </Campo>
      <div className="grid gap-4 sm:grid-cols-2">
        <Campo id="us-celular" etiqueta="Celular (opcional)" error={errores.celular}>
          <Input
            {...ariaCampo("us-celular", errores.celular)}
            name="celular"
            type="tel"
            maxLength={20}
            autoComplete="off"
          />
        </Campo>
        <Campo id="us-ciudad" etiqueta="Ciudad (opcional)" error={errores.ciudad}>
          <Input {...ariaCampo("us-ciudad", errores.ciudad)} name="ciudad" maxLength={60} autoComplete="off" />
        </Campo>
      </div>
      <p className="rounded-lg bg-info-soft px-3 py-2 text-sm text-info">
        Al guardar se crea la cuenta y{" "}
        {email.trim() ? <strong className="break-all">{email.trim()}</strong> : "la persona"} recibe un enlace para
        crear su contraseña, válido por 1 hora. Quedarán {activos + 1} de {tope} cupos usados.
      </p>
      <Button type="submit" size="lg" disabled={pendiente}>
        {pendiente ? <Loader2Icon className="animate-spin" /> : <UserPlusIcon />} Crear y enviar correo
      </Button>
    </form>
  );
}

function FormularioBloqueo({ id, onListo }: { id: string; onListo: () => void }) {
  const { onSubmit, pendiente, errores } = useAccion(bloquearUsuario, onListo);

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
      <input type="hidden" name="user_id" value={id} />
      <Campo id="bl-motivo" etiqueta="Motivo" error={errores.motivo} ayuda="Solo lo ves tú.">
        <Textarea {...ariaCampo("bl-motivo", errores.motivo)} name="motivo" maxLength={300} required />
      </Campo>
      <p className="rounded-lg bg-warning-soft px-3 py-2 text-sm text-warning">
        Pierde el acceso de inmediato, también desde los atajos del iPhone, y deja de recibir recordatorios. Sus datos
        se conservan y puedes desbloquear la cuenta cuando quieras.
      </p>
      <Button type="submit" size="lg" variant="destructive" disabled={pendiente}>
        {pendiente ? <Loader2Icon className="animate-spin" /> : <BanIcon />} Bloquear usuario
      </Button>
    </form>
  );
}
