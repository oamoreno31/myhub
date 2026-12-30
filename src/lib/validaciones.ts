/**
 * Esquemas Zod compartidos por formularios y server actions.
 * Los formularios envían FormData (todo texto); aquí se normaliza.
 */
import { z } from "zod";
import { esEndpointPush } from "@/lib/domain/push";
import { aCentavos, parsearMontoCOP } from "@/lib/domain/dinero";
import { esPeriodoValido } from "@/lib/domain/periodos";

/** Campos ausentes del FormData o vacíos → null. */
const vacioANull = (v: unknown) => (v === undefined || (typeof v === "string" && v.trim() === "") ? null : v);

export const uuid = z.uuid({ message: "Selección inválida" });
export const uuidOpcional = z.preprocess(vacioANull, z.uuid({ message: "Selección inválida" }).nullable());
export const textoOpcional = (max: number) =>
  z.preprocess(vacioANull, z.string().trim().max(max, `Máximo ${max} caracteres`).nullable());
export const checkbox = z.preprocess((v) => v === "on" || v === "true" || v === true, z.boolean());

export const fechaISO = z.string({ message: "Indica la fecha" }).regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha inválida");

export const periodoId = z.string().refine(esPeriodoValido, "Periodo inválido");

/** Monto en pesos escrito por el usuario ("1.250.000", "$ 45.000"). */
export const monto = (opciones: { permitirCero?: boolean } = {}) =>
  z
    .string({ message: "Escribe el monto" })
    .transform((v, ctx) => {
      const n = parsearMontoCOP(v);
      if (n === null) {
        ctx.addIssue({ code: "custom", message: "Escribe un monto válido" });
        return z.NEVER;
      }
      return n;
    })
    .refine(
      (n) => (opciones.permitirCero ? n >= 0 : n > 0),
      opciones.permitirCero ? "No puede ser negativo" : "Debe ser mayor a cero",
    )
    .refine((n) => n < 1_000_000_000_000, "Monto demasiado grande");

export const TIPOS_CUENTA_F1 = ["ahorros", "corriente", "efectivo", "billetera", "cooperativa", "inversion"] as const;
export const FRECUENCIAS = ["mensual", "bimestral", "trimestral", "semestral", "anual"] as const;
export const TIPOS_OBLIGACION = [
  "servicio",
  "arriendo",
  "telecom",
  "tarjeta",
  "deuda",
  "cooperativa",
  "seguridad_social",
  "ingreso_esperado",
  "ahorro",
  "otro",
] as const;

export const movimientoSchema = z
  .object({
    id: uuidOpcional,
    tipo: z.enum(["ingreso", "gasto", "transferencia"], { message: "Tipo inválido" }),
    fecha: fechaISO,
    monto: monto(),
    cuenta_id: uuid,
    cuenta_destino_id: uuidOpcional,
    categoria_id: uuidOpcional,
    obligacion_periodo_id: uuidOpcional,
    descripcion: textoOpcional(200),
    comercio: textoOpcional(80),
    reembolsable: checkbox,
  })
  .superRefine((m, ctx) => {
    if (m.tipo === "transferencia") {
      if (!m.cuenta_destino_id)
        ctx.addIssue({ code: "custom", path: ["cuenta_destino_id"], message: "Elige la cuenta destino" });
      else if (m.cuenta_destino_id === m.cuenta_id)
        ctx.addIssue({ code: "custom", path: ["cuenta_destino_id"], message: "Debe ser distinta a la de origen" });
    } else if (!m.categoria_id) {
      ctx.addIssue({ code: "custom", path: ["categoria_id"], message: "Elige una categoría" });
    }
  });

export const cuentaSchema = z.object({
  id: uuidOpcional,
  nombre: z.string().trim().min(1, "Escribe un nombre").max(60),
  tipo: z.enum(TIPOS_CUENTA_F1, { message: "Tipo inválido" }),
  entidad: textoOpcional(60),
  saldo_inicial: monto({ permitirCero: true }),
  fecha_saldo_inicial: z.preprocess(vacioANull, fechaISO.nullable()),
});

export const categoriaSchema = z.object({
  id: uuidOpcional,
  tipo: z.enum(["ingreso", "gasto"]),
  nombre: z.string().trim().min(1, "Escribe un nombre").max(60),
  grupo: z.string().trim().min(1, "Escribe el grupo").max(40),
  padre_id: uuidOpcional,
  bolsa: z.enum(["necesidad", "deseo", "ahorro_deuda", "no_aplica"]),
  requiere_descripcion: checkbox,
  es_fija: checkbox,
});

