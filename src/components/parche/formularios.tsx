"use client";

import { useMemo, useState } from "react";
import {
  agregarIntegrante,
  anularGastoParche,
  anularPagoParche,
  confirmarPagoParche,
  contabilizarGastoParche,
  contabilizarPagoParche,
  registrarGastoParche,
  registrarPagoParche,
} from "@/actions/parche";
import { CampoCuenta, LineaSaldo } from "@/components/amigos/formularios";
import type { CuentaSimple } from "@/components/deudas/formularios";
import { MontoInput } from "@/components/formularios/monto-input";
import { BotonGuardar, Linea, Segmentos, VistaPrevia } from "@/components/formularios/vista-previa";
import { ariaCampo, Campo, Casilla } from "@/components/ui/campo";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { useAccion } from "@/hooks/use-accion";
import { type CategoriaBasica, opcionesCategorias } from "@/lib/categorias";
import { cuentaPorDefecto } from "@/lib/cuentas";
import { aCentavos, formatearCOP } from "@/lib/domain/dinero";
import { type GastoParche, type PagoParche, type Parche, quedaConfirmado, repartir } from "@/lib/domain/parche";

type Libros = { cuentas: CuentaSimple[]; categorias: CategoriaBasica[] };

const nombreDe = (p: Parche, id: string) => p.integrantes.find((i) => i.id === id)?.nombre ?? "";

/** De qué cuenta salió la plata y, si algo de eso es gasto mío, con qué categoría. */
function CamposSalida({
  cuentas,
  categorias,
  cuentaId,
  onCuenta,
  categoriaId,
  onCategoria,
  conCategoria,
  conDespues,
  errores,
}: Libros & {
  /** Id de cuenta, "" (ya lo registré aparte) o "pendiente" (lo digo después). */
  cuentaId: string;
  onCuenta: (id: string) => void;
  categoriaId: string;
  onCategoria: (id: string) => void;
  conCategoria: boolean;
  conDespues?: boolean;
  errores: Record<string, string>;
}) {
  const grupos = useMemo(() => opcionesCategorias(categorias, "gasto"), [categorias]);
  const conCuenta = cuentaId !== "" && cuentaId !== "pendiente";
  return (
    <>
      <Campo
        id="sa-cuenta"
        etiqueta="¿De qué cuenta salió?"
        error={errores.cuenta_id}
        ayuda={
          cuentaId === ""
            ? "No se mueve ninguna cuenta, para no contarlo dos veces."
            : cuentaId === "pendiente"
              ? "Te lo volveremos a preguntar en este parche."
              : "Los demás no ven qué cuenta usas."
        }
      >
        <Select
          {...ariaCampo("sa-cuenta", errores.cuenta_id)}
          value={cuentaId}
          onChange={(e) => onCuenta(e.target.value)}
        >
          {cuentas.map((c) => (
            <option key={c.id} value={c.id}>
              {c.nombre}
            </option>
          ))}
          <option value="">Ya lo registré aparte</option>
          {conDespues ? <option value="pendiente">Lo digo después</option> : null}
        </Select>
      </Campo>
      <input type="hidden" name="cuenta_id" value={conCuenta ? cuentaId : ""} />
      {conCuenta && conCategoria ? (
        <Campo id="sa-categoria" etiqueta="Categoría de tu parte" error={errores.categoria_id}>
          <Select
            {...ariaCampo("sa-categoria", errores.categoria_id)}
            name="categoria_id"
            value={categoriaId}
            onChange={(e) => onCategoria(e.target.value)}
          >
            <option value="">Elige una categoría</option>
            {grupos.map((g) => (
              <optgroup key={g.grupo} label={g.grupo}>
                {g.opciones.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.etiqueta}
                  </option>
                ))}
              </optgroup>
            ))}
          </Select>
        </Campo>
      ) : null}
    </>
  );
}

function useSalida(cuentas: CuentaSimple[]) {
  const [cuentaId, onCuenta] = useState(cuentaPorDefecto(cuentas)?.id ?? "");
  const [categoriaId, onCategoria] = useState("");
  return { cuentaId, onCuenta, categoriaId, onCategoria, cuenta: cuentas.find((c) => c.id === cuentaId) };
}

