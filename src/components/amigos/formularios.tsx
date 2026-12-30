"use client";

import { useState } from "react";
import {
  aceptarDeudaCompartida,
  confirmarPagoCompartido,
  crearDeudaCompartida,
  registrarPagoCompartido,
  solicitarAmistad,
} from "@/actions/amigos";
import type { CuentaSimple } from "@/components/deudas/formularios";
import { MontoInput } from "@/components/formularios/monto-input";
import { BotonGuardar, Linea, Segmentos, VistaPrevia } from "@/components/formularios/vista-previa";
import { ariaCampo, Campo } from "@/components/ui/campo";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { useAccion } from "@/hooks/use-accion";
import { cuentaPorDefecto } from "@/lib/cuentas";
import { type DeudaCompartida, disponibleParaPagar, type PagoCompartido } from "@/lib/domain/compartidas";
import { formatearCOP } from "@/lib/domain/dinero";

/** Cuenta propia. `opcional` agrega "No mover ninguna cuenta", para deudas que ya venían de antes. */
export function CampoCuenta({
  id,
  etiqueta,
  cuentas,
  valor,
  onCambio,
  error,
  opcional,
}: {
  id: string;
  etiqueta: string;
  cuentas: CuentaSimple[];
  valor: string;
  onCambio: (id: string) => void;
  error?: string;
  opcional?: boolean;
}) {
  return (
    <Campo
      id={id}
      etiqueta={etiqueta}
      error={error}
      ayuda={
        opcional && !valor
          ? "Solo se registra lo que se debe. Úsalo si la plata ya se había movido antes."
          : "La otra persona no ve qué cuenta usas."
      }
    >
      <Select {...ariaCampo(id, error)} name="cuenta_id" value={valor} onChange={(e) => onCambio(e.target.value)}>
        {cuentas.map((c) => (
          <option key={c.id} value={c.id}>
            {c.nombre}
          </option>
        ))}
        {opcional ? <option value="">No mover ninguna cuenta</option> : null}
      </Select>
    </Campo>
  );
}

/** Saldo de la cuenta después de que entre (+) o salga (−) la plata. */
export function LineaSaldo({ cuenta, cambio }: { cuenta?: CuentaSimple; cambio: number }) {
  return cuenta ? (
    <Linea etiqueta={`Saldo de ${cuenta.nombre} después`} valor={formatearCOP(cuenta.saldo + cambio)} />
  ) : (
    <Linea etiqueta="Tus cuentas" valor="no se mueven" />
  );
}

export function AmigoForm({ onGuardado }: { onGuardado: () => void }) {
  const { onSubmit, pendiente, errores } = useAccion(solicitarAmistad, onGuardado);
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
      <Campo id="amigo-email" etiqueta="Su correo" error={errores.email}>
        <Input
          {...ariaCampo("amigo-email", errores.email)}
          name="email"
          type="email"
          inputMode="email"
          autoComplete="off"
          autoCapitalize="none"
          maxLength={254}
          autoFocus
        />
      </Campo>
      <Campo id="amigo-nombre" etiqueta="Su nombre (opcional)" error={errores.nombre}>
        <Input {...ariaCampo("amigo-nombre", errores.nombre)} name="nombre" autoComplete="off" maxLength={80} />
      </Campo>
      <VistaPrevia>
        <span>
          Si ya usa Plata Clara, le llega tu solicitud. Si no, quien administra la app recibe la invitación y decide si
          le crea una cuenta.
        </span>
        <span className="text-xs">Tus amigos solo ven las deudas que tienen contigo, nunca tus cuentas ni saldos.</span>
      </VistaPrevia>
      <BotonGuardar pendiente={pendiente}>Enviar solicitud</BotonGuardar>
    </form>
  );
}

