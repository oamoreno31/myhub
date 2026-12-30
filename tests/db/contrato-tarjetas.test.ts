/**
 * Prueba de contrato: `recalcular_tarjeta` (SQL) y `libroMayor` (TypeScript, usado en las
 * vistas previas) deben dar exactamente el mismo resultado. Si una cambia, la otra también.
 */
import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { dividirRedondeado, dolaresAPesos, type Moneda } from "@/lib/domain/dinero";
import {
  type CompraTC,
  cuotasDeCompra,
  type ExtractoTC,
  libroDe,
  libroMayor,
  type PagoTC,
} from "@/lib/domain/tarjetas";
import { comoUsuario, crearBaseDePruebas, crearUsuario } from "./pg-supabase";

const OMAR = "00000000-0000-4000-8000-000000000001";
let db: PGlite;
let ahorros: string;
let mercado: string;

beforeAll(async () => {
  db = await crearBaseDePruebas();
  await crearUsuario(db, OMAR, "oamoreno31@gmail.com");
  await comoUsuario(db, OMAR);
  ahorros = (
    await db.query<{ id: string }>("insert into cuentas (nombre, tipo) values ('Ahorros', 'ahorros') returning id")
  ).rows[0].id;
  mercado = (await db.query<{ id: string }>("select id from categorias where nombre = 'Mercado'")).rows[0].id;
}, 60_000);

/** Generador pseudoaleatorio determinístico (mulberry32). */
function azar(semilla: number) {
  let a = semilla;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const dia = (d: Date) => d.toISOString().slice(0, 10);
const sumarDias = (iso: string, n: number) => dia(new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000));

type Escenario = {
  diaCorte: number;
  compras: Omit<CompraTC, "id">[];
  extractos: Omit<ExtractoTC, "id">[];
  pagos: Omit<PagoTC, "id">[];
};

function escenario(semilla: number): Escenario {
  const r = azar(semilla);
  const entre = (a: number, b: number) => a + Math.floor(r() * (b - a + 1));
  const diaCorte = [5, 15, 28, 30, 31][entre(0, 4)];
  const compras: Escenario["compras"] = [];
  const extractos: Escenario["extractos"] = [];
  const pagos: Escenario["pagos"] = [];
  // Generador aparte: agregar el alterno no cambia los escenarios que ya se probaban.
  const r2 = azar(semilla + 1);
  let deuda = 0;
  for (let m = 0; m < 6; m++) {
    const mes = `2026-${String(3 + m).padStart(2, "0")}`;
    for (let k = entre(1, 4); k > 0; k--) {
      const tipo = (["compra", "compra", "compra", "avance", "devolucion", "ajuste"] as const)[entre(0, 5)];
      const monto = tipo === "ajuste" ? entre(-5000, 5000) * 10 || 100 : entre(1, 400) * 5000 + entre(0, 99) / 100;
      compras.push({
        fecha: `${mes}-${String(entre(1, 28)).padStart(2, "0")}`,
        tipo,
        monto,
        num_cuotas: entre(1, 3) === 1 ? entre(2, 24) : 1,
      });
      deuda += tipo === "devolucion" ? -monto : monto;
    }
    const corte = `${mes}-${String(Math.min(diaCorte, 28)).padStart(2, "0")}`;
    const total = Math.max(0, Math.round(deuda * (0.95 + r() * 0.12)));
    const minimo = Math.round(total * (0.1 + r() * 0.3));
    const alterno = minimo > 20000 && r2() < 0.8 ? Math.round(minimo * (0.2 + r2() * 0.25)) : null;
    const desglose = r() < 0.4;
    extractos.push({
      fecha_corte: corte,
      fecha_limite_pago: sumarDias(corte, 15),
      pago_total_banco: total,
      pago_minimo_banco: minimo,
      pago_alterno_banco: alterno,
      intereses: desglose ? entre(0, 60000) : null,
      cuota_manejo: desglose ? 32900 : null,
    });
    for (let k = entre(0, 3); k > 0; k--) {
      const opcion = entre(0, 4);
      const monto = [total, minimo, Math.round(minimo * 0.5) + 1, entre(1, 200) * 10000, minimo + 500][opcion] || 1000;
      pagos.push({ fecha: sumarDias(corte, entre(-3, 20)), monto });
      deuda -= monto;
    }
  }
  // En la mitad de los escenarios el último extracto queda pagado solo con el mínimo alterno.
  const ultimo = extractos[extractos.length - 1];
  if (semilla % 2 === 0 && ultimo.pago_alterno_banco) {
    const anteriores = pagos.filter((p) => p.fecha < ultimo.fecha_corte);
    pagos.splice(0, pagos.length, ...anteriores, {
      fecha: sumarDias(ultimo.fecha_corte, 5),
      monto: ultimo.pago_alterno_banco,
    });
  }
  return { diaCorte, compras, extractos, pagos };
}

