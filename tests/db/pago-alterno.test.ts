/** Pago mínimo alterno: la obligación del mes queda cubierta sin tocar lo que ya existía. */
import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { aplicarDesde, comoUsuario, crearBaseDePruebas, crearUsuario } from "./pg-supabase";

const MIGRACION = "20261230000200_pago_minimo_alterno.sql";
const ANA = "00000000-0000-4000-8000-000000000001";
let db: PGlite;
let cuenta: string;
let tarjeta: string;
let extracto: string;
let n = 0;

const uno = async <T>(sql: string, p: unknown[] = []) => (await db.query<T>(sql, p)).rows[0];
const obligacion = () =>
  uno<{ monto: string; pagado: string; pagada: boolean; pendiente: string }>(
    "select monto_esperado as monto, pagado, pagada, pendiente from v_obligaciones_mes where extracto_id = $1",
    [extracto],
  );
const estado = async () =>
  (await uno<{ estado: string }>("select estado from extractos_tc where id = $1", [extracto])).estado;
const pagar = (monto: number) =>
  uno<{ id: string }>(
    "insert into pagos_tc (tarjeta_id, cuenta_origen_id, fecha, monto) values ($1, $2, '2026-12-20', $3) returning id",
    [tarjeta, cuenta, monto],
  );
const nuevaTarjeta = async () => {
  n++;
  tarjeta = (
    await uno<{ id: string }>("select crear_tarjeta($1, 'visa', null, 9000000, 15::smallint, 5::smallint) as id", [
      `Visa ${n}`,
    ])
  ).id;
};
const registrar = async (alterno: number | null) => {
  extracto = (
    await uno<{ id: string }>(
      `insert into extractos_tc (tarjeta_id, fecha_corte, fecha_limite_pago, pago_total_banco, pago_minimo_banco, pago_alterno_banco)
       values ($1, '2026-12-15', '2027-01-05', 1000000, 400000, $2) returning id`,
      [tarjeta, alterno],
    )
  ).id;
};

let previo: { extracto: string; antes: unknown };
const COLUMNAS = "pagado, estado, pago_minimo_banco, otros_generados, minimo_estimado";

beforeAll(async () => {
  db = await crearBaseDePruebas({ antesDe: MIGRACION });
  await crearUsuario(db, ANA, "ana@example.com");
  await comoUsuario(db, ANA);
  cuenta = (await uno<{ id: string }>("insert into cuentas (nombre, tipo) values ('Ahorros', 'ahorros') returning id"))
    .id;
  // Datos anteriores a la migración: pago por debajo del mínimo.
  await nuevaTarjeta();
  const id = (
    await uno<{ id: string }>(
      `insert into extractos_tc (tarjeta_id, fecha_corte, fecha_limite_pago, pago_total_banco, pago_minimo_banco)
       values ($1, '2026-11-15', '2026-12-05', 1000000, 400000) returning id`,
      [tarjeta],
    )
  ).id;
  await pagar(100000);
  previo = { extracto: id, antes: await uno(`select ${COLUMNAS} from extractos_tc where id = $1`, [id]) };
  await aplicarDesde(db, MIGRACION);
  await comoUsuario(db, ANA);
}, 60_000);

beforeEach(nuevaTarjeta);

describe("pago mínimo alterno", () => {
  it("lo registrado antes no cambia, ni siquiera al recalcular", async () => {
    await db.query("select recalcular_tarjeta(tarjeta_id) from extractos_tc where id = $1", [previo.extracto]);
    expect(await uno(`select ${COLUMNAS} from extractos_tc where id = $1`, [previo.extracto])).toEqual(previo.antes);
  });

  it("al pagar el alterno la obligación queda pagada; si se borra el pago, vuelve al mínimo", async () => {
    await registrar(150000);
    expect(await obligacion()).toMatchObject({ monto: "400000.00", pagada: false });
    const { id } = await pagar(150000);
    expect(await estado()).toBe("alterno_cubierto");
    expect(await obligacion()).toMatchObject({ monto: "150000.00", pagada: true, pendiente: "0.00" });
    await db.query("delete from pagos_tc where id = $1", [id]);
    expect(await estado()).toBe("pendiente");
    expect(await obligacion()).toMatchObject({ monto: "400000.00", pagada: false, pendiente: "400000.00" });
  });

  it("si después se completa el mínimo, pasa a mínimo cubierto", async () => {
    await registrar(150000);
    await pagar(150000);
    await pagar(250000);
    expect(await estado()).toBe("minimo_cubierto");
    expect(await obligacion()).toMatchObject({ monto: "400000.00", pagado: "400000.00", pagada: true });
  });

  it("sin alterno, el mismo pago sigue debiendo el resto del mínimo", async () => {
    await registrar(null);
    await pagar(150000);
    expect(await estado()).toBe("parcial");
    expect(await obligacion()).toMatchObject({ monto: "400000.00", pagada: false, pendiente: "250000.00" });
  });

  it("debe ser mayor que cero y menor que el mínimo", async () => {
    for (const v of [0, 400000, 500000]) await expect(registrar(v)).rejects.toThrow(/pago_alterno_menor/);
  });

  it("no se cambia con el mes cerrado", async () => {
    await registrar(150000);
    // La obligación de los datos previos vence en diciembre: se resuelve para poder cerrar.
    await db.query("update obligaciones_periodo set resolucion = 'omitida', motivo = 'Prueba' where extracto_id = $1", [
      previo.extracto,
    ]);
    await db.query("select cerrar_periodo(periodo_id) from extractos_tc where id = $1", [extracto]);
    await expect(
      db.query("update extractos_tc set pago_alterno_banco = 100000 where id = $1", [extracto]),
    ).rejects.toThrow(/cerrado/i);
  });
});