export const plantillaSchema = z
  .object({
    id: uuidOpcional,
    nombre: z.string().trim().min(1, "Escribe un nombre").max(80),
    tipo: z.enum(TIPOS_OBLIGACION).refine((t) => t !== "tarjeta", "Las tarjetas generan su pago desde el extracto"),
    categoria_id: uuid,
    monto_estimado: monto({ permitirCero: true }),
    es_variable: checkbox,
    estimar_con_promedio: checkbox,
    dia_vencimiento: z.coerce.number({ message: "Día inválido" }).int().min(1, "Entre 1 y 31").max(31, "Entre 1 y 31"),
    frecuencia: z.enum(FRECUENCIAS),
    fecha_inicio: periodoId,
    mes_ancla: z.preprocess(vacioANull, periodoId.nullable()),
    fecha_fin: z.preprocess(vacioANull, periodoId.nullable()),
    cuenta_default_id: uuidOpcional,
    referencia_pago: textoOpcional(80),
    notas: textoOpcional(300),
    aplicar_mes_actual: checkbox,
  })
  .superRefine((p, ctx) => {
    if (p.fecha_fin && p.fecha_fin < p.fecha_inicio)
      ctx.addIssue({ code: "custom", path: ["fecha_fin"], message: "Debe ser posterior al inicio" });
  });

export const obligacionPuntualSchema = z.object({
  periodo_id: uuid,
  nombre: z.string().trim().min(1, "Escribe un nombre").max(80),
  es_ingreso: checkbox,
  categoria_id: uuid,
  monto_esperado: monto({ permitirCero: true }),
  fecha_vencimiento: fechaISO,
  cuenta_default_id: uuidOpcional,
  nota: textoOpcional(200),
});

export const ajusteObligacionSchema = z.object({
  id: uuid,
  monto_esperado: monto({ permitirCero: true }),
  fecha_vencimiento: fechaISO,
  nota: textoOpcional(200),
});

export const omitirSchema = z.object({
  id: uuid,
  motivo: z.string().trim().min(3, "Cuéntale a tu yo del futuro por qué").max(200),
});

export const decisionesCierreSchema = z.array(
  z.object({ id: uuid, accion: z.enum(["arrastrar", "omitir"]), motivo: z.string().trim().max(200).optional() }),
);

export const reabrirSchema = z.object({
  periodo_id: uuid,
  motivo: z.string().trim().min(3, "Indica el motivo").max(200),
});

export const parametrosSchema = z.object({
  meta_ahorro_pct: z.coerce.number({ message: "Porcentaje inválido" }).min(0).max(100),
});

// ── Notificaciones (F9.2) ────────────────────────────────────────────────

export const avisosSchema = z.object({
  recordatorios_email: checkbox,
  recordatorios_push: checkbox,
  avisos_amigos: checkbox,
});

export const dispositivoPushSchema = z.object({
  endpoint: z.string().refine(esEndpointPush, "Servicio de avisos desconocido"),
  p256dh: z.string().regex(/^[\w-]{80,100}$/),
  auth: z.string().regex(/^[\w-]{16,40}$/),
  nombre: z.string().trim().min(1).max(60),
});

// ── Tarjetas de crédito (F2) ─────────────────────────────────────────────

const diaDelMes = (mensaje: string) =>
  z.coerce.number({ message: mensaje }).int(mensaje).min(1, "Entre 1 y 31").max(31, "Entre 1 y 31");

/** Porcentaje escrito por el usuario ("26,82") → fracción (0.2682). */
const porcentajeOpcional = z
  .preprocess(
    (v) => {
      const limpio = vacioANull(v);
      return typeof limpio === "string" ? Number(limpio.replace(",", ".")) : limpio;
    },
    z.number({ message: "Porcentaje inválido" }).min(0, "No puede ser negativo").max(200, "Máximo 200 %").nullable(),
  )
  .transform((v) => (v === null ? null : Math.round(v * 100) / 10000));

const montoOpcional = z.preprocess(vacioANull, monto({ permitirCero: true }).nullable());

export const FRANQUICIAS = ["visa", "mastercard", "amex", "diners", "otra"] as const;

