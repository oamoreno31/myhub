"use client";

import { useEffect, useRef, useState } from "react";
import { consultarTRM } from "@/actions/tarjetas";
import { MontoInput } from "@/components/formularios/monto-input";
import { Button } from "@/components/ui/button";
import { ariaCampo, Campo } from "@/components/ui/campo";
import { formatearCOP } from "@/lib/domain/dinero";
import { esDelDia, type TRM } from "@/lib/domain/trm";

const diaMes = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

/**
 * TRM del día, con la tasa oficial ya escrita. Si la persona la cambia (al pagar manda la que cobró
 * el banco), no se vuelve a tocar sola: queda un botón para volver a la oficial.
 */
export function CampoTRM({
  id,
  fecha,
  inicial,
  onValor,
  error,
  etiqueta = "TRM",
  ayuda,
}: {
  id: string;
  fecha: string;
  /** La que ya tenía el registro al editarlo. */
  inicial: number | null;
  onValor: (v: number | null) => void;
  error?: string;
  etiqueta?: string;
  ayuda?: string;
}) {
  const [valor, setValor] = useState(inicial);
  const manual = useRef(inicial !== null);
  const [respuesta, setRespuesta] = useState<{ fecha: string; trm: TRM | null } | null>(null);
  const [clave, setClave] = useState(0);
  const fechaValida = /^\d{4}-\d{2}-\d{2}$/.test(fecha);
  const oficial = respuesta?.fecha === fecha ? respuesta.trm : null;

  const usar = (v: number) => {
    setValor(v);
    manual.current = false;
    setClave((k) => k + 1); // re-monta el campo con el valor nuevo
    onValor(v);
  };

  useEffect(() => {
    if (!fechaValida) return;
    let vigente = true;
    const espera = setTimeout(async () => {
      const trm = await consultarTRM(fecha).catch(() => null);
      if (!vigente) return;
      setRespuesta({ fecha, trm });
      if (trm && !manual.current) usar(trm.valor);
    }, 250);
    return () => {
      vigente = false;
      clearTimeout(espera);
    };
    // Solo al cambiar la fecha: escribir una TRM a mano no vuelve a consultar.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fecha, fechaValida]);

  const nota = !oficial
    ? respuesta?.fecha === fecha
      ? "No pude consultar la oficial: escríbela a mano."
      : "Consultando la oficial…"
    : esDelDia(oficial, fecha)
      ? `Oficial del ${diaMes(fecha)}: ${formatearCOP(oficial.valor)}`
      : `Última oficial (${diaMes(oficial.hasta)}): ${formatearCOP(oficial.valor)}`;

  return (
    <Campo id={id} etiqueta={etiqueta} error={error} ayuda={ayuda ? `${nota}. ${ayuda}` : nota}>
      <MontoInput
        key={clave}
        {...ariaCampo(id, error)}
        name="trm"
        defaultValue={valor}
        onValor={(v) => {
          setValor(v);
          manual.current = v !== null;
          onValor(v);
        }}
        required
      />
      {oficial && valor !== oficial.valor ? (
        <Button
          type="button"
          variant="link"
          className="h-auto min-h-9 justify-start px-0 text-xs"
          onClick={() => usar(oficial.valor)}
        >
          Usar la oficial
        </Button>
      ) : null}
    </Campo>
  );
}