export function DeudaCompartidaForm({
  amigos,
  amigoId,
  cuentas,
  hoy,
  onGuardado,
}: {
  amigos: { id: string; nombre: string }[];
  amigoId?: string;
  cuentas: CuentaSimple[];
  hoy: string;
  onGuardado: () => void;
}) {
  const { onSubmit, pendiente, errores } = useAccion(crearDeudaCompartida, onGuardado);
  const [amigo, setAmigo] = useState(amigoId ?? amigos[0]?.id ?? "");
  const [sentido, setSentido] = useState<"preste" | "me_prestaron">("preste");
  const [monto, setMonto] = useState<number | null>(null);
  const [cuentaId, setCuentaId] = useState(cuentaPorDefecto(cuentas)?.id ?? "");
  const nombre = amigos.find((a) => a.id === amigo)?.nombre ?? "";
  const preste = sentido === "preste";

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
      <input type="hidden" name="sentido" value={sentido} />
      <Campo id="dc-amigo" etiqueta="Con quién" error={errores.amigo_id}>
        <Select
          {...ariaCampo("dc-amigo", errores.amigo_id)}
          name="amigo_id"
          value={amigo}
          onChange={(e) => setAmigo(e.target.value)}
        >
          {amigos.map((a) => (
            <option key={a.id} value={a.id}>
              {a.nombre}
            </option>
          ))}
        </Select>
      </Campo>
      <Segmentos
        etiqueta="Quién prestó"
        valor={sentido}
        onCambio={setSentido}
        opciones={[
          { valor: "preste", etiqueta: "Le presté", detalle: "me debe" },
          { valor: "me_prestaron", etiqueta: "Me prestó", detalle: "le debo" },
        ]}
      />
      <Campo id="dc-monto" etiqueta="Monto" error={errores.monto}>
        <MontoInput {...ariaCampo("dc-monto", errores.monto)} name="monto" grande onValor={setMonto} />
      </Campo>
      <div className="grid grid-cols-2 items-end gap-3">
        <Campo id="dc-fecha" etiqueta="Fecha" error={errores.fecha}>
          <Input {...ariaCampo("dc-fecha", errores.fecha)} type="date" name="fecha" defaultValue={hoy} max={hoy} />
        </Campo>
        <Campo id="dc-esperada" etiqueta="Se paga el (opcional)" error={errores.fecha_esperada}>
          <Input {...ariaCampo("dc-esperada", errores.fecha_esperada)} type="date" name="fecha_esperada" />
        </Campo>
      </div>
      <CampoCuenta
        id="dc-cuenta"
        etiqueta={preste ? "Salió de" : "Entró a"}
        cuentas={cuentas}
        valor={cuentaId}
        onCambio={setCuentaId}
        error={errores.cuenta_id}
        opcional
      />
      <Campo id="dc-nota" etiqueta="Nota (opcional)" error={errores.nota} ayuda="La otra persona también la ve.">
        <Input {...ariaCampo("dc-nota", errores.nota)} name="nota" maxLength={200} autoComplete="off" />
      </Campo>
      {monto ? (
        <VistaPrevia>
          <span className="font-semibold">Cuando {nombre} la acepte:</span>
          <Linea etiqueta={preste ? `${nombre} te debe` : `Le debes a ${nombre}`} valor={formatearCOP(monto)} fuerte />
          <LineaSaldo cuenta={cuentas.find((c) => c.id === cuentaId)} cambio={preste ? -monto : monto} />
          <span className="text-xs">
            Mientras tanto no cuenta para nadie. Si no responde en 2 días, se cancela sola. No es un gasto ni un
            ingreso.
          </span>
        </VistaPrevia>
      ) : null}
      <BotonGuardar pendiente={pendiente} disabled={!amigo}>
        Enviar para que la acepte
      </BotonGuardar>
    </form>
  );
}

export function AceptarDeudaForm({
  deuda: d,
  cuentas,
  onGuardado,
}: {
  deuda: DeudaCompartida;
  cuentas: CuentaSimple[];
  onGuardado: () => void;
}) {
  const { onSubmit, pendiente, errores } = useAccion(aceptarDeudaCompartida, onGuardado);
  const [cuentaId, setCuentaId] = useState(cuentaPorDefecto(cuentas)?.id ?? "");
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
      <input type="hidden" name="id" value={d.id} />
      <CampoCuenta
        id="ad-cuenta"
        etiqueta={d.me_deben ? "Salió de tu cuenta" : "Entró a tu cuenta"}
        cuentas={cuentas}
        valor={cuentaId}
        onCambio={setCuentaId}
        error={errores.cuenta_id}
        opcional
      />
      <VistaPrevia>
        <Linea
          etiqueta={d.me_deben ? `${d.amigo} te debe` : `Le debes a ${d.amigo}`}
          valor={formatearCOP(d.monto)}
          fuerte
        />
        <LineaSaldo cuenta={cuentas.find((c) => c.id === cuentaId)} cambio={d.me_deben ? -d.monto : d.monto} />
        <span className="text-xs">No es un gasto ni un ingreso: queda en Deudas y préstamos.</span>
      </VistaPrevia>
      <BotonGuardar pendiente={pendiente}>Aceptar la deuda</BotonGuardar>
    </form>
  );
}