export const tarjetaSchema = z.object({
  id: uuidOpcional,
  nombre: z.string().trim().min(1, "Escribe un nombre").max(60),
  entidad: textoOpcional(60),
  franquicia: z.enum(FRANQUICIAS, { message: "Franquicia inválida" }),
  ultimos4: z.preprocess(
    vacioANull,
    z
      .string()
      .regex(/^\d{4}$/, "Deben ser 4 dígitos")
      .nullable(),
  ),
  cupo: monto({ permitirCero: true }),
  dia_corte: diaDelMes("Día de corte inválido"),
  dia_limite_pago: diaDelMes("Día de pago inválido"),
  tasa_ea_ref: porcentajeOpcional,
  cuota_manejo_ref: montoOpcional,
  cuenta_pago_default_id: uuidOpcional,
  maneja_usd: checkbox,
});

export const TIPOS_COMPRA_TC = ["compra", "avance", "devolucion", "ajuste"] as const;

export const compraTCSchema = z
  .object({
    id: uuidOpcional,
    tarjeta_id: uuid,
    tipo: z.enum(TIPOS_COMPRA_TC, { message: "Tipo inválido" }),
    fecha: fechaISO,
    monto: monto(),
    /** Solo en ajustes: "+" aumenta el capital, "-" lo reduce. */
    signo: z.preprocess(vacioANull, z.enum(["+", "-"]).nullable()),
    num_cuotas: z.coerce.number({ message: "Cuotas inválidas" }).int().min(1, "Mínimo 1").max(48, "Máximo 48"),
    categoria_id: uuidOpcional,
    cuenta_destino_id: uuidOpcional,
    descripcion: textoOpcional(200),
    comercio: textoOpcional(80),
    moneda: z.enum(["COP", "USD"]).default("COP"),
    /** Deuda a la que se suma: solo las tarjetas que manejan dólares tienen la de dólares. */
    libro: z.enum(["COP", "USD"]).default("COP"),
    monto_origen: montoOpcional,
    trm: montoOpcional,
    reembolsable: checkbox,
  })
  .superRefine((c, ctx) => {
    if ((c.tipo === "compra" || c.tipo === "devolucion") && !c.categoria_id)
      ctx.addIssue({ code: "custom", path: ["categoria_id"], message: "Elige una categoría" });
    if (c.tipo === "ajuste" && !c.descripcion)
      ctx.addIssue({ code: "custom", path: ["descripcion"], message: "Describe el motivo del ajuste" });
    if (c.moneda === "USD" && (!c.monto_origen || !c.trm))
      ctx.addIssue({ code: "custom", path: ["monto_origen"], message: "Indica el valor en dólares y la TRM" });
    if (c.libro === "USD" && c.moneda !== "USD")
      ctx.addIssue({
        code: "custom",
        path: ["monto_origen"],
        message: "La deuda en dólares necesita el valor en dólares",
      });
  });

export const extractoSchema = z
  .object({
    id: uuidOpcional,
    tarjeta_id: uuid,
    /** Moneda de todos los valores del extracto. */
    moneda: z.enum(["COP", "USD"]).default("COP"),
    trm: montoOpcional.default(null),
    fecha_corte: fechaISO,
    fecha_limite_pago: fechaISO,
    pago_total_banco: monto({ permitirCero: true }),
    pago_minimo_banco: monto({ permitirCero: true }),
    pago_alterno_banco: montoOpcional.default(null),
    intereses: montoOpcional,
    cuota_manejo: montoOpcional,
    seguros: montoOpcional,
    otros_declarados: montoOpcional,
  })
  .superRefine((e, ctx) => {
    if (e.moneda === "USD" && !e.trm)
      ctx.addIssue({ code: "custom", path: ["trm"], message: "Indica la TRM del día de corte" });
    if (e.pago_minimo_banco > e.pago_total_banco)
      ctx.addIssue({ code: "custom", path: ["pago_minimo_banco"], message: "No puede ser mayor al pago total" });
    if (e.pago_alterno_banco !== null && (e.pago_alterno_banco <= 0 || e.pago_alterno_banco >= e.pago_minimo_banco))
      ctx.addIssue({ code: "custom", path: ["pago_alterno_banco"], message: "Debe ser menor al pago mínimo" });
    if (e.fecha_limite_pago < e.fecha_corte)
      ctx.addIssue({ code: "custom", path: ["fecha_limite_pago"], message: "Debe ser posterior al corte" });
  });

export const TIPOS_PAGO_TC = ["total", "minimo", "alterno", "otro"] as const;

