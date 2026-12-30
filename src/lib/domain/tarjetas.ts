/**
 * Tarjetas de crédito — lógica pura (fuente de verdad: docs/03-tarjetas-de-credito.md).
 *
 * La app lleva solo el CAPITAL. Los "otros cargos" (intereses, cuota de manejo, seguros…)
 * se deducen en cada extracto:  otros_generados = pago_total_banco − saldo_sistema_al_corte.
 * Cada pago se imputa primero a otros cargos y luego a capital.
 *
 * Una tarjeta puede llevar dos libros, pesos y dólares, con las mismas reglas (doc 03 §10). Cada
 * llamada recibe UN libro, con los valores en su moneda; `libroDe` separa los datos de la tarjeta.
 *
 * Espejo en SQL: función `recalcular_tarjeta` (supabase/migrations/20261230000600_tarjetas_en_dolares.sql).
 * La prueba de contrato tests/db/contrato-tarjetas.test.ts compara ambas implementaciones.
 * Internamente todo se calcula en CENTAVOS enteros.
 */
import { aCentavos, dividirRedondeado, type Moneda } from "./dinero";
import { fechaEnMes } from "./obligaciones";
import { desplazarPeriodo } from "./periodos";

export type TipoCompra = "compra" | "avance" | "devolucion" | "ajuste";
export type TipoPago = "total" | "minimo" | "otro" | "alterno" | "inferior_minimo";
export type EstadoExtracto = "pendiente" | "parcial" | "alterno_cubierto" | "minimo_cubierto" | "pagado_total";
export type AlertaExtracto = "conciliacion_negativa" | "diferencia_no_explicada" | null;

type Monto = number | string;

export type CompraTC = {
  id: string;
  fecha: string;
  tipo: TipoCompra;
  /** En la moneda del libro. Positivo; en `ajuste` puede ser negativo. */
  monto: Monto;
  /** Solo en el libro de dólares: lo que se contó como gasto, en pesos. */
  monto_cop?: Monto | null;
  num_cuotas: number;
  created_at?: string;
};

export type ExtractoTC = {
  id: string;
  fecha_corte: string;
  fecha_limite_pago: string;
  pago_total_banco: Monto;
  pago_minimo_banco: Monto;
  /** Pago mínimo alterno: menos que el mínimo, sin mora; el banco difiere el saldo. Opcional. */
  pago_alterno_banco?: Monto | null;
  intereses?: Monto | null;
  cuota_manejo?: Monto | null;
  seguros?: Monto | null;
  otros_declarados?: Monto | null;
  /** Solo en dólares: TRM del día de corte, para contar los otros cargos en pesos. */
  trm?: Monto | null;
  created_at?: string;
};

export type PagoTC = {
  id: string;
  fecha: string;
  /** En la moneda del libro. */
  monto: Monto;
  /** Solo en el libro de dólares: los pesos que salieron de la cuenta. */
  monto_cop?: Monto | null;
  created_at?: string;
};

export type OpcionesTarjeta = {
  diaCorte: number;
  /** Moneda del libro (por defecto, pesos). */
  moneda?: Moneda;
  /** Tolerancia para clasificar pagos (por defecto $1.000 o US$0,30). */
  tolerancia?: number;
  /** Diferencia de conciliación a partir de la cual se alerta (por defecto $20.000; en dólares, su equivalente). */
  umbralConciliacion?: number;
};

export type ExtractoCalculado = {
  saldo_sistema_al_corte: number;
  otros_generados: number;
  /** Lo que esos cargos suman al gasto, en pesos; null en el libro de pesos. */
  otros_generados_cop: number | null;
  capital_facturado: number;
  minimo_estimado: number;
  diferencia_no_explicada: number | null;
  alerta: AlertaExtracto;
  pagado: number;
  estado: EstadoExtracto;
};

export type PagoCalculado = {
  extracto_id: string | null;
  tipo_calculado: TipoPago;
  imputado_otros: number;
  imputado_capital: number;
  saldo_a_favor: number;
  /** En pesos: lo pagado menos lo que ya se había contado como gasto (0 en el libro de pesos). */
  diferencia_cambio: number;
};

