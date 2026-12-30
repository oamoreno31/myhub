/**
 * El parche (docs/09 §5): reparto en centavos, cuentas claras y textos.
 * Las reglas que protegen la plata viven en SQL (20261230000500_el_parche.sql).
 */
import { aCentavos, type Centavos, formatearCOP } from "./dinero";

export type Integrante = {
  id: string;
  nombre: string;
  /** Solo un nombre: no entra a la app. */
  invitado: boolean;
  /** Puede entrar a la app y responder. */
  activo: boolean;
  creador: boolean;
  amigo_id: string | null;
  /** Positivo = le deben; negativo = debe. */
  neto: number;
  /** El neto contando los pagos que esperan confirmación. */
  neto_pendiente: number;
};

/** Cómo quedó en mis cuentas lo que pagué (null si no es mío). */
export type MiConta = "pendiente" | "cuenta" | "sin_cuenta" | null;

export type GastoParche = {
  id: string;
  concepto: string;
  monto: number;
  fecha: string;
  pagador: string;
  registrado_por: string;
  anulado: boolean;
  mi_conta: MiConta;
  partes: { integrante: string; monto: number }[];
};

export type PagoParche = {
  id: string;
  de: string;
  a: string;
  monto: number;
  fecha: string;
  estado: "pendiente" | "confirmado" | "rechazado" | "cancelado" | "anulado";
  puedo_confirmar: boolean;
  puedo_cancelar: boolean;
  mi_conta: MiConta;
};

export type EventoParche = {
  id: number;
  actor: string;
  tipo: string;
  datos: { nombre?: string; concepto?: string; monto?: number; de?: string; a?: string };
  motivo: string | null;
  fecha: string;
};

export type Parche = {
  id: string;
  nombre: string;
  fecha_inicio: string;
  fecha_fin: string | null;
  cerrado: boolean;
  /** Puede anular, agregar personas y cerrar. */
  soy_creador: boolean;
  yo: string;
  integrantes: Integrante[];
  gastos: GastoParche[];
  pagos: PagoParche[];
  eventos: EventoParche[];
};

export type ParcheResumen = {
  id: string;
  nombre: string;
  fecha_inicio: string;
  fecha_fin: string | null;
  cerrado: boolean;
  personas: number;
  total: number;
  mi_neto: number;
  pendientes: number;
  /** Mis préstamos que nacieron de este parche. */
  prestamos: string[];
};

/** Partes iguales en centavos. Los que sobran van a los primeros, uno a cada uno: siempre suma exacto. */
export function repartir(total: Centavos, personas: number): Centavos[] {
  const base = Math.floor(total / personas);
  const sobran = total - base * personas;
  return Array.from({ length: personas }, (_, i) => base + (i < sobran ? 1 : 0));
}

export type Transferencia = { de: string; a: string; monto: number };

/**
 * Quién le paga a quién para quedar a mano, con pocos pagos: primero las parejas que se cancelan exactas y
 * luego el que más debe con el que más espera. Nunca más de (personas − 1) pagos.
 */
export function cuentasClaras(netos: { id: string; neto: number }[]): Transferencia[] {
  const deben = netos.flatMap((n) => (n.neto < 0 ? [{ id: n.id, c: -aCentavos(n.neto) }] : []));
  const reciben = netos.flatMap((n) => (n.neto > 0 ? [{ id: n.id, c: aCentavos(n.neto) }] : []));
  const pagos: Transferencia[] = [];
  const pagar = (d: { id: string; c: number }, r: { id: string; c: number }) => {
    const c = Math.min(d.c, r.c);
    pagos.push({ de: d.id, a: r.id, monto: c / 100 });
    d.c -= c;
    r.c -= c;
  };
  for (const d of deben) {
    const igual = reciben.find((r) => r.c === d.c);
    if (igual) pagar(d, igual);
  }
  for (;;) {
    const d = deben.reduce((a, b) => (b.c > a.c ? b : a), { id: "", c: 0 });
    const r = reciben.reduce((a, b) => (b.c > a.c ? b : a), { id: "", c: 0 });
    if (d.c === 0 || r.c === 0) return pagos;
    pagar(d, r);
  }
}

