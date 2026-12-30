import { formatearCOP } from "@/lib/domain/dinero";
import { cn } from "@/lib/utils";

export const fechaMedia = (iso: string) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString("es-CO", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });

export const fechasParche = (p: { fecha_inicio: string; fecha_fin: string | null }) =>
  p.fecha_fin && p.fecha_fin !== p.fecha_inicio
    ? `${fechaMedia(p.fecha_inicio)} al ${fechaMedia(p.fecha_fin)}`
    : fechaMedia(p.fecha_inicio);

/** Mi saldo dentro del parche, con palabra además del color. */
export function MiNeto({ valor, cerrado }: { valor: number; cerrado?: boolean }) {
  if (valor === 0) return <span className="text-sm whitespace-nowrap text-muted-foreground">✓ A mano</span>;
  return (
    <span className="flex shrink-0 flex-col items-end">
      <span
        className={cn(
          "font-bold whitespace-nowrap",
          cerrado ? "text-muted-foreground" : valor > 0 ? "text-success" : "text-destructive",
        )}
      >
        {formatearCOP(Math.abs(valor))}
      </span>
      <span className="text-xs text-muted-foreground">{valor > 0 ? "te deben" : "debes"}</span>
    </span>
  );
}