export const pagoTCSchema = z
  .object({
    id: uuidOpcional,
    tarjeta_id: uuid,
    fecha: fechaISO,
    /** Pesos que salen de la cuenta. En dólares, la base los calcula: dólares × TRM. */
    monto: monto(),
    moneda: z.enum(["COP", "USD"]).default("COP"),
    monto_origen: montoOpcional.default(null),
    trm: montoOpcional.default(null),
    cuenta_origen_id: uuid,
    tipo_elegido: z.enum(TIPOS_PAGO_TC).default("otro"),
    nota: textoOpcional(200),
  })
  .superRefine((p, ctx) => {
    if (p.moneda !== "USD") return;
    if (!p.monto_origen)
      ctx.addIssue({ code: "custom", path: ["monto_origen"], message: "Indica cuántos dólares pagas" });
    if (!p.trm) ctx.addIssue({ code: "custom", path: ["trm"], message: "Indica la TRM que te cobró el banco" });
  });

// ── Deudas, préstamos otorgados y reembolsos (F3) ────────────────────────

export const TIPOS_DEUDA = ["banco", "libranza", "cooperativa", "persona", "otro"] as const;
const centavos = (v: number) => Math.round(v * 100);
const fechaOpcional = z.preprocess(vacioANull, fechaISO.nullable());

export const deudaSchema = z
  .object({
    id: uuidOpcional,
    nombre: z.string().trim().min(1, "Escribe un nombre").max(80),
    acreedor: textoOpcional(80),
    tipo: z.enum(TIPOS_DEUDA, { message: "Tipo inválido" }),
    monto_original: monto(),
    fecha_desembolso: fechaISO,
    tasa_ea: porcentajeOpcional,
    plazo_meses: z.coerce
      .number({ message: "Plazo inválido" })
      .int()
      .min(1, "Mínimo 1 mes")
      .max(480, "Máximo 480 meses"),
    cuota: monto({ permitirCero: true }),
    seguro_mensual: montoOpcional,
    aporte_mensual: montoOpcional,
    cuenta_aportes_id: uuidOpcional,
    dia_pago: diaDelMes("Día de pago inválido"),
    cuenta_pago_default_id: uuidOpcional,
    saldo_inicial: monto({ permitirCero: true }),
    fecha_saldo_inicial: fechaISO,
    registrar_desembolso: checkbox,
    cuenta_desembolso_id: uuidOpcional,
    crear_obligacion: checkbox,
    notas: textoOpcional(300),
  })
  .superRefine((d, ctx) => {
    if (d.saldo_inicial > d.monto_original)
      ctx.addIssue({ code: "custom", path: ["saldo_inicial"], message: "No puede ser mayor al monto prestado" });
    if (d.fecha_saldo_inicial < d.fecha_desembolso)
      ctx.addIssue({ code: "custom", path: ["fecha_saldo_inicial"], message: "Debe ser posterior al desembolso" });
    if ((d.aporte_mensual ?? 0) > 0 && !d.cuenta_aportes_id)
      ctx.addIssue({
        code: "custom",
        path: ["cuenta_aportes_id"],
        message: "Elige la cuenta donde se acumulan los aportes",
      });
    if (d.registrar_desembolso && !d.cuenta_desembolso_id)
      ctx.addIssue({ code: "custom", path: ["cuenta_desembolso_id"], message: "Elige a qué cuenta llegó el dinero" });
  });

export const pagoDeudaSchema = z
  .object({
    id: uuidOpcional,
    deuda_id: uuid,
    fecha: fechaISO,
    monto: monto(),
    cuenta_origen_id: uuid,
    a_capital: monto({ permitirCero: true }),
    a_intereses: monto({ permitirCero: true }),
    a_seguros: monto({ permitirCero: true }),
    a_aporte: monto({ permitirCero: true }),
    obligacion_periodo_id: uuidOpcional,
    nota: textoOpcional(200),
  })
  .superRefine((p, ctx) => {
    const suma = centavos(p.a_capital) + centavos(p.a_intereses) + centavos(p.a_seguros) + centavos(p.a_aporte);
    if (suma !== centavos(p.monto))
      ctx.addIssue({ code: "custom", path: ["a_capital"], message: "El desglose debe sumar el monto pagado" });
    if (p.a_aporte >= p.monto)
      ctx.addIssue({
        code: "custom",
        path: ["a_aporte"],
        message: "El aporte solo no es una cuota: regístralo como transferencia",
      });
  });

