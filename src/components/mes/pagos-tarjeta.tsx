import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { formatearCOP, formatearMoneda } from "@/lib/domain/dinero";
import { etiquetaRelativa } from "@/lib/domain/obligaciones";
import { nombrePeriodo } from "@/lib/domain/periodos";
import { extractoCubierto, type PagoTarjetaDelMes, toleranciaDe } from "@/lib/domain/tarjetas";

const dia = (f: string) => `${f.slice(8)}/${f.slice(5, 7)}`;
const mes = (f: string) => nombrePeriodo(f.slice(0, 7)).split(" ")[0].toLowerCase();

function estado(p: PagoTarjetaDelMes) {
  if (p.situacion === "falta_extracto") return { variante: "warning", texto: "! Falta el extracto" } as const;
  if (p.situacion === "corte_pendiente") return { variante: "neutral", texto: "○ Sin corte aún" } as const;
  if (p.total !== null && p.pagado > 0 && p.pagado >= p.total - toleranciaDe(p.moneda))
    return { variante: "success", texto: "✓ Pago total" } as const;
  if (p.estado === "alterno_cubierto") return { variante: "info", texto: "◑ Alterno cubierto" } as const;
  if (p.pagado > 0 && extractoCubierto(p)) return { variante: "success", texto: "✓ Mínimo cubierto" } as const;
  if (p.pagado > 0) return { variante: "warning", texto: "◐ Parcial" } as const;
  return { variante: "neutral", texto: `○ Vence en ${mes(p.limite)}` } as const;
}

/** Tarjetas que tocan este mes pero no son obligación suya: vencen después o les falta el extracto. */
export function PagosTarjeta({
  pagos,
  periodo,
  hoy,
  cerrado,
}: {
  pagos: PagoTarjetaDelMes[];
  periodo: string;
  hoy: string;
  cerrado: boolean;
}) {
  if (pagos.length === 0) return null;
  return (
    <Card id="tarjetas" className="scroll-mt-24 gap-0 py-3">
      <h2 className="text-xs font-extrabold tracking-wider text-muted-foreground uppercase">
        Otros pagos de tarjeta ({pagos.length})
      </h2>
      <p className="pt-1 pb-2 text-xs text-muted-foreground">
        No suman a este mes. Cada pago cuenta en el mes en que vence, cuando registras el extracto.
      </p>
      <ul>
        {pagos.map((p) => {
          const e = estado(p);
          const estimado = p.total === null;
          const enDolares = p.moneda === "USD";
          const enlace = enDolares ? "&moneda=USD" : "";
          return (
            <li key={`${p.tarjeta_id}-${p.moneda}-${p.corte}`} className="flex flex-col gap-1 border-t py-3">
              <div className="flex items-baseline justify-between gap-3">
                <span className="min-w-0 truncate font-bold">
                  {p.nombre}
                  {enDolares ? " (US$)" : ""}
                </span>
                <span className="font-bold whitespace-nowrap">
                  {estimado ? "≈ " : ""}
                  {enDolares ? formatearMoneda(p.minimo, "USD") : formatearCOP(p.minimo, { entero: estimado })}
                </span>
              </div>
              <span className="text-xs text-muted-foreground">
                Corte {dia(p.corte)} · {estimado ? "vence aprox." : "vence"} {dia(p.limite)} (
                {etiquetaRelativa(p.limite, hoy)})
              </span>
              <span className="text-xs text-muted-foreground">
                {estimado
                  ? "Mínimo estimado, sin intereses ni otros cargos"
                  : `Mínimo · total ${formatearMoneda(p.total ?? 0, p.moneda)}`}
              </span>
              <div className="flex min-h-9 items-center justify-between gap-3">
                <Badge variant={e.variante}>{e.texto}</Badge>
                {cerrado || p.situacion === "corte_pendiente" ? null : p.situacion === "falta_extracto" ? (
                  <Button size="sm" variant="outline" asChild>
                    <Link
                      href={`/tarjetas/${p.tarjeta_id}?registrar=extracto${enlace}`}
                      aria-label={`Registrar extracto de ${p.nombre}`}
                    >
                      Registrar
                    </Link>
                  </Button>
                ) : !extractoCubierto(p) ? (
                  <Button size="sm" asChild className="min-w-18">
                    <Link href={`/tarjetas/${p.tarjeta_id}?pagar=1${enlace}`} aria-label={`Pagar ${p.nombre}`}>
                      Pagar
                    </Link>
                  </Button>
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>
      {pagos.some((p) => p.limite.slice(0, 7) > periodo) ? (
        <p className="border-t pt-3 text-xs text-muted-foreground">
          Usa las flechas de arriba para ver el mes siguiente con sus obligaciones completas.
        </p>
      ) : null}
    </Card>
  );
}
