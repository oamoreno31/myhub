/**
 * Deudas compartidas entre amigos (docs/09 §4): situación, qué espera respuesta y textos de los avisos.
 * Las reglas que protegen la plata viven en SQL (20261230000400_amigos_y_deudas.sql).
 */
import { aCentavos } from "./dinero";
import type { AvisoPush } from "./push";
import { type Correo, escapar } from "./recordatorios";

export type Amistad = {
  id: string;
  estado: "pendiente" | "aceptada" | "rechazada";
  enviada: boolean;
  amigo_id: string | null;
  nombre: string;
  email: string;
};

export type EstadoPagoCompartido = "pendiente" | "confirmado" | "rechazado" | "cancelado" | "vencido";

export type PagoCompartido = {
  id: string;
  monto: number;
  fecha: string;
  nota: string | null;
  estado: EstadoPagoCompartido;
  vence_en: string;
  registrado_por_mi: boolean;
};

export type DeudaCompartida = {
  id: string;
  amigo_id: string;
  amigo: string;
  me_deben: boolean;
  creada_por_mi: boolean;
  monto: number;
  saldo: number;
  fecha: string;
  fecha_esperada: string | null;
  nota: string | null;
  estado: "pendiente" | "aceptada" | "rechazada" | "cancelada" | "vencida" | "anulada";
  vence_en: string;
  /** Quién pidió anularla (requiere que el otro confirme). */
  anulacion: "mia" | "suya" | null;
  /** El préstamo otorgado o la deuda propia en la que quedó contabilizada. */
  registro_id: string | null;
  pagos: PagoCompartido[];
};

type Situacion = {
  etiqueta: string;
  simbolo: string;
  variante: "neutral" | "success" | "warning" | "danger" | "info";
  /** Sigue abierta: aparece arriba y no en el historial. */
  abierta: boolean;
};

export function situacionDeuda(d: Pick<DeudaCompartida, "estado" | "saldo" | "creada_por_mi">): Situacion {
  switch (d.estado) {
    case "pendiente":
      return d.creada_por_mi
        ? { etiqueta: "Esperando respuesta", simbolo: "…", variante: "warning", abierta: true }
        : { etiqueta: "Por aceptar", simbolo: "!", variante: "warning", abierta: true };
    case "aceptada":
      return d.saldo > 0
        ? { etiqueta: "Vigente", simbolo: "○", variante: "info", abierta: true }
        : { etiqueta: "Saldada", simbolo: "✓", variante: "success", abierta: false };
    case "rechazada":
      return { etiqueta: "Rechazada", simbolo: "✕", variante: "danger", abierta: false };
    case "vencida":
      return { etiqueta: "Sin respuesta en 2 días", simbolo: "✕", variante: "neutral", abierta: false };
    case "cancelada":
      return { etiqueta: "Cancelada", simbolo: "✕", variante: "neutral", abierta: false };
    case "anulada":
      return { etiqueta: "Anulada", simbolo: "✕", variante: "neutral", abierta: false };
  }
}

export function situacionPago(p: Pick<PagoCompartido, "estado" | "registrado_por_mi">): Omit<Situacion, "abierta"> {
  switch (p.estado) {
    case "confirmado":
      return { etiqueta: "Confirmado", simbolo: "✓", variante: "success" };
    case "pendiente":
      return p.registrado_por_mi
        ? { etiqueta: "Esperando confirmación", simbolo: "…", variante: "warning" }
        : { etiqueta: "Por confirmar", simbolo: "!", variante: "warning" };
    case "rechazado":
      return { etiqueta: "Rechazado", simbolo: "✕", variante: "danger" };
    case "vencido":
      return { etiqueta: "Sin respuesta en 2 días", simbolo: "✕", variante: "neutral" };
    case "cancelado":
      return { etiqueta: "Cancelado", simbolo: "✕", variante: "neutral" };
  }
}