export function GastoForm({
  parche: p,
  cuentas,
  categorias,
  hoy,
  onGuardado,
}: Libros & { parche: Parche; hoy: string; onGuardado: () => void }) {
  const { onSubmit, pendiente, errores } = useAccion(registrarGastoParche, onGuardado);
  const [monto, setMonto] = useState<number | null>(null);
  const [pagador, setPagador] = useState(p.yo);
  const [modo, setModo] = useState<"iguales" | "distintos">("iguales");
  const [entre, setEntre] = useState(() => new Set(p.integrantes.map((i) => i.id)));
  const [valores, setValores] = useState<Record<string, number | null>>({});
  const salida = useSalida(cuentas);

  const total = monto ? aCentavos(monto) : 0;
  const elegidos = p.integrantes.filter((i) => entre.has(i.id));
  const iguales = elegidos.length > 0 ? repartir(total, elegidos.length) : [];
  const partes = (
    modo === "iguales"
      ? elegidos.map((i, n) => ({ integrante: i.id, c: iguales[n] }))
      : p.integrantes.map((i) => ({ integrante: i.id, c: aCentavos(valores[i.id] ?? 0) }))
  ).filter((x) => x.c > 0);
  const falta = total - partes.reduce((a, x) => a + x.c, 0);
  const mia = partes.find((x) => x.integrante === p.yo)?.c ?? 0;
  const pagueYo = pagador === p.yo;
  const quien = p.integrantes.find((i) => i.id === pagador);
  const faltaCategoria = pagueYo && Boolean(salida.cuenta) && mia > 0 && !salida.categoriaId;

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
      <input type="hidden" name="parche_id" value={p.id} />
      <input
        type="hidden"
        name="partes"
        value={JSON.stringify(partes.map((x) => ({ integrante: x.integrante, monto: x.c / 100 })))}
      />
      <input
        type="hidden"
        name="conta"
        value={!pagueYo || salida.cuentaId === "pendiente" ? "pendiente" : salida.cuentaId ? "cuenta" : "sin_cuenta"}
      />
      <Campo id="gp-concepto" etiqueta="Qué se pagó" error={errores.concepto}>
        <Input
          {...ariaCampo("gp-concepto", errores.concepto)}
          name="concepto"
          maxLength={80}
          placeholder="Ej.: Hotel"
          autoComplete="off"
          autoFocus
        />
      </Campo>
      <Campo id="gp-monto" etiqueta="Valor total" error={errores.monto}>
        <MontoInput {...ariaCampo("gp-monto", errores.monto)} name="monto" grande onValor={setMonto} />
      </Campo>
      <div className="grid grid-cols-2 items-end gap-3">
        <Campo id="gp-pagador" etiqueta="Quién pagó" error={errores.pagador}>
          <Select
            {...ariaCampo("gp-pagador", errores.pagador)}
            name="pagador"
            value={pagador}
            onChange={(e) => setPagador(e.target.value)}
          >
            {p.integrantes.map((i) => (
              <option key={i.id} value={i.id}>
                {i.id === p.yo ? "Yo" : i.nombre}
              </option>
            ))}
          </Select>
        </Campo>
        <Campo id="gp-fecha" etiqueta="Fecha" error={errores.fecha}>
          <Input {...ariaCampo("gp-fecha", errores.fecha)} type="date" name="fecha" defaultValue={hoy} max={hoy} />
        </Campo>
      </div>
      <Segmentos
        etiqueta="Cómo se divide"
        valor={modo}
        onCambio={setModo}
        opciones={[
          { valor: "iguales", etiqueta: "Partes iguales" },
          { valor: "distintos", etiqueta: "Valores distintos" },
        ]}
      />
      <fieldset className="flex flex-col">
        <legend className="mb-1 text-sm font-semibold">
          {modo === "iguales" ? "Entre quiénes" : "Cuánto le toca a cada quien"}
        </legend>
        {p.integrantes.map((i) => {
          const nombre = i.id === p.yo ? "Yo" : i.nombre;
          return modo === "iguales" ? (
            <div key={i.id} className="flex items-center justify-between gap-3">
              <Casilla
                className="min-w-0 flex-1 break-words"
                checked={entre.has(i.id)}
                onChange={(e) => {
                  const nuevo = new Set(entre);
                  if (e.target.checked) nuevo.add(i.id);
                  else nuevo.delete(i.id);
                  setEntre(nuevo);
                }}
              >
                {nombre}
              </Casilla>
              {total > 0 && entre.has(i.id) ? (
                <span className="text-sm whitespace-nowrap text-muted-foreground">
                  {formatearCOP(iguales[elegidos.indexOf(i)] / 100)}
                </span>
              ) : null}
            </div>
          ) : (
            <div key={i.id} className="grid grid-cols-2 items-center gap-3 py-1">
              <label htmlFor={`gp-parte-${i.id}`} className="min-w-0 truncate text-sm font-semibold">
                {nombre}
              </label>
              <MontoInput
                id={`gp-parte-${i.id}`}
                name={`parte-${i.id}`}
                defaultValue={valores[i.id]}
                onValor={(v) => setValores((a) => ({ ...a, [i.id]: v }))}
              />
            </div>
          );
        })}
        {errores.partes ? <p className="text-xs font-semibold text-destructive">{errores.partes}</p> : null}
      </fieldset>
      {pagueYo ? (
        <CamposSalida
          cuentas={cuentas}
          categorias={categorias}
          {...salida}
          conCategoria={mia > 0}
          conDespues
          errores={errores}
        />
      ) : null}
      {total > 0 ? (
        <VistaPrevia tono={falta !== 0 ? "alerta" : "normal"}>
          {falta !== 0 ? (
            <span className="font-semibold">
              {partes.length === 0
                ? "! Elige entre quiénes se divide."
                : falta > 0
                  ? `! Faltan ${formatearCOP(falta / 100)} por repartir.`
                  : `! Te pasaste por ${formatearCOP(-falta / 100)}.`}
            </span>
          ) : pagueYo ? (
            <>
              <Linea etiqueta="Tu parte (gasto)" valor={formatearCOP(mia / 100)} />
              <Linea etiqueta="Te quedan debiendo" valor={formatearCOP((total - mia) / 100)} fuerte />
              {salida.cuentaId === "pendiente" ? null : <LineaSaldo cuenta={salida.cuenta} cambio={-total / 100} />}
            </>
          ) : (
            <>
              <Linea etiqueta={`Tu parte, que pagó ${quien?.nombre}`} valor={formatearCOP(mia / 100)} fuerte />
              <span className="text-xs">
                Tus cuentas no se mueven todavía: tu gasto se anota cuando pagues.
                {quien?.activo ? ` A ${quien.nombre} se le preguntará de qué cuenta salió.` : ""}
              </span>
            </>
          )}
        </VistaPrevia>
      ) : null}
      <BotonGuardar pendiente={pendiente} disabled={falta !== 0 || total === 0 || faltaCategoria}>
        {faltaCategoria ? "Elige la categoría de tu parte" : "Registrar el gasto"}
      </BotonGuardar>
    </form>
  );
}