export type ResultadoLibro = {
  extractos: Record<string, ExtractoCalculado>;
  pagos: Record<string, PagoCalculado>;
  /** Capital final (negativo = saldo a favor). */
  capital: number;
  /** Otros cargos pendientes al final. */
  otros: number;
};

export const TOLERANCIA_DEFECTO = 1000;
export const TOLERANCIA_USD = 0.3;
export const UMBRAL_CONCILIACION_DEFECTO = 20000;

export const toleranciaDe = (moneda: Moneda = "COP") => (moneda === "USD" ? TOLERANCIA_USD : TOLERANCIA_DEFECTO);

// ---------------------------------------------------------------------------
// Cortes y cuotas
// ---------------------------------------------------------------------------

/** Corte en el que se factura una compra: el del mes si la compra es hasta ese día; si no, el siguiente. */
export function corteDeCompra(fechaISO: string, diaCorte: number): string {
  const periodo = fechaISO.slice(0, 7);
  const corteMes = fechaEnMes(periodo, diaCorte);
  return fechaISO <= corteMes ? corteMes : fechaEnMes(desplazarPeriodo(periodo, 1), diaCorte);
}

export type Cuota = { numero: number; corte: string; valor: number };

/** Signo con que una compra afecta el capital. */
export function efectoCapital(tipo: TipoCompra, monto: Monto): number {
  const c = aCentavos(monto);
  return tipo === "devolucion" ? -Math.abs(c) : tipo === "ajuste" ? c : Math.abs(c);
}

/**
 * Calendario de capital. Compras y avances se difieren en N cuotas iguales (la última
 * absorbe el redondeo); devoluciones se descuentan completas en su primer corte;
 * los ajustes no se facturan.
 */
export function cuotasDeCompra(compra: CompraTC, diaCorte: number): Cuota[] {
  if (compra.tipo === "ajuste") return [];
  const total = efectoCapital(compra.tipo, compra.monto);
  const n = compra.tipo === "devolucion" ? 1 : Math.max(1, Math.trunc(compra.num_cuotas || 1));
  const primero = corteDeCompra(compra.fecha, diaCorte);
  const base = Math.trunc(total / n);
  return Array.from({ length: n }, (_, i) => ({
    numero: i + 1,
    corte: fechaEnMes(desplazarPeriodo(primero.slice(0, 7), i), diaCorte),
    valor: (i === n - 1 ? total - base * (n - 1) : base) / 100,
  }));
}

// ---------------------------------------------------------------------------
// Clasificación de pagos
// ---------------------------------------------------------------------------

const centavosONull = (v: Monto | null | undefined) => (v === null || v === undefined ? null : aCentavos(v));

/** Clasifica lo pagado acumulado frente a un extracto (valores en centavos). */
function clasificarCentavos(
  acumulado: number,
  total: number,
  minimo: number,
  alterno: number | null,
  tol: number,
): TipoPago {
  if (acumulado >= total - tol) return "total";
  if (Math.abs(acumulado - minimo) <= tol) return "minimo";
  if (acumulado > minimo) return "otro";
  if (alterno !== null && acumulado >= alterno - tol) return "alterno";
  return "inferior_minimo";
}

/** Versión en pesos, para vistas previas. */
export function clasificarPago(
  acumulado: Monto,
  total: Monto,
  minimo: Monto,
  tolerancia = TOLERANCIA_DEFECTO,
  alterno: Monto | null = null,
): TipoPago {
  return clasificarCentavos(
    aCentavos(acumulado),
    aCentavos(total),
    aCentavos(minimo),
    centavosONull(alterno),
    aCentavos(tolerancia),
  );
}

function estadoDe(pagado: number, total: number, minimo: number, alterno: number | null, tol: number): EstadoExtracto {
  if (pagado >= total - tol) return "pagado_total";
  if (pagado > 0 && pagado >= minimo - tol) return "minimo_cubierto";
  if (pagado > 0 && alterno !== null && pagado >= alterno - tol) return "alterno_cubierto";
  if (pagado > 0) return "parcial";
  return "pendiente";
}