/** Lo que se puede registrar como pago: el saldo menos lo que ya espera confirmación. */
export function disponibleParaPagar(d: Pick<DeudaCompartida, "saldo" | "pagos">): number {
  const enEspera = d.pagos.reduce((a, p) => a + (p.estado === "pendiente" ? aCentavos(p.monto) : 0), 0);
  return Math.max(aCentavos(d.saldo) - enEspera, 0) / 100;
}

/** Neto con un amigo, solo con lo aceptado: positivo = te debe; negativo = le debes. */
export function netoConAmigo(deudas: DeudaCompartida[], amigoId: string): number {
  return (
    deudas
      .filter((d) => d.amigo_id === amigoId && d.estado === "aceptada")
      .reduce((a, d) => a + (d.me_deben ? 1 : -1) * aCentavos(d.saldo), 0) / 100
  );
}

export type PorResponder =
  | { tipo: "amistad"; id: string; amistad: Amistad }
  | { tipo: "deuda"; id: string; deuda: DeudaCompartida }
  | { tipo: "pago"; id: string; deuda: DeudaCompartida; pago: PagoCompartido }
  | { tipo: "anulacion"; id: string; deuda: DeudaCompartida };

/** Todo lo que espera una respuesta mía, lo que vence primero arriba. */
export function porResponder(amistades: Amistad[], deudas: DeudaCompartida[]): PorResponder[] {
  const conPlazo: { vence: string; item: PorResponder }[] = [];
  const sinPlazo: PorResponder[] = amistades
    .filter((a) => a.estado === "pendiente" && !a.enviada)
    .map((a) => ({ tipo: "amistad", id: a.id, amistad: a }));
  for (const d of deudas) {
    if (d.estado === "pendiente" && !d.creada_por_mi)
      conPlazo.push({ vence: d.vence_en, item: { tipo: "deuda", id: d.id, deuda: d } });
    if (d.estado === "aceptada" && d.anulacion === "suya") sinPlazo.push({ tipo: "anulacion", id: d.id, deuda: d });
    for (const p of d.pagos)
      if (d.estado === "aceptada" && p.estado === "pendiente" && !p.registrado_por_mi)
        conPlazo.push({ vence: p.vence_en, item: { tipo: "pago", id: p.id, deuda: d, pago: p } });
  }
  conPlazo.sort((a, b) => Date.parse(a.vence) - Date.parse(b.vence));
  return [...conPlazo.map((x) => x.item), ...sinPlazo];
}

/** "Queda 1 día" · "Quedan 5 horas" · "Queda menos de 1 hora". */
export function tiempoRestante(venceEn: string, ahora: number): string {
  const horas = Math.floor((Date.parse(venceEn) - ahora) / 3_600_000);
  if (horas < 1) return "Queda menos de 1 hora";
  if (horas >= 24) return `Queda${horas >= 48 ? "n 2 días" : " más de 1 día"}`;
  return horas === 1 ? "Queda 1 hora" : `Quedan ${horas} horas`;
}

// ── Avisos ───────────────────────────────────────────────────────────────