/** Otra persona anotó algo que pagué yo: digo de dónde salió. */
export function ContabilizarForm({
  parche: p,
  gasto,
  pago,
  cuentas,
  categorias,
  onGuardado,
}: Libros & { parche: Parche; gasto?: GastoParche; pago?: PagoParche; onGuardado: () => void }) {
  const { onSubmit, pendiente, errores } = useAccion(
    gasto ? contabilizarGastoParche : contabilizarPagoParche,
    onGuardado,
  );
  const salida = useSalida(cuentas);
  const total = gasto?.monto ?? pago?.monto ?? 0;
  const mia = gasto ? (gasto.partes.find((x) => x.integrante === p.yo)?.monto ?? 0) : total;
  const faltaCategoria = Boolean(salida.cuenta) && mia > 0 && !salida.categoriaId;
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
      <input type="hidden" name="id" value={(gasto ?? pago)?.id} />
      <CamposSalida cuentas={cuentas} categorias={categorias} {...salida} conCategoria={mia > 0} errores={errores} />
      <VistaPrevia>
        <Linea
          etiqueta={gasto ? `Pagaste ${gasto.concepto}` : `Le pagaste a ${nombreDe(p, pago?.a ?? "")}`}
          valor={formatearCOP(total)}
          fuerte
        />
        {gasto ? (
          <>
            <Linea etiqueta="Tu parte (gasto)" valor={formatearCOP(mia)} />
            <Linea etiqueta="Te quedan debiendo" valor={formatearCOP((aCentavos(total) - aCentavos(mia)) / 100)} />
          </>
        ) : null}
        <LineaSaldo cuenta={salida.cuenta} cambio={-total} />
      </VistaPrevia>
      <BotonGuardar pendiente={pendiente} disabled={faltaCategoria}>
        {faltaCategoria ? "Elige la categoría de tu parte" : "Guardar"}
      </BotonGuardar>
    </form>
  );
}