// ---------------------------------------------------------------------------
// Libro mayor
// ---------------------------------------------------------------------------

type Evento =
  | { orden: 0; fecha: string; clave: string; compra: CompraTC }
  | { orden: 1; fecha: string; clave: string; extracto: ExtractoTC }
  | { orden: 2; fecha: string; clave: string; pago: PagoTC };

/**
 * Recorre cronológicamente compras → extractos → pagos (en ese orden dentro del mismo día)
 * y calcula otros cargos, clasificación e imputación. Determinístico: el resultado no
 * depende del orden en que se registraron los datos.
 */
export function libroMayor(
  compras: CompraTC[],
  extractos: ExtractoTC[],
  pagos: PagoTC[],
  opciones: OpcionesTarjeta,
): ResultadoLibro {
  const enDolares = opciones.moneda === "USD";
  const tol = aCentavos(opciones.tolerancia ?? toleranciaDe(opciones.moneda));
  const umbral = aCentavos(opciones.umbralConciliacion ?? UMBRAL_CONCILIACION_DEFECTO);

  // Capital facturado por periodo de corte (YYYY-MM).
  const facturado = new Map<string, number>();
  for (const c of compras) {
    for (const q of cuotasDeCompra(c, opciones.diaCorte)) {
      const p = q.corte.slice(0, 7);
      facturado.set(p, (facturado.get(p) ?? 0) + aCentavos(q.valor));
    }
  }

  const eventos: Evento[] = [
    ...compras.map((c) => ({ orden: 0 as const, fecha: c.fecha, clave: `${c.created_at ?? ""}|${c.id}`, compra: c })),
    ...extractos.map((e) => ({
      orden: 1 as const,
      fecha: e.fecha_corte,
      clave: `${e.created_at ?? ""}|${e.id}`,
      extracto: e,
    })),
    ...pagos.map((p) => ({ orden: 2 as const, fecha: p.fecha, clave: `${p.created_at ?? ""}|${p.id}`, pago: p })),
  ].sort((a, b) => a.fecha.localeCompare(b.fecha) || a.orden - b.orden || a.clave.localeCompare(b.clave));

  let capital = 0;
  let otros = 0;
  // Lo que ya se contó como gasto, en pesos, de lo que aún se debe (solo libro de dólares).
  let capitalCop = 0;
  let otrosCop = 0;
  let extractoVigente: ExtractoTC | null = null;
  const pagadoPorExtracto = new Map<string, number>();
  const rExtractos: Record<string, ExtractoCalculado> = {};
  const rPagos: Record<string, PagoCalculado> = {};

  for (const ev of eventos) {
    if (ev.orden === 0) {
      capital += efectoCapital(ev.compra.tipo, ev.compra.monto);
      if (enDolares) capitalCop += efectoCapital(ev.compra.tipo, ev.compra.monto_cop ?? 0);
    } else if (ev.orden === 1) {
      const e = ev.extracto;
      const total = aCentavos(e.pago_total_banco);
      const saldoSistema = capital + otros;
      const generados = total - saldoSistema;
      const generadosCop = enDolares && generados > 0 ? dividirRedondeado(generados, aCentavos(e.trm ?? 0), 100) : 0;
      if (generados > 0) otros += generados;
      otrosCop += generadosCop;
      const trmC = aCentavos(e.trm ?? 0);
      const umbralExtracto = enDolares && trmC > 0 ? dividirRedondeado(umbral, 100, trmC) : umbral;
      const capFact = facturado.get(e.fecha_corte.slice(0, 7)) ?? 0;
      const desglose = [e.intereses, e.cuota_manejo, e.seguros, e.otros_declarados].filter(
        (v): v is Monto => v !== null && v !== undefined && v !== "",
      );
      const diferencia =
        desglose.length > 0 ? generados - desglose.reduce<number>((a, v) => a + aCentavos(v), 0) : null;
      rExtractos[e.id] = {
        saldo_sistema_al_corte: saldoSistema / 100,
        otros_generados: generados / 100,
        otros_generados_cop: enDolares ? generadosCop / 100 : null,
        capital_facturado: capFact / 100,
        minimo_estimado: (Math.min(Math.max(capFact, 0), Math.max(capital, 0)) + otros) / 100,
        diferencia_no_explicada: diferencia === null ? null : diferencia / 100,
        alerta:
          generados < 0
            ? "conciliacion_negativa"
            : diferencia !== null && Math.abs(diferencia) > umbralExtracto
              ? "diferencia_no_explicada"
              : null,
        pagado: 0,
        estado: "pendiente",
      };
      extractoVigente = e;
      pagadoPorExtracto.set(e.id, 0);
    } else {
      const p = ev.pago;
      const monto = aCentavos(p.monto);
      let tipo: TipoPago = "otro";
      if (extractoVigente) {
        const acumulado = (pagadoPorExtracto.get(extractoVigente.id) ?? 0) + monto;
        pagadoPorExtracto.set(extractoVigente.id, acumulado);
        tipo = clasificarCentavos(
          acumulado,
          aCentavos(extractoVigente.pago_total_banco),
          aCentavos(extractoVigente.pago_minimo_banco),
          centavosONull(extractoVigente.pago_alterno_banco),
          tol,
        );
      }
      const aOtros = Math.min(monto, Math.max(otros, 0));
      const bajaOtros = aOtros === otros ? otrosCop : aOtros > 0 ? dividirRedondeado(otrosCop, aOtros, otros) : 0;
      otrosCop -= bajaOtros;
      otros -= aOtros;
      const resto = monto - aOtros;
      const aCapital = Math.min(resto, Math.max(capital, 0));
      const aFavor = resto - aCapital;
      // Al cubrir parte de la deuda se baja su valor en pesos en la misma proporción. El saldo a
      // favor queda guardado al precio de este pago: no genera diferencia.
      const pesos = enDolares ? aCentavos(p.monto_cop ?? 0) : 0;
      const bajaCapital =
        aCapital === capital ? capitalCop : aCapital > 0 ? dividirRedondeado(capitalCop, aCapital, capital) : 0;
      const favorCop = aFavor === monto ? pesos : dividirRedondeado(pesos, aFavor, monto);
      capitalCop -= bajaCapital + favorCop;
      capital -= aCapital + aFavor;
      rPagos[p.id] = {
        extracto_id: extractoVigente?.id ?? null,
        tipo_calculado: tipo,
        imputado_otros: aOtros / 100,
        imputado_capital: aCapital / 100,
        saldo_a_favor: aFavor / 100,
        diferencia_cambio: enDolares ? (pesos - favorCop - bajaOtros - bajaCapital) / 100 : 0,
      };
    }
  }

  for (const e of extractos) {
    const pagado = pagadoPorExtracto.get(e.id) ?? 0;
    rExtractos[e.id].pagado = pagado / 100;
    rExtractos[e.id].estado = estadoDe(
      pagado,
      aCentavos(e.pago_total_banco),
      aCentavos(e.pago_minimo_banco),
      centavosONull(e.pago_alterno_banco),
      tol,
    );
  }

  return { extractos: rExtractos, pagos: rPagos, capital: capital / 100, otros: otros / 100 };
}