/** Espejo del check de compartido.avisos. El texto nunca lleva montos ni nombres. */
const AVISOS: Record<string, { titulo: string; cuerpo: string; url?: string }> = {
  amistad_solicitud: { titulo: "Tienes una solicitud de amistad", cuerpo: "Toca para ver quién es." },
  amistad_aceptada: { titulo: "Aceptaron tu solicitud de amistad", cuerpo: "Ya pueden compartir deudas." },
  invitacion: {
    titulo: "Quieren invitar a alguien a Plata Clara",
    cuerpo: "Toca para decidir si le creas una cuenta.",
    url: "/admin/usuarios",
  },
  deuda_por_aceptar: {
    titulo: "Tienes una deuda por aceptar",
    cuerpo: "Si no respondes en 2 días, se cancela sola.",
  },
  deuda_aceptada: { titulo: "Aceptaron tu deuda compartida", cuerpo: "Ya quedó contabilizada." },
  deuda_rechazada: { titulo: "Rechazaron una deuda compartida", cuerpo: "No se contabilizó nada." },
  pago_por_confirmar: {
    titulo: "Tienes un pago por confirmar",
    cuerpo: "Si no respondes en 2 días, se cancela solo.",
  },
  pago_confirmado: { titulo: "Confirmaron un pago", cuerpo: "El saldo de la deuda ya bajó." },
  pago_rechazado: { titulo: "Rechazaron un pago", cuerpo: "El saldo de la deuda no cambió." },
  anulacion_pedida: { titulo: "Piden anular una deuda compartida", cuerpo: "Solo se anula si tú también quieres." },
  deuda_anulada: { titulo: "Se anuló una deuda compartida", cuerpo: "Se quitó de las cuentas de ambos." },
  parche_agregado: {
    titulo: "Te agregaron a un parche",
    cuerpo: "Toca para ver los gastos del grupo.",
    url: "/parche",
  },
  parche_gasto_tuyo: {
    titulo: "Registraron un gasto que pagaste",
    cuerpo: "Indica de qué cuenta salió.",
    url: "/parche",
  },
  parche_pago_por_confirmar: {
    titulo: "Tienes un pago del parche por confirmar",
    cuerpo: "Confirma solo si ya recibiste la plata.",
    url: "/parche",
  },
  parche_pago_confirmado: {
    titulo: "Confirmaron un pago del parche",
    cuerpo: "Ya cuenta para los dos.",
    url: "/parche",
  },
  parche_pago_rechazado: { titulo: "Rechazaron un pago del parche", cuerpo: "No se contabilizó nada.", url: "/parche" },
  parche_pago_tuyo: {
    titulo: "Registraron un pago que hiciste",
    cuerpo: "Indica de qué cuenta salió.",
    url: "/parche",
  },
  parche_anulado: {
    titulo: "Anularon algo tuyo en un parche",
    cuerpo: "Se quitó de tus cuentas. El motivo está en Auditoría.",
    url: "/parche",
  },
  parche_cerrado: { titulo: "Se cerró un parche", cuerpo: "Toca para ver cómo quedaron las cuentas.", url: "/parche" },
};

export const TIPOS_AVISO = Object.keys(AVISOS);

export function avisoCompartido(tipo: string): AvisoPush | null {
  const a = AVISOS[tipo];
  return a ? { titulo: a.titulo, cuerpo: a.cuerpo, url: a.url ?? "/amigos", etiqueta: `amigos-${tipo}` } : null;
}

/** Correo para quien no tiene notificaciones activadas. */
export function armarCorreoAviso(aviso: AvisoPush, urlApp: string): Correo {
  const enlace = new URL(aviso.url, urlApp).toString();
  const pie = "Para no recibir estos avisos, desactívalos en Configuración → Notificaciones.";
  const html = `<!doctype html>
<html lang="es"><body style="margin:0;background:#f4f1ea;font-family:Arial,Helvetica,sans-serif;color:#1c1b19">
<div style="max-width:560px;margin:0 auto;padding:24px 16px">
<div style="background:#ffffff;border-radius:16px;padding:24px">
<p style="margin:0;font-size:13px;color:#6f6c66">Plata Clara</p>
<h1 style="font-size:22px;margin:6px 0 12px">${escapar(aviso.titulo)}</h1>
<p style="font-size:15px;line-height:1.5;margin:0">${escapar(aviso.cuerpo)}</p>
<p style="margin:24px 0"><a href="${escapar(enlace)}" style="background:#1f5a45;color:#fff;text-decoration:none;padding:12px 20px;border-radius:10px;font-weight:700;display:inline-block">Abrir Plata Clara</a></p>
<p style="font-size:13px;line-height:1.5;color:#6f6c66;margin:0">${pie}</p>
</div></div></body></html>`;
  return { asunto: aviso.titulo, html, texto: [aviso.titulo, aviso.cuerpo, enlace, pie].join("\n\n") };
}