export const prestamoSchema = z
  .object({
    id: uuidOpcional,
    deudor: z.string().trim().min(1, "¿A quién le prestaste?").max(80),
    monto: monto(),
    fecha: fechaISO,
    fecha_esperada: fechaOpcional,
    cuenta_origen_id: uuidOpcional,
    notas: textoOpcional(300),
  })
  .superRefine((p, ctx) => {
    // Solo uno que ya existía sin cuenta (venía de una deuda con un amigo) puede seguir sin ella.
    if (!p.cuenta_origen_id && !p.id)
      ctx.addIssue({ code: "custom", path: ["cuenta_origen_id"], message: "Elige la cuenta" });
    if (p.fecha_esperada && p.fecha_esperada < p.fecha)
      ctx.addIssue({ code: "custom", path: ["fecha_esperada"], message: "Debe ser posterior a la fecha del préstamo" });
  });

export const abonoSchema = z.object({
  id: uuidOpcional,
  prestamo_otorgado_id: uuid,
  fecha: fechaISO,
  monto: monto(),
  cuenta_id: uuid,
  descripcion: textoOpcional(200),
});

export const castigoSchema = z.object({
  id: uuid,
  motivo_castigo: z.string().trim().min(3, "Cuéntale a tu yo del futuro por qué").max(200),
});

export const reembolsoSchema = z.object({
  cuenta_id: uuid,
  fecha: fechaISO,
  monto: monto(),
  descripcion: textoOpcional(200),
  movimientos: z.preprocess((v) => (typeof v === "string" && v ? v.split(",") : []), z.array(uuid)),
  compras: z.preprocess((v) => (typeof v === "string" && v ? v.split(",") : []), z.array(uuid)),
});

/** Presupuesto del mes: las líneas llegan como JSON [{categoria_id, monto}] (monto en pesos). */
export const presupuestoSchema = z.object({
  periodo_id: uuid,
  plantilla: checkbox,
  items: z.preprocess(
    (v) => {
      if (typeof v !== "string") return v;
      try {
        return JSON.parse(v);
      } catch {
        return null;
      }
    },
    z
      .array(
        z.object({
          categoria_id: uuid,
          monto: z.number().nonnegative("No puede ser negativo").lt(1_000_000_000_000, "Monto demasiado grande"),
        }),
        { message: "Presupuesto inválido" },
      )
      .max(300)
      .refine((items) => new Set(items.map((i) => i.categoria_id)).size === items.length, "Categoría repetida"),
  ),
});

// ── Salud financiera (F5) ─────────────────────────────────────────────────

export const TIPOS_META = ["fondo_emergencia", "ahorro", "compra", "pagar_deuda"] as const;

export const metaSchema = z
  .object({
    id: uuidOpcional,
    nombre: z.string().trim().min(1, "Ponle un nombre").max(80, "Máximo 80 caracteres"),
    tipo: z.enum(TIPOS_META, { message: "Elige el tipo de meta" }),
    monto_objetivo: monto(),
    fecha_objetivo: fechaOpcional,
    cuenta_id: uuidOpcional,
    deuda_id: uuidOpcional,
    aporte_mensual: montoOpcional,
    notas: textoOpcional(300),
  })
  .superRefine((m, ctx) => {
    if (m.tipo === "pagar_deuda" && !m.deuda_id)
      ctx.addIssue({ code: "custom", path: ["deuda_id"], message: "Elige la deuda" });
    if (m.tipo !== "pagar_deuda" && !m.cuenta_id)
      ctx.addIssue({ code: "custom", path: ["cuenta_id"], message: "Elige dónde guardas la plata" });
  })
  .transform((m) => ({
    ...m,
    cuenta_id: m.tipo === "pagar_deuda" ? null : m.cuenta_id,
    deuda_id: m.tipo === "pagar_deuda" ? m.deuda_id : null,
  }));

/** Porcentaje obligatorio ("20" → 0.2). */
const porcentaje = porcentajeOpcional.refine((v) => v !== null, "Escribe el porcentaje");
const meses = z.preprocess(
  (v) => (typeof v === "string" ? Number(v.replace(",", ".")) : v),
  z.number({ message: "Número de meses inválido" }).min(0, "No puede ser negativo").max(36, "Máximo 36 meses"),
);

const par = <T extends z.ZodType>(esquema: T) => ({ sano: esquema, riesgo: esquema });

