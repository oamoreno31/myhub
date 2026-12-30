"use client";

import {
  BanIcon,
  CheckIcon,
  HandCoinsIcon,
  PlusIcon,
  UserMinusIcon,
  UserPlusIcon,
  UsersIcon,
  XIcon,
} from "lucide-react";
import Link from "next/link";
import { type ReactNode, useState, useTransition } from "react";
import { toast } from "sonner";
import {
  anularDeudaCompartida,
  cancelarDeudaCompartida,
  cancelarPagoCompartido,
  quitarAmistad,
  rechazarDeudaCompartida,
  rechazarPagoCompartido,
  responderAmistad,
} from "@/actions/amigos";
import type { CuentaSimple } from "@/components/deudas/formularios";
import { BotonConfirmar } from "@/components/formularios/boton-confirmar";
import { HojaFormulario } from "@/components/formularios/hoja-formulario";
import { Linea } from "@/components/formularios/vista-previa";
import { EncabezadoPagina } from "@/components/layout/encabezado-pagina";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Pestanas } from "@/components/ui/pestanas";
import type { EstadoAccion } from "@/lib/acciones";
import {
  type Amistad,
  type DeudaCompartida,
  disponibleParaPagar,
  netoConAmigo,
  type PorResponder,
  porResponder,
  situacionDeuda,
  situacionPago,
  tiempoRestante,
} from "@/lib/domain/compartidas";
import { formatearCOP } from "@/lib/domain/dinero";
import { cn } from "@/lib/utils";
import { AceptarDeudaForm, AmigoForm, ConfirmarPagoForm, DeudaCompartidaForm, PagoCompartidoForm } from "./formularios";

type Pestana = "deudas" | "amigos";
type Hoja =
  | { tipo: "amigo" }
  | { tipo: "nueva"; amigoId?: string }
  | { tipo: "detalle" | "aceptar" | "pagar"; deudaId: string }
  | { tipo: "confirmar"; deudaId: string; pagoId: string }
  | null;
type Ejecutar = (fn: () => Promise<EstadoAccion>, despues?: () => void) => void;

const fechaMedia = (iso: string) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString("es-CO", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });

const TITULO_SECCION = "text-xs font-extrabold tracking-wider text-muted-foreground uppercase";