/** Datos de una tarjeta como los guarda la base, con los dos libros mezclados y `monto` en pesos. */
type CompraGuardada = CompraTC & { libro?: string | null; monto_origen?: Monto | null };
type PagoGuardado = PagoTC & { moneda?: string | null; monto_origen?: Monto | null };

/** Separa un libro y deja sus valores en su moneda, listos para `libroMayor` y las vistas previas. */
export function libroDe<E extends ExtractoTC & { moneda?: string | null }>(
  moneda: Moneda,
  datos: { compras: CompraGuardada[]; extractos: E[]; pagos: PagoGuardado[] },
): { compras: CompraTC[]; extractos: E[]; pagos: PagoTC[] } {
  const enSuMoneda = <T extends { monto: Monto; monto_origen?: Monto | null }>(x: T) =>
    moneda === "USD" ? { ...x, monto: x.monto_origen ?? 0, monto_cop: x.monto } : x;
  return {
    compras: datos.compras.filter((c) => (c.libro ?? "COP") === moneda).map(enSuMoneda),
    extractos: datos.extractos.filter((e) => (e.moneda ?? "COP") === moneda),
    pagos: datos.pagos.filter((p) => (p.moneda ?? "COP") === moneda).map(enSuMoneda),
  };
}

// ---------------------------------------------------------------------------
// Vistas previas para formularios
// ---------------------------------------------------------------------------