export function PagoForm({
  parche: p,
  de,
  a,
  sugerido,
  cuentas,
  categorias,
  hoy,
  onGuardado,
}: Libros & { parche: Parche; de: string; a: string; sugerido: number; hoy: string; onGuardado: () => void }) {
  const { onSubmit, pendiente, errores } = useAccion(registrarPagoParche, onGuardado);
  const [monto, setMonto] = useState<number | null>(sugerido);
  const salida = useSalida(cuentas);
  const pagoYo = de === p.yo;
  const reciboYo = a === p.yo;
  const directo = quedaConfirmado(p, a);
  const deMas = monto !== null && monto > sugerido;
  const faltaCategoria = pagoYo && Boolean(salida.cuenta) && !salida.categoriaId;
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
      <input type="hidden" name="parche_id" value={p.id} />
      <input type="hidden" name="de" value={de} />
      <input type="hidden" name="a" value={a} />
      <Campo
        id="pp-monto"
        etiqueta={pagoYo ? `¿Cuánto le pagaste a ${nombreDe(p, a)}?` : `¿Cuánto pagó ${nombreDe(p, de)}?`}
        error={errores.monto}
      >
        <MontoInput
          {...ariaCampo("pp-monto", errores.monto)}
          name="monto"
          grande
          defaultValue={sugerido}
          onValor={setMonto}
        />
      </Campo>
      <Campo id="pp-fecha" etiqueta="Fecha" error={errores.fecha}>
        <Input {...ariaCampo("pp-fecha", errores.fecha)} type="date" name="fecha" defaultValue={hoy} max={hoy} />
      </Campo>
      {pagoYo ? (
        <CamposSalida cuentas={cuentas} categorias={categorias} {...salida} conCategoria errores={errores} />
      ) : reciboYo ? (
        <CampoCuenta
          id="pp-cuenta"
          etiqueta="¿A qué cuenta te llegó?"
          cuentas={cuentas}
          valor={salida.cuentaId}
          onCambio={salida.onCuenta}
          error={errores.cuenta_id}
        />
      ) : null}
      {monto ? (
        <VistaPrevia tono={deMas ? "alerta" : "normal"}>
          {deMas ? (
            <span className="font-semibold">! Solo faltan {formatearCOP(sugerido)} entre los dos.</span>
          ) : (
            <>
              {directo ? null : <span className="font-semibold">Cuando {nombreDe(p, a)} lo confirme:</span>}
              <Linea
                etiqueta="Queda por pagar"
                valor={formatearCOP((aCentavos(sugerido) - aCentavos(monto)) / 100)}
                fuerte
              />
              {pagoYo ? (
                <Linea etiqueta="Gasto tuyo" valor={salida.cuenta ? formatearCOP(monto) : "ya registrado"} />
              ) : null}
              {pagoYo || reciboYo ? <LineaSaldo cuenta={salida.cuenta} cambio={pagoYo ? -monto : monto} /> : null}
              {reciboYo ? (
                <span className="text-xs">No es un ingreso: recuperas lo que pusiste por los demás.</span>
              ) : null}
            </>
          )}
        </VistaPrevia>
      ) : null}
      <BotonGuardar
        pendiente={pendiente}
        disabled={!monto || deMas || faltaCategoria || (reciboYo && !salida.cuentaId)}
      >
        {faltaCategoria ? "Elige la categoría" : directo ? "Registrar el pago" : "Enviar para que lo confirme"}
      </BotonGuardar>
    </form>
  );
}

