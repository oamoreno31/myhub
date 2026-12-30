"use client";

import {
  ArrowLeftIcon,
  ArrowRightIcon,
  BanIcon,
  CheckIcon,
  HandCoinsIcon,
  LockIcon,
  PlusIcon,
  UserMinusIcon,
  UserPlusIcon,
  XIcon,
} from "lucide-react";
import Link from "next/link";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { cancelarPagoParche, cerrarParche, quitarIntegrante, rechazarPagoParche } from "@/actions/parche";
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
import type { CategoriaBasica } from "@/lib/categorias";
import { formatearCOP } from "@/lib/domain/dinero";
import {
  cuentasClaras,
  type GastoParche,
  type PagoParche,
  type Parche,
  type PorResponderParche,
  porResponderParche,
  puedeRegistrarPago,
  quedaConfirmado,
  situacionPagoParche,
  textoEvento,
  totalesPorPersona,
  totalParche,
} from "@/lib/domain/parche";
import { cn } from "@/lib/utils";
import {
  AnularForm,
  ConfirmarPagoParcheForm,
  ContabilizarForm,
  GastoForm,
  IntegranteForm,
  PagoForm,
} from "./formularios";
import { fechaMedia, fechasParche, MiNeto } from "./piezas";

type Pestana = "gastos" | "personas" | "claras" | "auditoria";
type Hoja =
  | { tipo: "gasto" | "integrante" }
  | { tipo: "ver" | "cuenta_gasto" | "anular_gasto"; gastoId: string }
  | { tipo: "confirmar" | "cuenta_pago" | "anular_pago"; pagoId: string }
  | { tipo: "pagar"; de: string; a: string; monto: number }
  | null;

const TITULOS = {
  gasto: "Registrar un gasto",
  integrante: "Agregar a alguien",
  ver: "Gasto del parche",
  cuenta_gasto: "Un gasto que pagaste",
  anular_gasto: "Anular el gasto",
  confirmar: "Confirmar el pago",
  cuenta_pago: "Un pago que hiciste",
  anular_pago: "Anular el pago",
  pagar: "Registrar un pago",
};

const TITULO_SECCION = "text-xs font-extrabold tracking-wider text-muted-foreground uppercase";

const momento = (iso: string) =>
  new Date(iso).toLocaleString("es-CO", { dateStyle: "medium", timeStyle: "short", timeZone: "America/Bogota" });