export type VistaPreviaPagoTC = PagoCalculado & {
  capital_restante: number;
  otros_restantes: number;
  pct_otros: number;
  extracto: {
    id: string;
    total: number;
    minimo: number;
    pagado_antes: number;
    pendiente_total: number;
    pendiente_minimo: number;
    /** Lo que falta para el pago mínimo alterno; null si el extracto no lo trae. */
    pendiente_alterno: number | null;
  } | null;
};

/** Simula un pago nuevo sobre el libro actual: qué tipo sería y cómo se imputaría. */
export function simularPago(
  compras: CompraTC[],
  extractos: ExtractoTC[],
  pagos: PagoTC[],
  nuevo: { fecha: string; monto: number; monto_cop?: number | null; excluirId?: string },
  opciones: OpcionesTarjeta,
): VistaPreviaPagoTC {
  const base = pagos.filter((p) => p.id !== nuevo.excluirId);
  const id = "__simulado__";
  const r = libroMayor(
    compras,
    extractos,
    [...base, { id, fecha: nuevo.fecha, monto: nuevo.monto, monto_cop: nuevo.monto_cop, created_at: "9999" }],
    opciones,
  );
  const calc = r.pagos[id];
  const ext = calc.extracto_id ? extractos.find((e) => e.id === calc.extracto_id)! : null;
  const pagadoAntes = ext ? r.extractos[ext.id].pagado - nuevo.monto : 0;
  return {
    ...calc,
    capital_restante: r.capital,
    otros_restantes: r.otros,
    pct_otros: nuevo.monto > 0 ? calc.imputado_otros / nuevo.monto : 0,
    extracto: ext
      ? {
          id: ext.id,
          total: Number(ext.pago_total_banco),
          minimo: Number(ext.pago_minimo_banco),
          pagado_antes: pagadoAntes,
          pendiente_total: Math.max(Number(ext.pago_total_banco) - pagadoAntes, 0),
          pendiente_minimo: Math.max(Number(ext.pago_minimo_banco) - pagadoAntes, 0),
          pendiente_alterno:
            ext.pago_alterno_banco === null || ext.pago_alterno_banco === undefined
              ? null
              : Math.max(Number(ext.pago_alterno_banco) - pagadoAntes, 0),
        }
      : null,
  };
}

/** Simula el registro (o edición) de un extracto: cómo concilia con lo que lleva el sistema. */
export function simularExtracto(
  compras: CompraTC[],
  extractos: ExtractoTC[],
  pagos: PagoTC[],
  nuevo: Omit<ExtractoTC, "id">,
  opciones: OpcionesTarjeta & { excluirId?: string },
): ExtractoCalculado {
  const id = "__simulado__";
  const lista = [...extractos.filter((e) => e.id !== opciones.excluirId), { ...nuevo, id, created_at: "9999" }];
  return libroMayor(compras, lista, pagos, opciones).extractos[id];
}

/** Saldos a una fecha (inclusive): capital y otros cargos pendientes. */
export function saldoAFecha(
  compras: CompraTC[],
  extractos: ExtractoTC[],
  pagos: PagoTC[],
  fecha: string,
  opciones: OpcionesTarjeta,
): { capital: number; otros: number } {
  const r = libroMayor(
    compras.filter((c) => c.fecha <= fecha),
    extractos.filter((e) => e.fecha_corte <= fecha),
    pagos.filter((p) => p.fecha <= fecha),
    opciones,
  );
  return { capital: r.capital, otros: r.otros };
}

// ---------------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------------

/** Tasa mensual equivalente a una efectiva anual: (1 + EA)^(1/12) − 1. */
export function tasaMensual(ea: number): number {
  return (1 + ea) ** (1 / 12) - 1;
}