export const umbralesSchema = z
  .object({
    tasa_ahorro: z.object(par(porcentaje)),
    carga_deuda: z.object(par(porcentaje)),
    utilizacion_tc: z.object(par(porcentaje)),
    costo_financiero: z.object(par(porcentaje)),
    gastos_fijos: z.object(par(porcentaje)),
    fondo_emergencia: z.object(par(meses)),
    puntualidad: z.object(par(porcentaje)),
    tasa_usura_ea: porcentajeOpcional,
  })
  .superRefine((u, ctx) => {
    const mayorEsMejor = ["tasa_ahorro", "fondo_emergencia", "puntualidad"];
    for (const [k, v] of Object.entries(u)) {
      if (!v || typeof v !== "object" || !("sano" in v)) continue;
      const { sano, riesgo } = v as { sano: number; riesgo: number };
      if (mayorEsMejor.includes(k) ? sano < riesgo : sano > riesgo)
        ctx.addIssue({
          code: "custom",
          path: [k, "riesgo"],
          message: mayorEsMejor.includes(k)
            ? "Debe ser menor o igual al umbral sano"
            : "Debe ser mayor o igual al umbral sano",
        });
    }
  });

/** Los umbrales llegan como campos planos "tasa_ahorro.sano" desde el formulario. */
export function anidarCampos(datos: Record<string, unknown>) {
  const r: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(datos)) {
    const [a, b] = k.split(".");
    if (b) r[a] = { ...((r[a] as object) ?? {}), [b]: v };
    else r[a] = v;
  }
  return r;
}

export const pilaSchema = z.object({
  ibc_pct: porcentaje,
  salud_pct: porcentaje,
  pension_pct: porcentaje,
  arl_clase: z.coerce.number().int().min(1, "Clase I a V").max(5, "Clase I a V"),
  smmlv: monto(),
});

// ---------------------------------------------------------------------------
// API de Atajos de iPhone (docs/08 §3.2). Atajos envía JSON donde casi todo puede llegar como
// texto (o vacío): se normaliza aquí; el monto lo interpreta `normalizarMonto` en la ruta.
// ---------------------------------------------------------------------------

const vacioAUndefined = (v: unknown) =>
  v === null || v === undefined || (typeof v === "string" && v.trim() === "") ? undefined : v;
const textoAtajo = (max: number) =>
  z.preprocess(
    (v) => (typeof v === "number" ? String(v) : vacioAUndefined(v)),
    z.string().trim().max(max, `Máximo ${max} caracteres`).optional(),
  );
const montoAtajo = z.preprocess(vacioAUndefined, z.union([z.string(), z.number()]).optional());

export const FUENTES_ATAJO = ["wallet", "sms", "rapido", "dictado"] as const;
export const TIPOS_ATAJO = ["gasto", "ingreso", "transferencia"] as const;
const fuenteAtajo = z.preprocess(
  (v) => (typeof v === "string" ? v.trim().toLowerCase() : v),
  z.enum(FUENTES_ATAJO).catch("rapido"),
);
const tipoAtajo = z.preprocess(
  (v) => (typeof v === "string" ? v.trim().toLowerCase() : vacioAUndefined(v)),
  z.enum(TIPOS_ATAJO, { message: "Tipo inválido: usa gasto, ingreso o transferencia" }).optional(),
);

export const contextoAtajoSchema = z.object({
  fuente: fuenteAtajo,
  tipo: tipoAtajo.catch(undefined),
  /** Texto del SMS o frase dictada. */
  texto: textoAtajo(1000).catch(undefined),
  /** Datos de la automatización Wallet: tarjeta, comercio y monto de la transacción. */
  wallet: z
    .object({ tarjeta: textoAtajo(80), comercio: textoAtajo(120), monto: montoAtajo })
    .partial()
    .optional()
    .catch(undefined),
  monto: montoAtajo.catch(undefined),
  /** Campos planos de Wallet (más fáciles de enviar desde Atajos que el objeto `wallet`). */
  tarjeta: textoAtajo(80).catch(undefined),
  comercio: textoAtajo(120).catch(undefined),
  /** "automatico": si ya se conoce el origen, el atajo registra sin preguntar (queda por revisar). */
  modo: z.preprocess(
    (v) => (typeof v === "string" ? v.trim().toLowerCase().replace("á", "a") : v),
    z.enum(["preguntar", "automatico"]).catch("preguntar"),
  ),
});