export function PagoCompartidoForm({
  deuda: d,
  cuentas,
  hoy,
  onGuardado,
}: {
  deuda: DeudaCompartida;
  cuentas: CuentaSimple[];
  hoy: string;
  onGuardado: () => void;
}) {
  const { onSubmit, pendiente, errores } = useAccion(registrarPagoCompartido, onGuardado);
  const libre = disponibleParaPagar(d);
  const [monto, setMonto] = useState<number | null>(libre);
  const [cuentaId, setCuentaId] = useState(cuentaPorDefecto(cuentas)?.id ?? "");
  const deMas = monto !== null && monto > libre;
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
      <input type="hidden" name="deuda_id" value={d.id} />
      <Campo
        id="pc-monto"
        etiqueta={d.me_deben ? `¿Cuánto te pagó ${d.amigo}?` : "¿Cuánto pagaste?"}
        error={errores.monto}
      >
        <MontoInput
          {...ariaCampo("pc-monto", errores.monto)}
          name="monto"
          grande
          defaultValue={libre}
          onValor={setMonto}
        />
      </Campo>
      <Campo id="pc-fecha" etiqueta="Fecha" error={errores.fecha}>
        <Input
          {...ariaCampo("pc-fecha", errores.fecha)}
          type="date"
          name="fecha"
          defaultValue={hoy}
          min={d.fecha}
          max={hoy}
        />
      </Campo>
      <CampoCuenta
        id="pc-cuenta"
        etiqueta={d.me_deben ? "Entró a" : "Salió de"}
        cuentas={cuentas}
        valor={cuentaId}
        onCambio={setCuentaId}
        error={errores.cuenta_id}
      />
      <Campo id="pc-nota" etiqueta="Nota (opcional)" error={errores.nota} ayuda="La otra persona también la ve.">
        <Input {...ariaCampo("pc-nota", errores.nota)} name="nota" maxLength={200} autoComplete="off" />
      </Campo>
      {monto ? (
        <VistaPrevia tono={deMas ? "alerta" : "normal"}>
          {deMas ? (
            <span className="font-semibold">! Solo faltan {formatearCOP(libre)} por pagar.</span>
          ) : (
            <>
              <span className="font-semibold">Cuando {d.amigo} lo confirme:</span>
              <Linea etiqueta="Queda por pagar" valor={formatearCOP(d.saldo - monto)} fuerte />
              <LineaSaldo cuenta={cuentas.find((c) => c.id === cuentaId)} cambio={d.me_deben ? monto : -monto} />
            </>
          )}
        </VistaPrevia>
      ) : null}
      <BotonGuardar pendiente={pendiente} disabled={deMas || !cuentaId}>
        Enviar para que lo confirme
      </BotonGuardar>
    </form>
  );
}

export function ConfirmarPagoForm({
  deuda: d,
  pago: p,
  cuentas,
  onGuardado,
}: {
  deuda: DeudaCompartida;
  pago: PagoCompartido;
  cuentas: CuentaSimple[];
  onGuardado: () => void;
}) {
  const { onSubmit, pendiente, errores } = useAccion(confirmarPagoCompartido, onGuardado);
  const [cuentaId, setCuentaId] = useState(cuentaPorDefecto(cuentas)?.id ?? "");
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
      <input type="hidden" name="id" value={p.id} />
      <CampoCuenta
        id="cp-cuenta"
        etiqueta={d.me_deben ? "¿A qué cuenta te llegó?" : "¿De qué cuenta pagaste?"}
        cuentas={cuentas}
        valor={cuentaId}
        onCambio={setCuentaId}
        error={errores.cuenta_id}
      />
      <VistaPrevia>
        <Linea etiqueta={d.me_deben ? "Recibiste" : "Pagaste"} valor={formatearCOP(p.monto)} fuerte />
        <Linea etiqueta="Queda por pagar" valor={formatearCOP(d.saldo - p.monto)} />
        <LineaSaldo cuenta={cuentas.find((c) => c.id === cuentaId)} cambio={d.me_deben ? p.monto : -p.monto} />
      </VistaPrevia>
      <BotonGuardar pendiente={pendiente} disabled={!cuentaId}>
        Confirmar el pago
      </BotonGuardar>
    </form>
  );
}
