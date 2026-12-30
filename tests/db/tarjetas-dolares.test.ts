/** Tarjetas con deuda en dólares (doc 03 §10): dos libros, gasto en pesos y diferencia en cambio. */
import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { aplicarDesde, comoUsuario, crearBaseDePruebas, crearUsuario } from "./pg-supabase";

const MIGRACION = "20261230000600_tarjetas_en_dolares.sql";
const ANA = "00000000-0000-4000-8000-000000000001";
const BETO = "00000000-0000-4000-8000-000000000002";
let db: PGlite;
let cuenta: string;
let mercado: string;
let tarjeta: string;
let previa: string;
let antes: unknown;
let n = 0;

const uno = async <T>(sql: string, p: unknown[] = []) => (await db.query<T>(sql, p)).rows[0];
const num = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, Number(v)]));
const crear = async (usd: boolean) =>
  (
    await uno<{ id: string }>(
      "select crear_tarjeta($1, 'mastercard', null, 5000000, 15::smallint, 5::smallint, p_maneja_usd => $2) as id",
      [`Master ${++n}`, usd],
    )
  ).id;
const comprar = (usd: number, trm: number, fecha: string, extra: { libro?: string; tipo?: string } = {}) =>
  uno<{ id: string; monto: string; libro: string }>(
    `insert into compras_tc (tarjeta_id, fecha, tipo, monto, categoria_id, descripcion, libro, moneda, monto_origen, trm)
     values ($1, $2, $3, 1, $4, 'Prueba', $5, 'USD', $6, $7) returning id, monto, libro`,
    [tarjeta, fecha, extra.tipo ?? "compra", extra.tipo === "ajuste" ? null : mercado, extra.libro ?? "USD", usd, trm],
  );
const extracto = async (total: number, minimo: number, trm: number | null, corte = "2026-12-15") =>
  (
    await uno<{ id: string }>(
      `insert into extractos_tc (tarjeta_id, fecha_corte, fecha_limite_pago, pago_total_banco, pago_minimo_banco, moneda, trm)
       values ($1, $2::date, $2::date + 21, $3, $4, $5, $6) returning id`,
      [tarjeta, corte, total, minimo, trm === null ? "COP" : "USD", trm],
    )
  ).id;
const pagar = async (usd: number, trm: number, fecha: string) => {
  const { id } = await uno<{ id: string }>(
    `insert into pagos_tc (tarjeta_id, cuenta_origen_id, fecha, monto, moneda, monto_origen, trm)
     values ($1, $2, $3, 1, 'USD', $4, $5) returning id`,
    [tarjeta, cuenta, fecha, usd, trm],
  );
  return uno<Record<string, unknown>>("select * from pagos_tc where id = $1", [id]);
};
const estado = async () => uno<Record<string, unknown>>("select * from v_estado_tarjetas where id = $1", [tarjeta]);
const obligacion = (id: string) =>
  uno<Record<string, unknown>>("select *, mes::text as mes from v_obligaciones_mes where extracto_id = $1", [id]);
/** Gasto total de la persona según las tres vistas (deben coincidir siempre). */
const gastos = async () => {
  const r = await uno<Record<string, unknown>>(
    `select (select coalesce(sum(total), 0) from v_consumo_mes) as consumo,
            (select coalesce(sum(total), 0) from v_gasto_categoria_mes) as categorias,
            (select coalesce(sum(gastos), 0) from v_resumen_periodo) as resumen`,
  );
  const v = num(r);
  expect(v.categorias).toBe(v.consumo);
  expect(v.resumen).toBe(v.consumo);
  return v.consumo;
};

beforeAll(async () => {
  db = await crearBaseDePruebas({ antesDe: MIGRACION });
  await crearUsuario(db, ANA, "ana@example.com");
  await crearUsuario(db, BETO, "beto@example.com");
  await comoUsuario(db, ANA);
  cuenta = (
    await uno<{ id: string }>(
      "insert into cuentas (nombre, tipo, saldo_inicial) values ('Ahorros', 'ahorros', 9000000) returning id",
    )
  ).id;
  mercado = (await uno<{ id: string }>("select id from categorias where nombre = 'Mercado'")).id;
  // Antes de la migración: una tarjeta con una compra en dólares cobrada en pesos.
  previa = (
    await uno<{ id: string }>("select crear_tarjeta('Vieja', 'visa', null, 5000000, 15::smallint, 5::smallint) as id")
  ).id;
  await db.query(
    `insert into compras_tc (tarjeta_id, fecha, monto, categoria_id, moneda, monto_origen, trm)
     values ($1, '2026-11-20', 380000, $2, 'USD', 100, 3800)`,
    [previa, mercado],
  );
  await db.query(
    `insert into extractos_tc (tarjeta_id, fecha_corte, fecha_limite_pago, pago_total_banco, pago_minimo_banco)
     values ($1, '2026-12-15', '2027-01-05', 390000, 50000)`,
    [previa],
  );
  await db.query(
    "insert into pagos_tc (tarjeta_id, cuenta_origen_id, fecha, monto) values ($1, $2, '2026-12-20', 50000)",
    [previa, cuenta],
  );
  const foto =
    "select capital, otros_pendientes, deuda_total, costo_financiero_total, ultimo_pago_minimo, ultimo_pagado, ultimo_estado from v_estado_tarjetas where id = $1";
  antes = await uno(foto, [previa]);
  await aplicarDesde(db, MIGRACION);
  await comoUsuario(db, ANA);
  await db.query("select recalcular_tarjeta($1)", [previa]);
  expect(await uno(foto, [previa])).toEqual(antes);
}, 60_000);