export const registrarAtajoSchema = z.object({
  /** La de /contexto: "<uuid>.<datos>" (fuente, tipo, comercio y alias empaquetados). */
  clave: z.preprocess(vacioAUndefined, z.string().trim().min(8).max(1500).optional()),
  /** Opcionales: si no vienen, se toman de la clave empaquetada. */
  fuente: z.preprocess(
    (v) => (typeof v === "string" ? v.trim().toLowerCase() : vacioAUndefined(v)),
    z.enum(FUENTES_ATAJO).optional().catch(undefined),
  ),
  tipo: tipoAtajo,
  /** "t:<id>", "c:<id>" o el id de la cuenta. */
  origen: z.preprocess(
    (v) => (typeof v === "string" ? v.trim().replace(/^[tc]:/i, "") : v),
    z.uuid({ message: "Elige el origen del pago" }),
  ),
  /** Solo transferencias: id de la cuenta destino o "efectivo" (por defecto). */
  destino: z.preprocess(
    (v) => (typeof v === "string" ? v.trim().replace(/^c:/i, "") : vacioAUndefined(v)),
    z.union([z.uuid(), z.literal("efectivo")], { message: "Destino inválido" }).optional(),
  ),
  monto: z.preprocess(vacioAUndefined, z.union([z.string(), z.number()], { message: "Escribe el monto" })),
  descripcion: textoAtajo(200),
  comercio: textoAtajo(80),
  /** "auto" (por defecto), "pendiente" o el id de una categoría. */
  categoria: z.preprocess(
    vacioAUndefined,
    z.union([z.literal("auto"), z.literal("pendiente"), z.uuid()], { message: "Categoría inválida" }).optional(),
  ),
  cuotas: z.preprocess(
    vacioAUndefined,
    z.coerce
      .number({ message: "Cuotas inválidas" })
      .int()
      .min(1, "Las cuotas van de 1 a 48")
      .max(48, "Las cuotas van de 1 a 48")
      .optional(),
  ),
  revisar: z.preprocess(
    (v) =>
      v === true ||
      v === 1 ||
      (typeof v === "string" && ["true", "1", "si", "sí", "yes"].includes(v.trim().toLowerCase())),
    z.boolean(),
  ),
  /** Lista [{tipo, valor}] o texto "tipo:valor|tipo:valor" (más fácil desde Atajos). */
  alias: z
    .union([
      z.string().max(400),
      z
        .array(
          z.object({
            tipo: z.enum(["wallet_tarjeta", "sms_ultimos4", "nombre_dictado"]),
            valor: z.string().trim().min(1).max(80),
          }),
        )
        .max(3),
    ])
    .optional()
    .catch(undefined),
});

export type ContextoAtajo = z.infer<typeof contextoAtajoSchema>;
export type RegistrarAtajo = z.infer<typeof registrarAtajoSchema>;

// ── Cuentas de usuario (F7) ────────────────────────────────────────────────

const correo = z
  .string({ message: "Escribe el correo" })
  .trim()
  .toLowerCase()
  .max(254, "Correo demasiado largo")
  .pipe(z.email("Escribe un correo válido"));

export const usuarioNuevoSchema = z.object({
  nombre: z.string({ message: "Escribe el nombre" }).trim().min(1, "Escribe el nombre").max(80, "Máximo 80 caracteres"),
  email: correo,
  celular: textoOpcional(20),
  ciudad: textoOpcional(60),
});

// ── Amigos y deudas compartidas (F9.3) ───────────────────────────────────

export const amistadSchema = z.object({ email: correo, nombre: textoOpcional(80) });

export const deudaCompartidaSchema = z
  .object({
    amigo_id: uuid,
    sentido: z.enum(["preste", "me_prestaron"], { message: "Indica quién prestó" }),
    monto: monto(),
    fecha: fechaISO,
    fecha_esperada: fechaOpcional,
    nota: textoOpcional(200),
    /** Vacía = no mover ninguna cuenta. */
    cuenta_id: uuidOpcional,
  })
  .superRefine((d, ctx) => {
    if (d.fecha_esperada && d.fecha_esperada < d.fecha)
      ctx.addIssue({ code: "custom", path: ["fecha_esperada"], message: "Debe ser posterior a la fecha de la deuda" });
  });

export const respuestaDeudaSchema = z.object({ id: uuid, cuenta_id: uuidOpcional });

export const pagoCompartidoSchema = z.object({
  deuda_id: uuid,
  monto: monto(),
  fecha: fechaISO,
  cuenta_id: uuid,
  nota: textoOpcional(200),
});