export function ConfirmarPagoParcheForm({
  parche: p,
  pago: x,
  cuentas,
  onGuardado,
}: {
  parche: Parche;
  pago: PagoParche;
  cuentas: CuentaSimple[];
  onGuardado: () => void;
}) {
  const { onSubmit, pendiente, errores } = useAccion(confirmarPagoParche, onGuardado);
  const [cuentaId, setCuentaId] = useState(cuentaPorDefecto(cuentas)?.id ?? "");
  const mio = x.a === p.yo;
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
      <input type="hidden" name="id" value={x.id} />
      {mio ? (
        <CampoCuenta
          id="cx-cuenta"
          etiqueta="¿A qué cuenta te llegó?"
          cuentas={cuentas}
          valor={cuentaId}
          onCambio={setCuentaId}
          error={errores.cuenta_id}
        />
      ) : null}
      <VistaPrevia>
        <Linea
          etiqueta={mio ? `Recibiste de ${nombreDe(p, x.de)}` : `${nombreDe(p, x.a)} recibió de ${nombreDe(p, x.de)}`}
          valor={formatearCOP(x.monto)}
          fuerte
        />
        {mio ? (
          <>
            <LineaSaldo cuenta={cuentas.find((c) => c.id === cuentaId)} cambio={x.monto} />
            <span className="text-xs">No es un ingreso: recuperas lo que pusiste por los demás.</span>
          </>
        ) : (
          <span className="text-xs">
            {nombreDe(p, x.a)} no usa la app, así que lo confirmas tú. Tus cuentas no se mueven.
          </span>
        )}
      </VistaPrevia>
      <BotonGuardar pendiente={pendiente} disabled={mio && !cuentaId}>
        Confirmar el pago
      </BotonGuardar>
    </form>
  );
}

export function AnularForm({
  tipo,
  id,
  resumen,
  onGuardado,
}: {
  tipo: "gasto" | "pago";
  id: string;
  resumen: string;
  onGuardado: () => void;
}) {
  const { onSubmit, pendiente, errores } = useAccion(
    tipo === "gasto" ? anularGastoParche : anularPagoParche,
    onGuardado,
  );
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
      <input type="hidden" name="id" value={id} />
      <Campo id="an-motivo" etiqueta="¿Por qué lo anulas?" error={errores.motivo} ayuda="Todos lo verán en Auditoría.">
        <Input
          {...ariaCampo("an-motivo", errores.motivo)}
          name="motivo"
          maxLength={200}
          placeholder="Ej.: quedó repetido"
          autoComplete="off"
          autoFocus
        />
      </Campo>
      <VistaPrevia tono="alerta">
        <span className="font-semibold">{resumen}</span>
        <span>Deja de contar en el parche y se quita de las cuentas de quienes ya lo tenían registrado.</span>
      </VistaPrevia>
      <BotonGuardar pendiente={pendiente}>Anular</BotonGuardar>
    </form>
  );
}

/** Un amigo con cuenta o alguien que no usa la app. */
export function IntegranteForm({
  parcheId,
  amigos,
  onGuardado,
}: {
  parcheId: string;
  amigos: { id: string; nombre: string }[];
  onGuardado: () => void;
}) {
  const { onSubmit, pendiente, errores } = useAccion(agregarIntegrante, onGuardado);
  const [amigo, setAmigo] = useState(amigos[0]?.id ?? "");
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
      <input type="hidden" name="parche_id" value={parcheId} />
      {amigos.length > 0 ? (
        <Campo id="in-amigo" etiqueta="Quién" error={errores.amigo_id}>
          <Select
            {...ariaCampo("in-amigo", errores.amigo_id)}
            name="amigo_id"
            value={amigo}
            onChange={(e) => setAmigo(e.target.value)}
          >
            {amigos.map((a) => (
              <option key={a.id} value={a.id}>
                {a.nombre}
              </option>
            ))}
            <option value="">Alguien que no usa la app</option>
          </Select>
        </Campo>
      ) : null}
      {amigo === "" ? (
        <Campo id="in-nombre" etiqueta="Su nombre" error={errores.nombre}>
          <Input {...ariaCampo("in-nombre", errores.nombre)} name="nombre" maxLength={60} autoComplete="off" />
        </Campo>
      ) : null}
      <VistaPrevia>
        <span>
          {amigo
            ? "Verá todos los gastos del parche y podrá registrar los suyos. Los gastos ya anotados no cambian."
            : "Solo se anota su nombre: no podrá entrar ni registrar nada. Tú confirmas lo que reciba."}
        </span>
      </VistaPrevia>
      <BotonGuardar pendiente={pendiente}>Agregar al parche</BotonGuardar>
    </form>
  );
}