/** Lo que cada persona puso y lo que le tocaba, sin lo anulado. */
export function totalesPorPersona(p: Pick<Parche, "integrantes" | "gastos">) {
  return p.integrantes.map((i) => {
    let puso = 0;
    let parte = 0;
    for (const g of p.gastos) {
      if (g.anulado) continue;
      if (g.pagador === i.id) puso += aCentavos(g.monto);
      for (const x of g.partes) if (x.integrante === i.id) parte += aCentavos(x.monto);
    }
    return { ...i, puso: puso / 100, parte: parte / 100 };
  });
}

export const totalParche = (gastos: GastoParche[]) =>
  gastos.reduce((a, g) => a + (g.anulado ? 0 : aCentavos(g.monto)), 0) / 100;

/** Quién puede registrar un pago: quien paga, quien recibe o, por alguien sin acceso, quien creó el parche. */
export function puedeRegistrarPago(p: Pick<Parche, "yo" | "soy_creador" | "integrantes">, de: string, a: string) {
  const sinAcceso = (id: string) => !p.integrantes.find((i) => i.id === id)?.activo;
  return p.yo === de || p.yo === a || (p.soy_creador && (sinAcceso(de) || sinAcceso(a)));
}

/** Queda confirmado al registrarlo: lo hace quien recibe, o quien creó el parche por alguien sin acceso. */
export function quedaConfirmado(p: Pick<Parche, "yo" | "soy_creador" | "integrantes">, a: string) {
  return p.yo === a || (p.soy_creador && !p.integrantes.find((i) => i.id === a)?.activo);
}

export type PorResponderParche =
  | { tipo: "gasto"; gasto: GastoParche }
  | { tipo: "pago_hecho"; pago: PagoParche }
  | { tipo: "confirmar"; pago: PagoParche };

/** Lo que espera por mí. Primero de qué cuenta salieron mis gastos: sin eso no se puede contabilizar lo que me paguen. */
export function porResponderParche(p: Pick<Parche, "gastos" | "pagos">): PorResponderParche[] {
  return [
    ...p.gastos.flatMap((g) =>
      g.mi_conta === "pendiente" && !g.anulado ? [{ tipo: "gasto" as const, gasto: g }] : [],
    ),
    ...p.pagos.flatMap((x) =>
      x.mi_conta === "pendiente" && x.estado === "confirmado" ? [{ tipo: "pago_hecho" as const, pago: x }] : [],
    ),
    ...p.pagos.flatMap((x) => (x.puedo_confirmar ? [{ tipo: "confirmar" as const, pago: x }] : [])),
  ];
}

export function situacionPagoParche(estado: PagoParche["estado"]) {
  return {
    pendiente: { etiqueta: "Por confirmar", simbolo: "…", variante: "warning" as const },
    confirmado: { etiqueta: "Confirmado", simbolo: "✓", variante: "success" as const },
    rechazado: { etiqueta: "Rechazado", simbolo: "✕", variante: "danger" as const },
    cancelado: { etiqueta: "Cancelado", simbolo: "✕", variante: "neutral" as const },
    anulado: { etiqueta: "Anulado", simbolo: "✕", variante: "neutral" as const },
  }[estado];
}

/** Una línea de la auditoría. Los nombres y montos son los del momento en que pasó. */
export function textoEvento({ tipo, datos: d }: Pick<EventoParche, "tipo" | "datos">): string {
  const monto = d.monto === undefined ? "" : formatearCOP(d.monto);
  const gasto = `“${d.concepto}” por ${monto}, que pagó ${d.de}`;
  const pago = `el pago de ${d.de} a ${d.a} por ${monto}`;
  const textos: Record<string, string> = {
    creado: "creó el parche",
    integrante_agregado: `agregó a ${d.nombre}`,
    integrante_quitado: `sacó a ${d.nombre}`,
    gasto: `registró ${gasto}`,
    gasto_anulado: `anuló ${gasto}`,
    pago: `registró ${pago}`,
    pago_confirmado: `confirmó ${pago}`,
    pago_rechazado: `rechazó ${pago}`,
    pago_cancelado: `canceló ${pago}`,
    pago_anulado: `anuló ${pago}`,
    cerrado: "cerró el parche con las cuentas saldadas",
    cerrado_con_saldos: "cerró el parche con cuentas sin saldar",
  };
  return textos[tipo] ?? tipo;
}