export const respuestaPagoSchema = z.object({ id: uuid, cuenta_id: uuid });

// ── El parche (F9.4) ─────────────────────────────────────────────────────

const motivo = z
  .string({ message: "Escribe el motivo" })
  .trim()
  .min(1, "Escribe el motivo")
  .max(200, "Máximo 200 caracteres");

export const parcheSchema = z
  .object({
    nombre: z
      .string({ message: "Escribe el nombre" })
      .trim()
      .min(1, "Escribe el nombre")
      .max(60, "Máximo 60 caracteres"),
    fecha_inicio: fechaISO,
    fecha_fin: fechaOpcional,
    amigos: z.array(uuid).max(29),
    /** Nombres separados por coma o por línea. */
    invitados: z
      .string()
      .default("")
      .transform((t) => t.split(/[,\n]/).flatMap((n) => n.trim() || []))
      .pipe(z.array(z.string().max(60, "Cada nombre puede tener hasta 60 caracteres")).max(29, "Máximo 30 personas")),
  })
  .refine((d) => !d.fecha_fin || d.fecha_fin >= d.fecha_inicio, {
    path: ["fecha_fin"],
    message: "Debe ser posterior al inicio",
  });

export const integranteSchema = z
  .object({ parche_id: uuid, amigo_id: uuidOpcional, nombre: textoOpcional(60) })
  .refine((d) => d.amigo_id || d.nombre, { path: ["nombre"], message: "Escribe el nombre" });

const partes = z.preprocess(
  (v) => {
    try {
      return JSON.parse(String(v));
    } catch {
      return null;
    }
  },
  z
    .array(z.object({ integrante: uuid, monto: z.number().positive() }), { message: "Elige entre quiénes se divide" })
    .min(1, "Elige entre quiénes se divide"),
);

export const gastoParcheSchema = z
  .object({
    parche_id: uuid,
    concepto: z
      .string({ message: "Escribe qué se pagó" })
      .trim()
      .min(1, "Escribe qué se pagó")
      .max(80, "Máximo 80 caracteres"),
    monto: monto(),
    fecha: fechaISO,
    pagador: uuid,
    partes,
    conta: z.enum(["cuenta", "sin_cuenta", "pendiente"]).default("pendiente"),
    cuenta_id: uuidOpcional,
    categoria_id: uuidOpcional,
  })
  .refine((d) => d.partes.reduce((a, p) => a + aCentavos(p.monto), 0) === aCentavos(d.monto), {
    path: ["partes"],
    message: "Las partes no suman el total",
  });

/** Sin cuenta: ya lo registró aparte y no se mueve nada. */
export const cuentaParcheSchema = z.object({ id: uuid, cuenta_id: uuidOpcional, categoria_id: uuidOpcional });

export const pagoParcheSchema = z.object({
  parche_id: uuid,
  de: uuid,
  a: uuid,
  monto: monto(),
  fecha: fechaISO,
  cuenta_id: uuidOpcional,
  categoria_id: uuidOpcional,
});

export const anularParcheSchema = z.object({ id: uuid, motivo });

export const bloqueoSchema = z.object({
  user_id: uuid,
  motivo: z
    .string({ message: "Escribe el motivo" })
    .trim()
    .min(1, "Escribe el motivo")
    .max(300, "Máximo 300 caracteres"),
});

export const MIN_CONTRASENA = 10;

export const contrasenaNuevaSchema = z
  .object({
    token_hash: z.string({ message: "Enlace inválido" }).min(1, "Enlace inválido").max(200, "Enlace inválido"),
    // 72 es el máximo que admite Supabase Auth (bcrypt), en bytes.
    password: z
      .string({ message: "Escribe la contraseña" })
      .min(MIN_CONTRASENA, `Mínimo ${MIN_CONTRASENA} caracteres`)
      .refine((v) => new TextEncoder().encode(v).length <= 72, "Demasiado larga"),
    confirmacion: z.string({ message: "Repite la contraseña" }),
  })
  .refine((d) => d.password === d.confirmacion, { path: ["confirmacion"], message: "Las contraseñas no coinciden" });

export type ErroresCampo = Record<string, string>;

/** Primer mensaje por campo, listo para pintar bajo cada input. */
export function erroresPorCampo(error: z.ZodError): ErroresCampo {
  const errores: ErroresCampo = {};
  for (const issue of error.issues) {
    const clave = issue.path.join(".") || "_";
    errores[clave] ??= issue.message;
  }
  return errores;
}