export function PantallaAmigos({
  amistades,
  deudas,
  cuentas,
  hoy,
  ahora,
  deudaInicial,
}: {
  amistades: Amistad[];
  deudas: DeudaCompartida[];
  cuentas: CuentaSimple[];
  hoy: string;
  ahora: number;
  deudaInicial?: string;
}) {
  const [pestana, setPestana] = useState<Pestana>("deudas");
  const [hoja, setHoja] = useState<Hoja>(deudaInicial ? { tipo: "detalle", deudaId: deudaInicial } : null);
  const [ocupado, startTransition] = useTransition();
  const cerrar = () => setHoja(null);
  const ejecutar: Ejecutar = (fn, despues) =>
    startTransition(async () => {
      const r = await fn();
      if (r.ok) {
        toast.success(r.mensaje);
        despues?.();
      } else toast.error(r.error);
    });

  const amigos = amistades.flatMap((a) =>
    a.estado === "aceptada" && a.amigo_id
      ? [{ id: a.amigo_id, nombre: a.nombre, email: a.email, amistadId: a.id }]
      : [],
  );
  const enviadas = amistades.filter((a) => a.enviada && a.estado !== "aceptada");
  const pendientes = porResponder(amistades, deudas);
  const abiertas = deudas.filter((d) => situacionDeuda(d).abierta);
  const historial = deudas.filter((d) => !situacionDeuda(d).abierta);
  const deuda = hoja && "deudaId" in hoja ? deudas.find((d) => d.id === hoja.deudaId) : undefined;
  const pago = hoja?.tipo === "confirmar" ? deuda?.pagos.find((p) => p.id === hoja.pagoId) : undefined;

  const titulo =
    hoja?.tipo === "amigo"
      ? "Agregar un amigo"
      : hoja?.tipo === "nueva"
        ? "Nueva deuda con un amigo"
        : hoja?.tipo === "aceptar"
          ? "Aceptar la deuda"
          : hoja?.tipo === "pagar"
            ? deuda?.me_deben
              ? `Pago de ${deuda.amigo}`
              : `Pago a ${deuda?.amigo ?? ""}`
            : hoja?.tipo === "confirmar"
              ? "Confirmar el pago"
              : deuda?.me_deben
                ? `${deuda.amigo} te debe`
                : `Le debes a ${deuda?.amigo ?? ""}`;

  return (
    <div className={cn("flex flex-col gap-6", ocupado && "opacity-70")}>
      <EncabezadoPagina
        titulo="Amigos"
        descripcion="Deudas con personas que también usan Plata Clara. Cuentan solo cuando los dos están de acuerdo."
        acciones={
          <>
            {amigos.length > 0 ? (
              <Button onClick={() => setHoja({ tipo: "nueva" })}>
                <PlusIcon /> Nueva deuda
              </Button>
            ) : null}
            <Button variant={amigos.length > 0 ? "outline" : "default"} onClick={() => setHoja({ tipo: "amigo" })}>
              <UserPlusIcon /> Agregar amigo
            </Button>
          </>
        }
      />

      {pendientes.length > 0 ? (
        <section className="flex flex-col gap-2" aria-label="Por responder">
          <h2 className={TITULO_SECCION}>Por responder ({pendientes.length})</h2>
          {pendientes.map((x) => (
            <TarjetaPendiente
              key={`${x.tipo}:${x.id}`}
              x={x}
              ahora={ahora}
              ocupado={ocupado}
              ejecutar={ejecutar}
              abrir={setHoja}
            />
          ))}
        </section>
      ) : null}

      <Pestanas
        etiqueta="Secciones de amigos"
        items={[
          { clave: "deudas", etiqueta: "Deudas", conteo: abiertas.length },
          { clave: "amigos", etiqueta: "Mis amigos", conteo: amigos.length },
        ]}
        valor={pestana}
        onCambio={setPestana}
      />

      <div role="tabpanel" id={`panel-${pestana}`} aria-labelledby={`tab-${pestana}`} className="flex flex-col gap-4">
        {pestana === "deudas" ? (
          <>
            {abiertas.length > 0 ? (
              <ListaDeudas deudas={abiertas} onAbrir={(id) => setHoja({ tipo: "detalle", deudaId: id })} />
            ) : (
              <Vacio
                icono={<HandCoinsIcon className="size-6" aria-hidden="true" />}
                titulo="No tienes deudas con tus amigos"
                texto={
                  amigos.length > 0
                    ? "Registra lo que le prestaste a un amigo o lo que te prestó. Cuando acepte, cada uno lo verá en su lado."
                    : "Primero agrega a la persona por su correo. Cuando acepte, podrán registrar deudas entre ustedes."
                }
              />
            )}
            {historial.length > 0 ? (
              <details className="flex flex-col">
                <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold text-muted-foreground">
                  Historial ({historial.length})
                </summary>
                <ListaDeudas deudas={historial} onAbrir={(id) => setHoja({ tipo: "detalle", deudaId: id })} />
              </details>
            ) : null}
            <p className="text-sm text-muted-foreground">
              Lo que debes o te debe alguien que no usa la app se registra en{" "}
              <Link href="/deudas" className="font-semibold text-primary hover:underline">
                Deudas y préstamos
              </Link>
              .
            </p>
          </>
        ) : (
          <>
            {amigos.length > 0 ? (
              <Card className="gap-0 py-2">
                <ul>
                  {amigos.map((a) => (
                    <li key={a.id} className="flex flex-col gap-1 border-t py-3 first:border-t-0">
                      <div className="flex items-start justify-between gap-3">
                        <span className="flex min-w-0 flex-col">
                          <span className="truncate font-semibold">{a.nombre}</span>
                          <span className="truncate text-xs text-muted-foreground">{a.email}</span>
                        </span>
                        <Neto valor={netoConAmigo(deudas, a.id)} />
                      </div>
                      <div className="-ml-4 flex flex-wrap">
                        <Button variant="ghost" onClick={() => setHoja({ tipo: "nueva", amigoId: a.id })}>
                          <PlusIcon /> Nueva deuda
                        </Button>
                        <BotonConfirmar
                          etiqueta="Quitar"
                          icono={<UserMinusIcon />}
                          titulo={`¿Quitar a ${a.nombre} de tus amigos?`}
                          detalle="No podrán registrar deudas nuevas entre ustedes. El historial se conserva."
                          confirmar="Quitar"
                          disabled={ocupado}
                          onConfirmar={() => ejecutar(() => quitarAmistad(a.amistadId))}
                        />
                      </div>
                    </li>
                  ))}
                </ul>
              </Card>
            ) : (
              <Vacio
                icono={<UsersIcon className="size-6" aria-hidden="true" />}
                titulo="Aún no tienes amigos aquí"
                texto="Agrégalos por su correo. Solo verán las deudas que tengan contigo, nunca tus cuentas."
              />
            )}
            {enviadas.length > 0 ? (
              <section className="flex flex-col gap-2">
                <h2 className={TITULO_SECCION}>Solicitudes enviadas</h2>
                <Card className="gap-0 py-2">
                  <ul>
                    {enviadas.map((a) => (
                      <li key={a.id} className="flex items-center justify-between gap-3 border-t py-2 first:border-t-0">
                        <span className="flex min-w-0 flex-col items-start gap-1">
                          <span className="max-w-full truncate text-sm font-semibold">{a.nombre}</span>
                          <Badge variant={a.estado === "pendiente" ? "warning" : "danger"}>
                            {a.estado === "pendiente" ? "… Sin respuesta" : "✕ No aceptada"}
                          </Badge>
                        </span>
                        {a.estado === "pendiente" ? (
                          <Button
                            variant="ghost"
                            disabled={ocupado}
                            aria-label={`Cancelar la solicitud a ${a.nombre}`}
                            onClick={() => ejecutar(() => quitarAmistad(a.id))}
                          >
                            <XIcon /> Cancelar
                          </Button>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                </Card>
              </section>
            ) : null}
          </>
        )}
      </div>

      <HojaFormulario titulo={titulo} open={hoja !== null} onOpenChange={(v) => !v && cerrar()}>
        {() => (
          <>
            {hoja?.tipo === "amigo" ? <AmigoForm onGuardado={cerrar} /> : null}
            {hoja?.tipo === "nueva" ? (
              <DeudaCompartidaForm
                amigos={amigos}
                amigoId={hoja.amigoId}
                cuentas={cuentas}
                hoy={hoy}
                onGuardado={cerrar}
              />
            ) : null}
            {deuda && hoja?.tipo === "aceptar" ? (
              <>
                <Resumen d={deuda} />
                <AceptarDeudaForm deuda={deuda} cuentas={cuentas} onGuardado={cerrar} />
              </>
            ) : null}
            {deuda && hoja?.tipo === "pagar" ? (
              <PagoCompartidoForm deuda={deuda} cuentas={cuentas} hoy={hoy} onGuardado={cerrar} />
            ) : null}
            {deuda && pago ? (
              <ConfirmarPagoForm deuda={deuda} pago={pago} cuentas={cuentas} onGuardado={cerrar} />
            ) : null}
            {deuda && hoja?.tipo === "detalle" ? (
              <Detalle d={deuda} ocupado={ocupado} ejecutar={ejecutar} abrir={setHoja} />
            ) : null}
          </>
        )}
      </HojaFormulario>
    </div>
  );
}

function Vacio({ icono, titulo, texto }: { icono: ReactNode; titulo: string; texto: string }) {
  return (
    <Card className="items-center gap-3 py-10 text-center">
      <span className="flex size-12 items-center justify-center rounded-2xl bg-accent text-accent-foreground">
        {icono}
      </span>
      <span className="font-bold">{titulo}</span>
      <span className="max-w-md text-sm text-muted-foreground">{texto}</span>
    </Card>
  );
}

function Neto({ valor }: { valor: number }) {
  if (valor === 0) return <span className="text-sm whitespace-nowrap text-muted-foreground">✓ A mano</span>;
  return (
    <span className="flex flex-col items-end">
      <span className={cn("font-bold whitespace-nowrap", valor > 0 ? "text-success" : "text-destructive")}>
        {formatearCOP(Math.abs(valor))}
      </span>
      <span className="text-xs text-muted-foreground">{valor > 0 ? "te debe" : "le debes"}</span>
    </span>
  );
}

function ListaDeudas({ deudas, onAbrir }: { deudas: DeudaCompartida[]; onAbrir: (id: string) => void }) {
  return (
    <Card className="gap-0 py-2">
      <ul>
        {deudas.map((d) => {
          const s = situacionDeuda(d);
          return (
            <li key={d.id} className="border-t first:border-t-0">
              <button
                type="button"
                onClick={() => onAbrir(d.id)}
                className="flex w-full items-center gap-3 py-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate font-semibold">{d.amigo}</span>
                  <span className={cn("text-xs font-semibold", d.me_deben ? "text-success" : "text-destructive")}>
                    {d.me_deben ? "↓ Me debe" : "↑ Le debo"}
                  </span>
                  <span className="truncate text-xs text-muted-foreground">
                    {[fechaMedia(d.fecha), d.nota].filter(Boolean).join(" · ")}
                  </span>
                </span>
                <span className="flex flex-col items-end gap-1">
                  <span className="font-bold whitespace-nowrap">
                    {formatearCOP(d.estado === "aceptada" && d.saldo > 0 ? d.saldo : d.monto)}
                  </span>
                  <Badge variant={s.variante}>
                    {s.simbolo} {s.etiqueta}
                  </Badge>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

/** Algo que espera mi respuesta, con el efecto en una frase y las dos opciones. */
function TarjetaPendiente({
  x,
  ahora,
  ocupado,
  ejecutar,
  abrir,
}: {
  x: PorResponder;
  ahora: number;
  ocupado: boolean;
  ejecutar: Ejecutar;
  abrir: (h: Hoja) => void;
}) {
  const p = {
    amistad: () => {
      const a = (x as Extract<PorResponder, { tipo: "amistad" }>).amistad;
      return {
        texto: (
          <>
            <strong>{a.nombre}</strong> quiere agregarte como amigo.
          </>
        ),
        detalle: a.email,
        si: "Aceptar",
        aceptar: () => ejecutar(() => responderAmistad(a.id, true)),
        rechazar: () => ejecutar(() => responderAmistad(a.id, false)),
      };
    },
    deuda: () => {
      const d = (x as Extract<PorResponder, { tipo: "deuda" }>).deuda;
      return {
        texto: (
          <>
            <strong>{d.amigo}</strong> dice que {d.me_deben ? "te debe" : "le debes"}{" "}
            <strong>{formatearCOP(d.monto)}</strong>.
          </>
        ),
        detalle: [fechaMedia(d.fecha), d.nota, tiempoRestante(d.vence_en, ahora)].filter(Boolean).join(" · "),
        si: "Aceptar",
        aceptar: () => abrir({ tipo: "aceptar", deudaId: d.id }),
        rechazar: () => ejecutar(() => rechazarDeudaCompartida(d.id)),
      };
    },
    pago: () => {
      const { deuda: d, pago } = x as Extract<PorResponder, { tipo: "pago" }>;
      return {
        texto: (
          <>
            <strong>{d.amigo}</strong> dice que {d.me_deben ? "te pagó" : "recibió de ti"}{" "}
            <strong>{formatearCOP(pago.monto)}</strong>.
          </>
        ),
        detalle: [fechaMedia(pago.fecha), pago.nota, tiempoRestante(pago.vence_en, ahora)].filter(Boolean).join(" · "),
        si: "Confirmar",
        aceptar: () => abrir({ tipo: "confirmar", deudaId: d.id, pagoId: pago.id }),
        rechazar: () => ejecutar(() => rechazarPagoCompartido(pago.id)),
      };
    },
    anulacion: () => {
      const d = (x as Extract<PorResponder, { tipo: "anulacion" }>).deuda;
      return {
        texto: (
          <>
            <strong>{d.amigo}</strong> pide anular la deuda de <strong>{formatearCOP(d.monto)}</strong>.
          </>
        ),
        detalle: "Si aceptas, se quita de las cuentas de los dos.",
        si: "Anular",
        aceptar: () => ejecutar(() => anularDeudaCompartida(d.id, true)),
        rechazar: () => ejecutar(() => anularDeudaCompartida(d.id, false)),
      };
    },
  }[x.tipo]();

  return (
    <Card className="gap-3 border-warning/40 p-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex min-w-0 flex-col gap-0.5">
        <p className="text-sm break-words">{p.texto}</p>
        <p className="text-xs break-words text-muted-foreground">{p.detalle}</p>
      </div>
      <div className="flex shrink-0 gap-2 [&>button]:max-sm:flex-1">
        <Button onClick={p.aceptar} disabled={ocupado}>
          <CheckIcon /> {p.si}
        </Button>
        <Button variant="outline" onClick={p.rechazar} disabled={ocupado}>
          <XIcon /> {x.tipo === "anulacion" ? "Dejarla" : "Rechazar"}
        </Button>
      </div>
    </Card>
  );
}

function Resumen({ d }: { d: DeudaCompartida }) {
  const s = situacionDeuda(d);
  return (
    <div className="flex flex-col gap-2 rounded-xl bg-muted/70 px-4 py-3 text-sm">
      <div className="flex items-center justify-between gap-2">
        <span className="text-lg font-bold">{formatearCOP(d.estado === "aceptada" ? d.saldo : d.monto)}</span>
        <Badge variant={s.variante}>
          {s.simbolo} {s.etiqueta}
        </Badge>
      </div>
      <Linea
        etiqueta={d.me_deben ? "Le prestaste" : "Te prestó"}
        valor={`${formatearCOP(d.monto)} el ${fechaMedia(d.fecha)}`}
      />
      {d.fecha_esperada ? <Linea etiqueta="Se paga el" valor={fechaMedia(d.fecha_esperada)} /> : null}
      <Linea etiqueta="La registró" valor={d.creada_por_mi ? "Tú" : d.amigo} />
      {d.nota ? <span className="break-words text-muted-foreground">{d.nota}</span> : null}
    </div>
  );
}

function Detalle({
  d,
  ocupado,
  ejecutar,
  abrir,
}: {
  d: DeudaCompartida;
  ocupado: boolean;
  ejecutar: Ejecutar;
  abrir: (h: Hoja) => void;
}) {
  const vigente = d.estado === "aceptada" && d.saldo > 0;
  const conPagos = d.pagos.some((p) => p.estado === "confirmado");
  return (
    <div className="flex flex-col gap-4">
      <Resumen d={d} />

      {d.estado === "pendiente" ? (
        d.creada_por_mi ? (
          <BotonConfirmar
            etiqueta="Cancelar la deuda"
            icono={<XIcon />}
            titulo="¿Cancelar esta deuda?"
            detalle={`${d.amigo} ya no podrá aceptarla. No se había contabilizado nada.`}
            confirmar="Cancelar la deuda"
            disabled={ocupado}
            onConfirmar={() => ejecutar(() => cancelarDeudaCompartida(d.id))}
          />
        ) : (
          <div className="flex gap-2">
            <Button className="flex-1" onClick={() => abrir({ tipo: "aceptar", deudaId: d.id })} disabled={ocupado}>
              <CheckIcon /> Aceptar
            </Button>
            <Button
              variant="outline"
              className="flex-1"
              disabled={ocupado}
              onClick={() => ejecutar(() => rechazarDeudaCompartida(d.id))}
            >
              <XIcon /> Rechazar
            </Button>
          </div>
        )
      ) : null}

      {vigente && disponibleParaPagar(d) > 0 ? (
        <Button onClick={() => abrir({ tipo: "pagar", deudaId: d.id })}>
          <HandCoinsIcon /> {d.me_deben ? "Registrar que me pagó" : "Registrar que le pagué"}
        </Button>
      ) : null}

      {d.estado === "aceptada" ? (
        <section className="flex flex-col gap-1">
          <h3 className={TITULO_SECCION}>Pagos ({d.pagos.length})</h3>
          {d.pagos.length === 0 ? (
            <p className="text-sm text-muted-foreground">Todavía no hay pagos.</p>
          ) : (
            <ul>
              {d.pagos.map((p) => {
                const s = situacionPago(p);
                return (
                  <li key={p.id} className="flex flex-col gap-1 border-t py-2 text-sm">
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex min-w-0 flex-col items-start gap-1">
                        <span className="font-semibold">{fechaMedia(p.fecha)}</span>
                        <Badge variant={s.variante}>
                          {s.simbolo} {s.etiqueta}
                        </Badge>
                      </span>
                      <strong className={cn("whitespace-nowrap", p.estado !== "confirmado" && "text-muted-foreground")}>
                        {formatearCOP(p.monto)}
                      </strong>
                    </div>
                    {p.nota ? <span className="text-xs break-words text-muted-foreground">{p.nota}</span> : null}
                    {p.estado !== "pendiente" ? null : p.registrado_por_mi ? (
                      <Button
                        variant="ghost"
                        className="-ml-4 self-start"
                        disabled={ocupado}
                        onClick={() => ejecutar(() => cancelarPagoCompartido(p.id))}
                      >
                        <XIcon /> Cancelar este pago
                      </Button>
                    ) : (
                      <div className="flex gap-2">
                        <Button
                          disabled={ocupado}
                          onClick={() => abrir({ tipo: "confirmar", deudaId: d.id, pagoId: p.id })}
                        >
                          <CheckIcon /> Confirmar
                        </Button>
                        <Button
                          variant="outline"
                          disabled={ocupado}
                          onClick={() => ejecutar(() => rechazarPagoCompartido(p.id))}
                        >
                          <XIcon /> Rechazar
                        </Button>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      ) : null}

      {d.anulacion === "mia" ? (
        <div className="flex flex-col items-start gap-1 rounded-xl bg-warning-soft px-4 py-3 text-sm">
          <span className="font-semibold">… Pediste anularla. Falta que {d.amigo} confirme.</span>
          <Button
            variant="ghost"
            className="-ml-4"
            disabled={ocupado}
            onClick={() => ejecutar(() => anularDeudaCompartida(d.id, false))}
          >
            Retirar la petición
          </Button>
        </div>
      ) : vigente && !conPagos ? (
        <BotonConfirmar
          etiqueta={d.anulacion === "suya" ? `Anular, como pidió ${d.amigo}` : "Pedir anularla"}
          icono={<BanIcon />}
          titulo="¿Anular esta deuda?"
          detalle={
            d.anulacion === "suya"
              ? "Se quita de las cuentas de los dos, como si no se hubiera registrado."
              : `Sirve si quedó mal registrada. ${d.amigo} también debe confirmarlo; mientras tanto sigue vigente.`
          }
          confirmar="Anular"
          disabled={ocupado}
          onConfirmar={() => ejecutar(() => anularDeudaCompartida(d.id, true))}
        />
      ) : null}
    </div>
  );
}