beforeEach(async () => {
  tarjeta = await crear(true);
});

describe("tarjetas en dólares", () => {
  it("lo que ya existía queda en pesos y sin dólares", async () => {
    const t = await uno<Record<string, unknown>>("select * from v_estado_tarjetas where id = $1", [previa]);
    expect(t).toMatchObject({ maneja_usd: false, primera_actividad_usd: null, ultimo_usd_extracto_id: null });
    expect(Number(t.deuda_usd)).toBe(0);
    expect(Number(t.capital)).toBe(340000);
  });

  it("sin activarlos no se puede registrar nada en dólares", async () => {
    tarjeta = await crear(false);
    await expect(comprar(10, 4000, "2026-12-01")).rejects.toThrow(/Activa primero la deuda en dólares/);
    await expect(extracto(10, 5, 4000)).rejects.toThrow(/Activa primero/);
    await expect(pagar(10, 4000, "2026-12-01")).rejects.toThrow(/Activa primero/);
    // La compra en dólares que el banco cobra en pesos sigue como siempre.
    expect(await comprar(10, 4000, "2026-12-01", { libro: "COP" })).toMatchObject({ libro: "COP" });
  });

  it("pagar todo deja el gasto igual a los pesos que salieron, con la diferencia en cambio", async () => {
    const base = await gastos();
    expect(Number((await comprar(100, 4000, "2026-11-20")).monto)).toBe(400000);
    const x = await extracto(105, 30, 3900);
    expect(num(await uno("select otros_generados, otros_generados_cop from extractos_tc where id = $1", [x]))).toEqual({
      otros_generados: 5,
      otros_generados_cop: 19500,
    });
    let ob = await obligacion(x);
    expect(ob).toMatchObject({ nombre: `Pago Master ${n} (US$)`, mes: "2027-01-01", moneda_tc: "USD" });
    expect([ob.monto_esperado, ob.pago_total_tc, ob.pago_total_usd].map(Number)).toEqual([117000, 409500, 105]);

    // Mínimo con una TRM más baja que la del corte: US$ 5 de cargos y US$ 25 de capital.
    const p1 = await pagar(30, 3800, "2026-12-20");
    expect(p1.tipo_calculado).toBe("minimo");
    expect([p1.monto, p1.imputado_otros, p1.imputado_capital, p1.diferencia_cambio].map(Number)).toEqual([
      114000, 5, 25, -5500,
    ]);
    ob = await obligacion(x);
    expect(ob).toMatchObject({ pagada: true, estado_tc: "minimo_cubierto" });
    expect([ob.monto_esperado, ob.pagado, ob.pendiente].map(Number)).toEqual([114000, 114000, 0]);

    const p2 = await pagar(75, 4100, "2027-01-04");
    expect(p2.tipo_calculado).toBe("total");
    expect(Number(p2.diferencia_cambio)).toBe(7500);
    const t = await estado();
    expect([t.deuda_usd, t.deuda_total, t.costo_financiero_total].map(Number)).toEqual([0, 0, 21500]);
    expect((await gastos()) - base).toBe(114000 + 307500);
  });

  it("un pago parcial deja pendiente lo que falta con la TRM del extracto", async () => {
    await comprar(100, 4000, "2026-11-20");
    const x = await extracto(100, 30, 3900);
    await pagar(10, 4200, "2026-12-20");
    const ob = await obligacion(x);
    expect(ob.pagada).toBe(false);
    expect([ob.monto_esperado, ob.pagado, ob.pendiente].map(Number)).toEqual([42000 + 78000, 42000, 78000]);
  });

  it("un mismo corte tiene dos extractos y dos obligaciones que no se mezclan", async () => {
    await db.query(
      "insert into compras_tc (tarjeta_id, fecha, monto, categoria_id) values ($1, '2026-12-01', 200000, $2)",
      [tarjeta, mercado],
    );
    await comprar(50, 4000, "2026-12-01");
    const pesos = await extracto(200000, 20000, null);
    const dolares = await extracto(50, 10, 4000);
    await expect(extracto(50, 10, 4000)).rejects.toThrow(/duplicate key/);
    await pagar(50, 4000, "2026-12-20");
    expect((await obligacion(pesos)).pagada).toBe(false);
    expect((await obligacion(dolares)).pagada).toBe(true);
    const t = await estado();
    expect([t.capital, t.capital_usd, t.deuda_total].map(Number)).toEqual([200000, 0, 200000]);
    await expect(
      db.query("update extractos_tc set moneda = 'COP', trm = null where id = $1", [dolares]),
    ).rejects.toThrow(/no se cambia/);
  });

  it("el saldo a favor no genera diferencia hasta que se usa", async () => {
    await comprar(10, 4000, "2026-12-01");
    const p = await pagar(15, 4000, "2026-12-02");
    expect([p.saldo_a_favor, p.diferencia_cambio].map(Number)).toEqual([5, 0]);
    // La compra se cuenta a 4.200, pero US$ 5 ya estaban pagados a 4.000: el pago siguiente lo cuadra.
    await comprar(10, 4200, "2026-12-03");
    const p2 = await pagar(5, 4200, "2026-12-04");
    expect([p2.saldo_a_favor, p2.diferencia_cambio].map(Number)).toEqual([0, -1000]);
  });

  it("no se apagan con saldo en dólares; en cero, sí", async () => {
    await comprar(10, 4000, "2026-12-01");
    const apagar = () => db.query("update tarjetas_credito set maneja_usd = false where id = $1", [tarjeta]);
    await expect(apagar()).rejects.toThrow(/aún tiene saldo en dólares/);
    await pagar(10, 4000, "2026-12-02");
    await apagar();
    expect((await estado()).maneja_usd).toBe(false);
  });

  it("los totales usan la última TRM oficial; sin ella, la última registrada", async () => {
    await comprar(100, 4000, "2026-12-01");
    const patrimonio = async () =>
      Number((await uno<{ deuda_tarjetas: string }>("select deuda_tarjetas from v_patrimonio")).deuda_tarjetas);
    let t = await estado();
    expect(Number(t.deuda_total)).toBe(Number(t.trm) * 100);
    await db.exec("reset role");
    await db.query(
      "insert into trm (vigente_desde, vigente_hasta, valor) values (current_date - 3, current_date - 2, 3500.5)",
    );
    await comoUsuario(db, ANA);
    t = await estado();
    expect([t.trm, t.deuda_total].map(Number)).toEqual([3500.5, 350050]);
    // Todas las tarjetas con dólares se valoran con la misma TRM.
    const { total } = await uno<{ total: string }>(
      "select sum(capital + otros_pendientes + round(deuda_usd * 3500.5, 2)) as total from v_estado_tarjetas",
    );
    expect(await patrimonio()).toBe(Number(total));
    await expect(db.query("update trm set valor = 1")).rejects.toThrow(/permission denied/);
    await expect(
      db.query("insert into trm (vigente_desde, vigente_hasta, valor) values ('2020-01-01', '2020-01-01', 1)"),
    ).rejects.toThrow(/permission denied/);
    await comoUsuario(db, BETO);
    expect((await db.query("select * from trm")).rows).toHaveLength(1);
    expect((await db.query("select * from v_estado_tarjetas")).rows).toHaveLength(0);
    await comoUsuario(db, ANA);
  });

  it("cambiar un pago de moneda corrige el movimiento de caja", async () => {
    const p = await pagar(10, 4000, "2026-12-02");
    const mov = () =>
      uno<Record<string, unknown>>("select monto, descripcion from movimientos where id = $1", [p.movimiento_id]);
    expect(await mov()).toMatchObject({ descripcion: `Pago Master ${n} (US$)`, monto: "40000.00" });
    await db.query("update pagos_tc set moneda = 'COP', monto = 55000 where id = $1", [p.id]);
    expect(await mov()).toMatchObject({ descripcion: `Pago Master ${n}`, monto: "55000.00" });
    expect(await uno("select monto_origen, trm, diferencia_cambio from pagos_tc where id = $1", [p.id])).toEqual({
      monto_origen: null,
      trm: null,
      diferencia_cambio: "0.00",
    });
  });

  it("devoluciones y ajustes en dólares respetan el signo", async () => {
    await comprar(100, 4000, "2026-12-01");
    await comprar(20, 4100, "2026-12-02", { tipo: "devolucion" });
    await comprar(-5, 4000, "2026-12-03", { tipo: "ajuste" });
    expect(Number((await estado()).capital_usd)).toBe(75);
    await expect(comprar(-5, 4000, "2026-12-03")).rejects.toThrow(/debe ser positivo/);
  });

  it("el respaldo guarda y recupera los dólares", async () => {
    await comprar(100, 4000, "2026-12-01");
    await extracto(105, 30, 3900);
    await pagar(30, 3800, "2026-12-20");
    const foto = "select id, libro, monto, monto_origen, trm from compras_tc order by id";
    const [compras, t] = [(await db.query(foto)).rows, await estado()];
    const { r } = await uno<{ r: unknown }>("select exportar_respaldo() as r");
    await db.query("select restaurar_respaldo($1::jsonb)", [JSON.stringify(r)]);
    expect((await db.query(foto)).rows).toEqual(compras);
    expect(await estado()).toEqual(t);
  });
});