/** El mismo escenario en dólares: montos divididos por 4.000 y una TRM distinta cada vez. */
function enDolares(e: Escenario, semilla: number): Escenario & { trm: () => number } {
  const r = azar(semilla + 2);
  const trm = () => 3200 + Math.floor(r() * 150_000) / 100;
  const usd = <T extends number | null | undefined>(v: T) =>
    (v === null || v === undefined ? v : Math.round(v / 40) / 100 || 0.01) as T;
  return {
    diaCorte: e.diaCorte,
    trm,
    compras: e.compras.map((c) => ({ ...c, monto: usd(Number(c.monto)) })),
    extractos: e.extractos.map((x) => ({
      ...x,
      pago_total_banco: usd(Number(x.pago_total_banco)),
      pago_minimo_banco: usd(Number(x.pago_minimo_banco)),
      pago_alterno_banco: usd(x.pago_alterno_banco as number | null),
      intereses: usd(x.intereses as number | null),
      cuota_manejo: usd(x.cuota_manejo as number | null),
      trm: trm(),
    })),
    pagos: e.pagos.map((p) => ({ ...p, monto: usd(Number(p.monto)) })),
  };
}

async function crearTarjeta(i: number, diaCorte: number, usd = false) {
  return (
    await db.query<{ id: string }>(
      "select crear_tarjeta($1, 'visa', null, 10000000, $2::smallint, 10::smallint, p_maneja_usd => $3) as id",
      [`Tarjeta ${usd ? "USD " : ""}${i}`, diaCorte, usd],
    )
  ).rows[0].id;
}