export function DetalleParche({
  parche: p,
  amigos,
  cuentas,
  categorias,
  hoy,
}: {
  parche: Parche;
  /** Amigos míos que todavía no están en el parche. */
  amigos: { id: string; nombre: string }[];
  cuentas: CuentaSimple[];
  categorias: CategoriaBasica[];
  hoy: string;
}) {
  const [pestana, setPestana] = useState<Pestana>("gastos");
  const [hoja, setHoja] = useState<Hoja>(null);
  const [ocupado, startTransition] = useTransition();
  const cerrarHoja = () => setHoja(null);
  const ejecutar = (fn: () => Promise<EstadoAccion>) =>
    startTransition(async () => {
      const r = await fn();
      if (r.ok) toast.success(r.mensaje);
      else toast.error(r.error);
    });

  const personas = totalesPorPersona(p);
  const yo = personas.find((i) => i.id === p.yo);
  const pendientes = porResponderParche(p);
  const administra = p.soy_creador && !p.cerrado;
  const sinSaldar = p.integrantes.some((i) => i.neto !== 0) || p.pagos.some((x) => x.estado === "pendiente");
  const vigentes = p.gastos.filter((g) => !g.anulado);
  const gasto = hoja && "gastoId" in hoja ? p.gastos.find((g) => g.id === hoja.gastoId) : undefined;
  const pago = hoja && "pagoId" in hoja ? p.pagos.find((x) => x.id === hoja.pagoId) : undefined;
  const nombre = (id: string) => (id === p.yo ? "Tú" : (p.integrantes.find((i) => i.id === id)?.nombre ?? ""));

  return (
    <div className={cn("flex flex-col gap-6", ocupado && "opacity-70")}>
      <div className="flex flex-col gap-2">
        <Button asChild variant="ghost" className="-ml-4 self-start">
          <Link href="/parche">
            <ArrowLeftIcon /> Todos los parches
          </Link>
        </Button>
        <EncabezadoPagina
          titulo={p.nombre}
          descripcion={fechasParche(p)}
          acciones={
            p.cerrado ? (
              <Badge>✓ Cerrado: solo lectura</Badge>
            ) : (
              <Button onClick={() => setHoja({ tipo: "gasto" })}>
                <PlusIcon /> Registrar gasto
              </Button>
            )
          }
        />
      </div>

      <Card className="flex-row items-center justify-between gap-4">
        <div className="flex min-w-0 flex-1 flex-col gap-1 text-sm">
          <Linea etiqueta="Total" valor={formatearCOP(totalParche(p.gastos))} />
          <Linea etiqueta="Pusiste" valor={formatearCOP(yo?.puso ?? 0)} />
          <Linea etiqueta="Tu parte" valor={formatearCOP(yo?.parte ?? 0)} />
        </div>
        <span className="h-14 w-px bg-border" aria-hidden="true" />
        <MiNeto valor={yo?.neto ?? 0} cerrado={p.cerrado} />
      </Card>

      {pendientes.length > 0 ? (
        <section className="flex flex-col gap-2" aria-label="Por responder">
          <h2 className={TITULO_SECCION}>Por responder ({pendientes.length})</h2>
          {pendientes.map((x) => (
            <Pendiente
              key={x.tipo === "gasto" ? x.gasto.id : `${x.tipo}:${x.pago.id}`}
              x={x}
              nombre={nombre}
              ocupado={ocupado}
              abrir={setHoja}
              rechazar={(id) => ejecutar(() => rechazarPagoParche(id))}
            />
          ))}
        </section>
      ) : null}

      <Pestanas
        etiqueta="Secciones del parche"
        items={[
          { clave: "gastos", etiqueta: "Gastos", conteo: vigentes.length },
          { clave: "personas", etiqueta: "Quién pagó qué" },
          { clave: "claras", etiqueta: "Cuentas claras" },
          { clave: "auditoria", etiqueta: "Auditoría" },
        ]}
        valor={pestana}
        onCambio={setPestana}
      />

      <div role="tabpanel" id={`panel-${pestana}`} aria-labelledby={`tab-${pestana}`} className="flex flex-col gap-4">
        {pestana === "gastos" ? (
          p.gastos.length > 0 ? (
            <Card className="gap-0 py-2">
              <ul>
                {p.gastos.map((g) => (
                  <li key={g.id} className="border-t first:border-t-0">
                    <button
                      type="button"
                      onClick={() => setHoja({ tipo: "ver", gastoId: g.id })}
                      className="flex w-full items-center gap-3 py-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className={cn("truncate font-semibold", g.anulado && "line-through")}>{g.concepto}</span>
                        <span className="truncate text-xs text-muted-foreground">
                          {fechaMedia(g.fecha)} · {g.pagador === p.yo ? "pagaste tú" : `pagó ${nombre(g.pagador)}`}
                        </span>
                      </span>
                      <span className="flex flex-col items-end gap-1">
                        <span className={cn("font-bold whitespace-nowrap", g.anulado && "text-muted-foreground")}>
                          {formatearCOP(g.monto)}
                        </span>
                        {g.anulado ? (
                          <Badge>✕ Anulado</Badge>
                        ) : (
                          <span className="text-xs text-muted-foreground">
                            tu parte {formatearCOP(g.partes.find((x) => x.integrante === p.yo)?.monto ?? 0)}
                          </span>
                        )}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </Card>
          ) : (
            <p className="text-sm text-muted-foreground">
              Todavía no hay gastos. Registra lo que pagaste tú o lo que pagó cualquiera del grupo.
            </p>
          )
        ) : null}

        {pestana === "personas" ? (
          <>
            <Card className="gap-0 py-2">
              <ul>
                {personas.map((i) => {
                  const ajeno =
                    i.puso === 0 &&
                    !p.gastos.some((g) => g.pagador === i.id || g.partes.some((x) => x.integrante === i.id)) &&
                    !p.pagos.some((x) => x.de === i.id || x.a === i.id);
                  return (
                    <li key={i.id} className="flex flex-col gap-1 border-t py-3 first:border-t-0">
                      <div className="flex items-start justify-between gap-3">
                        <span className="flex min-w-0 flex-col items-start">
                          <span className="max-w-full truncate font-semibold">
                            {i.nombre}
                            {i.id === p.yo ? " (tú)" : ""}
                          </span>
                          <span className="text-xs text-muted-foreground">
                            {i.creador ? "Creó el parche" : i.invitado ? "No usa la app" : i.activo ? "" : "Sin acceso"}
                          </span>
                        </span>
                        <span className="flex flex-col items-end text-sm">
                          <strong className="whitespace-nowrap">Puso {formatearCOP(i.puso)}</strong>
                          <span className="text-xs whitespace-nowrap text-muted-foreground">
                            Le tocan {formatearCOP(i.parte)}
                          </span>
                        </span>
                      </div>
                      {!p.cerrado && ajeno && !i.creador && (p.soy_creador || i.id === p.yo) ? (
                        <div className="-ml-4">
                          <BotonConfirmar
                            etiqueta={i.id === p.yo ? "Salirme" : "Sacar"}
                            icono={<UserMinusIcon />}
                            titulo={i.id === p.yo ? "¿Salirte del parche?" : `¿Sacar a ${i.nombre} del parche?`}
                            detalle="Se puede porque todavía no aparece en ningún gasto."
                            confirmar={i.id === p.yo ? "Salirme" : "Sacar"}
                            disabled={ocupado}
                            onConfirmar={() => ejecutar(() => quitarIntegrante(i.id))}
                          />
                        </div>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </Card>
            {administra ? (
              <Button variant="outline" className="self-start" onClick={() => setHoja({ tipo: "integrante" })}>
                <UserPlusIcon /> Agregar a alguien
              </Button>
            ) : null}
          </>
        ) : null}

        {pestana === "claras" ? (
          <CuentasClaras p={p} nombre={nombre} ocupado={ocupado} abrir={setHoja} ejecutar={ejecutar} />
        ) : null}

        {pestana === "auditoria" ? (
          <Card className="gap-0 py-2">
            <ul>
              {p.eventos.map((e) => (
                <li key={e.id} className="flex flex-col gap-0.5 border-t py-3 text-sm first:border-t-0">
                  <span className="break-words">
                    <strong>{e.actor}</strong> {textoEvento(e)}.
                  </span>
                  {e.motivo ? <span className="break-words">Motivo: {e.motivo}</span> : null}
                  <span className="text-xs text-muted-foreground">{momento(e.fecha)}</span>
                </li>
              ))}
            </ul>
          </Card>
        ) : null}
      </div>

      {administra ? (
        <div className="border-t pt-4">
          <BotonConfirmar
            etiqueta="Cerrar el parche"
            icono={<LockIcon />}
            destructivo={sinSaldar}
            titulo={sinSaldar ? "¿Cerrar con cuentas sin saldar?" : "¿Cerrar el parche?"}
            detalle={
              (sinSaldar
                ? "Todavía hay plata por pagar o pagos sin confirmar; estos se cancelan y lo que falte ya no se podrá registrar aquí. "
                : "Todos quedaron a mano. ") +
              "El parche queda de solo lectura y no se puede reabrir. En las cuentas de cada quien, lo que se compensó entre gastos pasa de préstamo a gasto, sin cambiar los saldos."
            }
            confirmar={sinSaldar ? "Cerrar así" : "Cerrar"}
            disabled={ocupado}
            onConfirmar={() => ejecutar(() => cerrarParche(p.id, sinSaldar))}
          />
        </div>
      ) : null}

      <HojaFormulario
        titulo={hoja ? TITULOS[hoja.tipo] : ""}
        open={hoja !== null}
        onOpenChange={(v) => !v && cerrarHoja()}
      >
        {() => (
          <>
            {hoja?.tipo === "gasto" ? (
              <GastoForm parche={p} cuentas={cuentas} categorias={categorias} hoy={hoy} onGuardado={cerrarHoja} />
            ) : null}
            {hoja?.tipo === "integrante" ? (
              <IntegranteForm parcheId={p.id} amigos={amigos} onGuardado={cerrarHoja} />
            ) : null}
            {hoja?.tipo === "ver" && gasto ? (
              <VerGasto
                g={gasto}
                nombre={nombre}
                onAnular={
                  administra && !gasto.anulado ? () => setHoja({ tipo: "anular_gasto", gastoId: gasto.id }) : undefined
                }
              />
            ) : null}
            {hoja?.tipo === "cuenta_gasto" && gasto ? (
              <ContabilizarForm
                parche={p}
                gasto={gasto}
                cuentas={cuentas}
                categorias={categorias}
                onGuardado={cerrarHoja}
              />
            ) : null}
            {hoja?.tipo === "cuenta_pago" && pago ? (
              <ContabilizarForm
                parche={p}
                pago={pago}
                cuentas={cuentas}
                categorias={categorias}
                onGuardado={cerrarHoja}
              />
            ) : null}
            {hoja?.tipo === "confirmar" && pago ? (
              <ConfirmarPagoParcheForm parche={p} pago={pago} cuentas={cuentas} onGuardado={cerrarHoja} />
            ) : null}
            {hoja?.tipo === "anular_gasto" && gasto ? (
              <AnularForm
                tipo="gasto"
                id={gasto.id}
                resumen={`${gasto.concepto}: ${formatearCOP(gasto.monto)}`}
                onGuardado={cerrarHoja}
              />
            ) : null}
            {hoja?.tipo === "anular_pago" && pago ? (
              <AnularForm
                tipo="pago"
                id={pago.id}
                resumen={`${nombre(pago.de)} → ${nombre(pago.a)}: ${formatearCOP(pago.monto)}`}
                onGuardado={cerrarHoja}
              />
            ) : null}
            {hoja?.tipo === "pagar" ? (
              <PagoForm
                parche={p}
                de={hoja.de}
                a={hoja.a}
                sugerido={hoja.monto}
                cuentas={cuentas}
                categorias={categorias}
                hoy={hoy}
                onGuardado={cerrarHoja}
              />
            ) : null}
          </>
        )}
      </HojaFormulario>
    </div>
  );
}

function Pendiente({
  x,
  nombre,
  ocupado,
  abrir,
  rechazar,
}: {
  x: PorResponderParche;
  nombre: (id: string) => string;
  ocupado: boolean;
  abrir: (h: Hoja) => void;
  rechazar: (pagoId: string) => void;
}) {
  return (
    <Card className="gap-3 border-warning/40 p-4 sm:flex-row sm:items-center sm:justify-between">
      <p className="min-w-0 text-sm break-words">
        {x.tipo === "gasto" ? (
          <>
            Pagaste <strong>{x.gasto.concepto}</strong> por <strong>{formatearCOP(x.gasto.monto)}</strong>. ¿De qué
            cuenta salió?
          </>
        ) : x.tipo === "pago_hecho" ? (
          <>
            Le pagaste <strong>{formatearCOP(x.pago.monto)}</strong> a <strong>{nombre(x.pago.a)}</strong>. ¿De qué
            cuenta salió?
          </>
        ) : (
          <>
            <strong>{nombre(x.pago.de)}</strong> pagó <strong>{formatearCOP(x.pago.monto)}</strong> a{" "}
            <strong>{nombre(x.pago.a) === "Tú" ? "ti" : nombre(x.pago.a)}</strong> el {fechaMedia(x.pago.fecha)}. ¿Ya
            llegó?
          </>
        )}
      </p>
      <div className="flex shrink-0 gap-2 [&>button]:max-sm:flex-1">
        {x.tipo === "confirmar" ? (
          <>
            <Button disabled={ocupado} onClick={() => abrir({ tipo: "confirmar", pagoId: x.pago.id })}>
              <CheckIcon /> Confirmar
            </Button>
            <Button variant="outline" disabled={ocupado} onClick={() => rechazar(x.pago.id)}>
              <XIcon /> Rechazar
            </Button>
          </>
        ) : (
          <Button
            disabled={ocupado}
            onClick={() =>
              abrir(
                x.tipo === "gasto"
                  ? { tipo: "cuenta_gasto", gastoId: x.gasto.id }
                  : { tipo: "cuenta_pago", pagoId: x.pago.id },
              )
            }
          >
            Elegir la cuenta
          </Button>
        )}
      </div>
    </Card>
  );
}

function CuentasClaras({
  p,
  nombre,
  ocupado,
  abrir,
  ejecutar,
}: {
  p: Parche;
  nombre: (id: string) => string;
  ocupado: boolean;
  abrir: (h: Hoja) => void;
  ejecutar: (fn: () => Promise<EstadoAccion>) => void;
}) {
  // Con los pagos en espera ya descontados, para que nadie pague dos veces.
  const faltan = cuentasClaras(p.integrantes.map((i) => ({ id: i.id, neto: i.neto_pendiente })));
  const esperando = p.pagos.some((x) => x.estado === "pendiente");
  return (
    <>
      {faltan.length > 0 ? (
        <Card className="gap-0 py-2">
          <ul>
            {faltan.map((t) => (
              <li key={`${t.de}:${t.a}`} className="flex flex-col gap-2 border-t py-3 first:border-t-0">
                <div className="flex items-center justify-between gap-3">
                  <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-sm">
                    <strong className="break-words">{nombre(t.de)}</strong>
                    <span className="text-muted-foreground">{t.de === p.yo ? "le debes a" : "le debe a"}</span>
                    <strong className="break-words">{t.a === p.yo ? "ti" : nombre(t.a)}</strong>
                  </span>
                  <strong className="whitespace-nowrap">{formatearCOP(t.monto)}</strong>
                </div>
                {!p.cerrado && puedeRegistrarPago(p, t.de, t.a) ? (
                  <Button
                    className="self-start"
                    variant={t.de === p.yo ? "default" : "outline"}
                    onClick={() => abrir({ tipo: "pagar", ...t })}
                  >
                    <HandCoinsIcon />{" "}
                    {t.de === p.yo
                      ? "Ya pagué"
                      : t.a === p.yo
                        ? "Ya me pagó"
                        : quedaConfirmado(p, t.a)
                          ? "Ya recibió"
                          : "Ya pagó"}
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        </Card>
      ) : (
        <p className="text-sm">
          {esperando
            ? "… Todo está pagado, pero falta confirmar algunos pagos."
            : p.gastos.some((g) => !g.anulado)
              ? "✓ Todos están a mano."
              : "Cuando haya gastos, aquí verás quién le debe a quién."}
        </p>
      )}
      {faltan.length > 1 ? (
        <p className="text-xs text-muted-foreground">
          Las deudas se cruzan para hacer menos pagos: puede que le pagues a alguien distinto de quien puso la plata.
        </p>
      ) : null}
      {p.pagos.length > 0 ? (
        <section className="flex flex-col gap-2">
          <h2 className={TITULO_SECCION}>Pagos ({p.pagos.length})</h2>
          <Card className="gap-0 py-2">
            <ul>
              {p.pagos.map((x) => (
                <FilaPago key={x.id} x={x} nombre={nombre}>
                  {x.puedo_cancelar ? (
                    <Button
                      variant="ghost"
                      className="-ml-4 self-start"
                      disabled={ocupado}
                      onClick={() => ejecutar(() => cancelarPagoParche(x.id))}
                    >
                      <XIcon /> Cancelar este pago
                    </Button>
                  ) : p.soy_creador && !p.cerrado && (x.estado === "confirmado" || x.estado === "pendiente") ? (
                    <Button
                      variant="ghost"
                      className="-ml-4 self-start text-destructive"
                      disabled={ocupado}
                      onClick={() => abrir({ tipo: "anular_pago", pagoId: x.id })}
                    >
                      <BanIcon /> Anular
                    </Button>
                  ) : null}
                </FilaPago>
              ))}
            </ul>
          </Card>
        </section>
      ) : null}
    </>
  );
}

function FilaPago({
  x,
  nombre,
  children,
}: {
  x: PagoParche;
  nombre: (id: string) => string;
  children: React.ReactNode;
}) {
  const s = situacionPagoParche(x.estado);
  return (
    <li className="flex flex-col gap-1 border-t py-3 first:border-t-0">
      <div className="flex items-start justify-between gap-3">
        <span className="flex min-w-0 flex-col items-start gap-1">
          <span className="flex flex-wrap items-center gap-1 text-sm font-semibold">
            {nombre(x.de)} <ArrowRightIcon className="size-3.5" aria-label="a" /> {nombre(x.a)}
          </span>
          <span className="text-xs text-muted-foreground">{fechaMedia(x.fecha)}</span>
        </span>
        <span className="flex flex-col items-end gap-1">
          <strong className={cn("whitespace-nowrap", x.estado !== "confirmado" && "text-muted-foreground")}>
            {formatearCOP(x.monto)}
          </strong>
          <Badge variant={s.variante}>
            {s.simbolo} {s.etiqueta}
          </Badge>
        </span>
      </div>
      {children}
    </li>
  );
}

function VerGasto({ g, nombre, onAnular }: { g: GastoParche; nombre: (id: string) => string; onAnular?: () => void }) {
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2 rounded-xl bg-muted/70 px-4 py-3 text-sm">
        <div className="flex items-start justify-between gap-2">
          <span className="min-w-0 text-lg font-bold break-words">{g.concepto}</span>
          <span className="text-lg font-bold whitespace-nowrap">{formatearCOP(g.monto)}</span>
        </div>
        {g.anulado ? <span className="font-semibold">✕ Anulado: el motivo está en Auditoría.</span> : null}
        <Linea etiqueta="Pagó" valor={nombre(g.pagador)} />
        <Linea etiqueta="Fecha" valor={fechaMedia(g.fecha)} />
        <Linea etiqueta="Lo registró" valor={g.registrado_por} />
        {g.mi_conta ? (
          <Linea
            etiqueta="En tus cuentas"
            valor={
              { cuenta: "✓ contabilizado", sin_cuenta: "registrado aparte", pendiente: "! falta elegir la cuenta" }[
                g.mi_conta
              ]
            }
          />
        ) : null}
      </div>
      <section className="flex flex-col gap-2 text-sm">
        <h3 className={TITULO_SECCION}>Entre quiénes se dividió</h3>
        {g.partes.map((x) => (
          <Linea key={x.integrante} etiqueta={nombre(x.integrante)} valor={formatearCOP(x.monto)} />
        ))}
      </section>
      {onAnular ? (
        <Button variant="ghost" className="self-start text-destructive" onClick={onAnular}>
          <BanIcon /> Anular este gasto
        </Button>
      ) : null}
    </div>
  );
}