/** Último corte ocurrido hasta hoy (inclusive) según el día de corte. */
export function ultimoCorte(hoy: string, diaCorte: number): string {
  const corteMes = fechaEnMes(hoy.slice(0, 7), diaCorte);
  return corteMes <= hoy ? corteMes : fechaEnMes(desplazarPeriodo(hoy.slice(0, 7), -1), diaCorte);
}

/** Próximo corte (estrictamente después de hoy). */
export function proximoCorte(hoy: string, diaCorte: number): string {
  const corteMes = fechaEnMes(hoy.slice(0, 7), diaCorte);
  return corteMes > hoy ? corteMes : fechaEnMes(desplazarPeriodo(hoy.slice(0, 7), 1), diaCorte);
}

/** Fecha límite de pago de un corte: el día de pago siguiente al corte (mismo mes o el siguiente). */
export function fechaLimiteDeCorte(corte: string, diaLimite: number): string {
  const mismoMes = fechaEnMes(corte.slice(0, 7), diaLimite);
  return mismoMes > corte ? mismoMes : fechaEnMes(desplazarPeriodo(corte.slice(0, 7), 1), diaLimite);
}

/** Mejor día para comprar: el día siguiente al corte (más días hasta el pago). */
export function mejorDiaDeCompra(diaCorte: number): number {
  return diaCorte >= 28 ? 1 : diaCorte + 1;
}

/**
 * ¿Falta registrar el extracto del último corte? Solo si ya pasó el corte, hubo movimiento
 * en la tarjeta antes de él y no hay un extracto en ese mismo periodo.
 */
export function extractoPendiente(
  hoy: string,
  diaCorte: number,
  extractos: Pick<ExtractoTC, "fecha_corte">[],
  primeraActividad: string | null,
): string | null {
  const corte = ultimoCorte(hoy, diaCorte);
  if (!primeraActividad || primeraActividad > corte) return null;
  const periodo = corte.slice(0, 7);
  return extractos.some((e) => e.fecha_corte.slice(0, 7) === periodo) ? null : corte;
}

export type SituacionPagoTC = "vence_despues" | "falta_extracto" | "corte_pendiente";

export type PagoTarjetaDelMes = {
  tarjeta_id: string;
  nombre: string;
  /** Moneda de `minimo`, `total` y `pagado`. */
  moneda: Moneda;
  corte: string;
  /** Fecha del extracto; si aún no se registra, la calculada con el día de pago. */
  limite: string;
  situacion: SituacionPagoTC;
  /** Mínimo del banco, o las cuotas de ese corte (sin intereses ni otros cargos) si falta el extracto. */
  minimo: number;
  total: number | null;
  pagado: number;
  /** Estado del extracto; null si aún no se registra. */
  estado: EstadoExtracto | null;
};

/** ¿El banco ya recibió lo que exigía ese extracto (mínimo o mínimo alterno)? */
export function extractoCubierto(e: {
  pagado: Monto;
  minimo: Monto;
  estado: EstadoExtracto | null;
  moneda?: Moneda;
}): boolean {
  return (
    e.estado === "alterno_cubierto" || aCentavos(e.pagado) >= aCentavos(e.minimo) - aCentavos(toleranciaDe(e.moneda))
  );
}

/**
 * Pagos de tarjeta que tocan un mes pero no están en sus obligaciones (doc 03 §7 y §8):
 *  - `vence_despues`: el extracto cortó este mes y vence en otro (allá está su obligación);
 *  - `falta_extracto`: ya pasó el corte y no se ha registrado, así que la obligación no existe;
 *  - `corte_pendiente`: el pago vence este mes, pero su corte aún no llega.
 * Son informativos: no suman a los totales del mes.
 */