async function cargar(e: Escenario, tarjeta: string, trm?: () => number) {
  const moneda: Moneda = trm ? "USD" : "COP";
  // Se insertan en un orden distinto al cronológico para probar que el orden no importa.
  for (const c of [...e.compras].reverse()) {
    await db.query(
      `insert into compras_tc (tarjeta_id, fecha, tipo, monto, num_cuotas, categoria_id, descripcion, cuenta_destino_id,
                               libro, moneda, monto_origen, trm)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $9, $10, $11)`,
      [
        tarjeta,
        c.fecha,
        c.tipo,
        c.monto,
        c.num_cuotas,
        c.tipo === "compra" || c.tipo === "devolucion" ? mercado : null,
        c.tipo === "ajuste" ? "Ajuste" : null,
        c.tipo === "avance" ? ahorros : null,
        moneda,
        trm ? c.monto : null,
        trm?.() ?? null,
      ],
    );
  }
  for (const p of e.pagos) {
    await db.query(
      `insert into pagos_tc (tarjeta_id, cuenta_origen_id, fecha, monto, moneda, monto_origen, trm)
       values ($1, $2, $3, $4, $5, $6, $7)`,
      [tarjeta, ahorros, p.fecha, p.monto, moneda, trm ? p.monto : null, trm?.() ?? null],
    );
  }
  for (const x of e.extractos) {
    await db.query(
      `insert into extractos_tc (tarjeta_id, fecha_corte, fecha_limite_pago, pago_total_banco, pago_minimo_banco, intereses, cuota_manejo, pago_alterno_banco, moneda, trm)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [
        tarjeta,
        x.fecha_corte,
        x.fecha_limite_pago,
        x.pago_total_banco,
        x.pago_minimo_banco,
        x.intereses,
        x.cuota_manejo,
        x.pago_alterno_banco,
        moneda,
        x.trm ?? null,
      ],
    );
  }
}

const TS = `to_char(created_at, 'YYYY-MM-DD"T"HH24:MI:SS.US')`;
const num = (v: unknown) => (v === null ? null : Number(v));

async function leer(tarjeta: string, moneda: Moneda = "COP") {
  const compras = (
    await db.query<CompraTC>(
      `select id, fecha::text, tipo, monto::float8 as monto, libro, monto_origen::float8 as monto_origen, num_cuotas, ${TS} as created_at from compras_tc where tarjeta_id = $1`,
      [tarjeta],
    )
  ).rows;
  const extractos = (
    await db.query<ExtractoTC & Record<string, unknown>>(
      `select *, fecha_corte::text as fecha_corte, fecha_limite_pago::text as fecha_limite_pago, ${TS} as created_at
       from extractos_tc where tarjeta_id = $1`,
      [tarjeta],
    )
  ).rows;
  const pagos = (
    await db.query<PagoTC & Record<string, unknown>>(
      `select *, fecha::text as fecha, monto::float8 as monto, ${TS} as created_at from pagos_tc where tarjeta_id = $1`,
      [tarjeta],
    )
  ).rows;
  const estado = (
    await db.query<{ capital: string; otros_pendientes: string }>(
      moneda === "USD"
        ? "select capital_usd as capital, otros_pendientes_usd as otros_pendientes from v_estado_tarjetas where id = $1"
        : "select capital, otros_pendientes from v_estado_tarjetas where id = $1",
      [tarjeta],
    )
  ).rows[0];
  return { ...libroDe(moneda, { compras, extractos, pagos }), estado };
}

type Libro = Awaited<ReturnType<typeof leer>>;

function comparar(bd: Libro, diaCorte: number, moneda: Moneda) {
  const ts = libroMayor(bd.compras, bd.extractos, bd.pagos, { diaCorte, moneda });
  for (const x of bd.extractos) {
    expect(
      {
        saldo_sistema_al_corte: num(x.saldo_sistema_al_corte),
        otros_generados: num(x.otros_generados),
        otros_generados_cop: num(x.otros_generados_cop),
        capital_facturado: num(x.capital_facturado),
        minimo_estimado: num(x.minimo_estimado),
        diferencia_no_explicada: num(x.diferencia_no_explicada),
        alerta: x.alerta,
        pagado: num(x.pagado),
        estado: x.estado,
      },
      `extracto ${moneda} ${x.fecha_corte}`,
    ).toEqual(ts.extractos[x.id]);
  }
  for (const p of bd.pagos as (PagoTC & Record<string, unknown>)[]) {
    expect(
      {
        extracto_id: p.extracto_id,
        tipo_calculado: p.tipo_calculado,
        imputado_otros: num(p.imputado_otros),
        imputado_capital: num(p.imputado_capital),
        saldo_a_favor: num(p.saldo_a_favor),
        diferencia_cambio: num(p.diferencia_cambio),
      },
      `pago ${moneda} ${p.fecha}`,
    ).toEqual(ts.pagos[p.id]);
  }
  expect(num(bd.estado.capital)).toBe(ts.capital);
  expect(num(bd.estado.otros_pendientes)).toBe(Math.max(ts.otros, 0));
  return ts;
}

const vistos = { tipos: new Set<string>(), alertas: new Set<string>(), estados: new Set<string>(), aFavor: 0 };

const vistosUsd = { tipos: new Set<string>(), aFavor: 0, enContra: 0 };

describe("contrato recalcular_tarjeta ↔ libroMayor", () => {
  it.each(Array.from({ length: 12 }, (_, i) => i + 1))("escenario aleatorio #%i", async (semilla) => {
    const e = escenario(semilla * 7919);
    const tarjeta = await crearTarjeta(semilla, e.diaCorte);
    await cargar(e, tarjeta);
    const bd = await leer(tarjeta);
    expect(bd.extractos).toHaveLength(6);
    for (const p of bd.pagos as (PagoTC & Record<string, unknown>)[]) {
      vistos.tipos.add(String(p.tipo_calculado));
      if (Number(p.saldo_a_favor) > 0) vistos.aFavor++;
    }
    for (const x of bd.extractos) {
      vistos.estados.add(String(x.estado));
      if (x.alerta) vistos.alertas.add(String(x.alerta));
    }
    comparar(bd, e.diaCorte, "COP");
  });

  it.each(Array.from({ length: 12 }, (_, i) => i + 1))("los dos libros, pesos y dólares, #%i", async (semilla) => {
    const pesos = escenario(semilla * 104_729);
    const dolares = enDolares(escenario(semilla * 7919), semilla);
    const tarjeta = await crearTarjeta(semilla, pesos.diaCorte, true);
    // Los dos se registran en la misma tarjeta: ninguno puede afectar al otro.
    await cargar(dolares, tarjeta, dolares.trm);
    await cargar(pesos, tarjeta);
    comparar(await leer(tarjeta), pesos.diaCorte, "COP");
    const usd = await leer(tarjeta, "USD");
    comparar(usd, pesos.diaCorte, "USD");
    for (const p of usd.pagos as (PagoTC & Record<string, unknown>)[]) {
      vistosUsd.tipos.add(String(p.tipo_calculado));
      if (Number(p.diferencia_cambio) > 0) vistosUsd.enContra++;
      if (Number(p.diferencia_cambio) < 0) vistosUsd.aFavor++;
    }
  });

  it("los escenarios en dólares cubren diferencias a favor y en contra", () => {
    expect([...vistosUsd.tipos].sort()).toEqual(["alterno", "inferior_minimo", "minimo", "otro", "total"]);
    expect(vistosUsd.enContra).toBeGreaterThan(0);
    expect(vistosUsd.aFavor).toBeGreaterThan(0);
  });

  it("la conversión a pesos redondea igual que Postgres, también en las mitades y con signo", async () => {
    const r = azar(7);
    const casos = Array.from({ length: 300 }, (_, n) => ({
      n,
      usd: Math.round((r() - 0.5) * 2_000_000_00) / 100,
      trm: [4000.5, 0.5, 3419.64, 1][n % 4],
      a: Math.round((r() - 0.5) * 900_000_000_000),
      b: 1 + Math.floor(r() * 5_000_000),
      d: [2, 200, 7, 5_000_000][n % 4],
    }));
    const { rows } = await db.query<{ cop: number; parte: number }>(
      `select round(c.usd * c.trm, 2)::float8 as cop, round(c.a * c.b / c.d, 0)::float8 as parte
       from jsonb_to_recordset($1::jsonb) as c(n int, usd numeric, trm numeric, a numeric, b numeric, d numeric) order by c.n`,
      [JSON.stringify(casos)],
    );
    expect(rows).toEqual(
      casos.map((c) => ({ cop: dolaresAPesos(c.usd, c.trm), parte: dividirRedondeado(c.a, c.b, c.d) })),
    );
  });

  it("los escenarios cubren todas las ramas", () => {
    expect([...vistos.tipos].sort()).toEqual(["alterno", "inferior_minimo", "minimo", "otro", "total"]);
    expect([...vistos.estados].sort()).toEqual([
      "alterno_cubierto",
      "minimo_cubierto",
      "pagado_total",
      "parcial",
      "pendiente",
    ]);
    expect(vistos.alertas.size).toBe(2);
    expect(vistos.aFavor).toBeGreaterThan(0);
  });

  it("cuotas_de_compra coincide con cuotasDeCompra", async () => {
    const casos: CompraTC[] = [];
    const r = azar(42);
    for (let i = 0; i < 150; i++) {
      const tipo = (["compra", "avance", "devolucion", "ajuste"] as const)[i % 4];
      casos.push({
        id: String(i),
        fecha: `2026-${String(1 + (i % 12)).padStart(2, "0")}-${String(1 + Math.floor(r() * 28)).padStart(2, "0")}`,
        tipo,
        monto: Math.round(r() * 5_000_000_00) / 100 + 0.01,
        num_cuotas: 1 + Math.floor(r() * 48),
      });
    }
    for (const diaCorte of [1, 15, 29, 31]) {
      const { rows } = await db.query<{ n: number; numero: number; corte: string; valor: number }>(
        `select c.n, q.numero, q.corte::text as corte, q.valor::float8 as valor
         from jsonb_to_recordset($1::jsonb) as c(n int, fecha date, tipo tipo_compra_tc, monto numeric, num_cuotas smallint),
         lateral cuotas_de_compra(c.fecha, c.tipo, c.monto, c.num_cuotas, $2::smallint) q
         order by c.n, q.numero`,
        [JSON.stringify(casos.map((c, n) => ({ ...c, n }))), diaCorte],
      );
      const esperado = casos.flatMap((c, n) => cuotasDeCompra(c, diaCorte).map((q) => ({ n, ...q })));
      expect(rows).toEqual(esperado);
    }
  });
});