export function pagosTarjetaDelMes(
  periodo: string,
  hoy: string,
  tarjetas: {
    id: string;
    nombre: string;
    activa: boolean;
    dia_corte: number;
    dia_limite_pago: number;
    deuda_total: number;
    primera_actividad: string | null;
    ultimo_corte: string | null;
    /** Libro de la fila: una tarjeta con dólares viene dos veces. */
    moneda?: Moneda;
  }[],
  extractos: (Pick<ExtractoTC, "fecha_corte" | "fecha_limite_pago" | "pago_total_banco" | "pago_minimo_banco"> & {
    tarjeta_id: string;
    pagado: Monto;
    estado: EstadoExtracto;
    moneda?: Moneda;
  })[],
  cuotas: { tarjeta_id: string; corte: string; valor: Monto; moneda?: Moneda }[],
): PagoTarjetaDelMes[] {
  const salida: PagoTarjetaDelMes[] = [];
  for (const t of tarjetas) {
    if (!t.activa) continue;
    const moneda = t.moneda ?? "COP";
    const esDeAqui = (x: { tarjeta_id: string; moneda?: Moneda }) =>
      x.tarjeta_id === t.id && (x.moneda ?? "COP") === moneda;
    for (const mes of [desplazarPeriodo(periodo, -1), periodo]) {
      const extracto = extractos.find((e) => esDeAqui(e) && e.fecha_corte.slice(0, 7) === mes);
      if (extracto) {
        if (mes === periodo && extracto.fecha_limite_pago.slice(0, 7) > periodo)
          salida.push({
            tarjeta_id: t.id,
            nombre: t.nombre,
            moneda,
            corte: extracto.fecha_corte,
            limite: extracto.fecha_limite_pago,
            situacion: "vence_despues",
            minimo: Number(extracto.pago_minimo_banco),
            total: Number(extracto.pago_total_banco),
            pagado: Number(extracto.pagado),
            estado: extracto.estado,
          });
        continue;
      }
      const corte = fechaEnMes(mes, t.dia_corte);
      const limite = fechaLimiteDeCorte(corte, t.dia_limite_pago);
      const paso = corte <= hoy;
      const tocaElMes = limite.slice(0, 7) === periodo || (paso && mes === periodo);
      // Solo el último corte puede estar pendiente (igual que `extractoPendiente`).
      const superado = corte < ultimoCorte(hoy, t.dia_corte) || (t.ultimo_corte !== null && t.ultimo_corte > corte);
      if (!tocaElMes || superado || t.deuda_total <= 0 || !t.primera_actividad || t.primera_actividad > corte) continue;
      const centavos = cuotas
        .filter((c) => esDeAqui(c) && c.corte === corte)
        .reduce((a, c) => a + aCentavos(c.valor), 0);
      salida.push({
        tarjeta_id: t.id,
        nombre: t.nombre,
        moneda,
        corte,
        limite,
        situacion: paso ? "falta_extracto" : "corte_pendiente",
        minimo: Math.min(Math.max(centavos, 0), aCentavos(t.deuda_total)) / 100,
        total: null,
        pagado: 0,
        estado: null,
      });
    }
  }
  return salida.sort((a, b) => a.limite.localeCompare(b.limite) || a.nombre.localeCompare(b.nombre, "es"));
}

/** Nivel de uso del cupo: sano < 30 %, atención hasta 60 %, alto por encima (alerta en Inicio). */
export type NivelUtilizacion = "sano" | "atencion" | "alto";
export const UMBRAL_UTILIZACION_ALERTA = 0.6;

export function nivelUtilizacion(utilizacion: number): NivelUtilizacion {
  if (utilizacion > UMBRAL_UTILIZACION_ALERTA) return "alto";
  if (utilizacion >= 0.3) return "atencion";
  return "sano";
}

export const ETIQUETA_TIPO_PAGO: Record<TipoPago, string> = {
  total: "Pago total",
  minimo: "Pago mínimo",
  otro: "Otro valor",
  alterno: "Mínimo alterno",
  inferior_minimo: "Inferior al mínimo",
};

export const ETIQUETA_TIPO_COMPRA: Record<TipoCompra, string> = {
  compra: "Compra",
  avance: "Avance en efectivo",
  devolucion: "Devolución",
  ajuste: "Ajuste de capital",
};

export const ETIQUETA_ESTADO_EXTRACTO: Record<EstadoExtracto, string> = {
  pendiente: "Por pagar",
  parcial: "Pago parcial",
  alterno_cubierto: "Alterno cubierto",
  minimo_cubierto: "Mínimo cubierto",
  pagado_total: "Pagado total",
};
