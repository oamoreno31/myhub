/**
 * Ajustes de usuarios · Devtopia solo para el superadmin y recordatorios de lo que vence hoy.
 */
import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { aplicarDesde, comoServicio, comoUsuario, crearBaseDePruebas, crearUsuario } from "./pg-supabase";

const MIGRACION = "20261226000100_ajustes_usuarios.sql";
const DEVTOPIA = "Devtopia – otros gastos";
const ADMIN = "00000000-0000-4000-8000-000000000001";
const ANA = "00000000-0000-4000-8000-000000000002";
const LUIS = "00000000-0000-4000-8000-000000000003";
const EVA = "00000000-0000-4000-8000-000000000004";

let db: PGlite;

const categorias = async (user: string) => {
  await db.exec("reset role;");
  return (
    await db.query<{ activa: boolean }>("select activa from categorias where user_id = $1 and nombre = $2", [
      user,
      DEVTOPIA,
    ])
  ).rows;
};
const total = async (user: string) => {
  await db.exec("reset role;");
  return (await db.query<{ n: number }>("select count(*)::int as n from categorias where user_id = $1", [user])).rows[0]
    .n;
};

beforeAll(async () => {
  // Usuarios creados antes de la migración: los tres tienen la categoría; Luis ya la usó.
  db = await crearBaseDePruebas({ antesDe: MIGRACION });
  await crearUsuario(db, ADMIN, "admin@example.com");
  await crearUsuario(db, ANA, "ana@example.com");
  await crearUsuario(db, LUIS, "luis@example.com");
  await comoUsuario(db, LUIS);
  await db.query(
    `insert into movimientos (fecha, tipo, monto, cuenta_id, categoria_id, descripcion)
     select '2026-12-01', 'gasto', 1000.55, c.id, k.id, 'Uso previo'
     from cuentas c, categorias k where c.nombre = 'Efectivo' and k.nombre = $1`,
    [DEVTOPIA],
  );
  await aplicarDesde(db, MIGRACION);
  await crearUsuario(db, EVA, "eva@example.com");
}, 60_000);

describe("categoría de Devtopia", () => {
  it("la conserva el superadmin, se borra a quien no la usó y se desactiva a quien sí", async () => {
    expect(await categorias(ADMIN)).toEqual([{ activa: true }]);
    expect(await categorias(ANA)).toEqual([]);
    expect(await categorias(LUIS)).toEqual([{ activa: false }]);
  });

  it("un usuario nuevo recibe todas las demás categorías, sin Devtopia", async () => {
    expect(await categorias(EVA)).toEqual([]);
    expect(await total(EVA)).toBe((await total(ADMIN)) - 1);
  });

  it("volver a inicializar no se la devuelve a un usuario normal", async () => {
    await db.exec("reset role;");
    await db.query("select inicializar_usuario($1)", [ANA]);
    expect(await categorias(ANA)).toEqual([]);
  });

  it("los montos con centavos se guardan completos", async () => {
    await comoUsuario(db, LUIS);
    expect((await db.query("select monto::text from movimientos")).rows).toEqual([{ monto: "1000.55" }]);
  });
});

describe("recordatorios_hoy", () => {
  it("solo avisa de lo que vence ese día y sigue pendiente", async () => {
    await comoUsuario(db, ANA);
    await db.query(
      `insert into obligaciones (nombre, tipo, categoria_id, monto_estimado, dia_vencimiento, fecha_inicio)
       select v.nombre, 'otro', k.id, 50000.5, v.dia, '2027-01-01'
       from (values ('Luz', 4), ('Internet', 5), ('Agua', 5), ('Gas', 6)) as v(nombre, dia),
            (select id from categorias where nombre = 'Arriendo') k`,
    );
    await db.query("select generar_periodo('2027-01-01')");
    const avisos = async (dia: string) => {
      await comoServicio(db);
      return (
        await db.query<{ email: string; obligaciones: { nombre: string }[] }>("select * from recordatorios_hoy($1)", [
          dia,
        ])
      ).rows.map((r) => [r.email, r.obligaciones.map((o) => o.nombre)]);
    };
    expect(await avisos("2027-01-05")).toEqual([["ana@example.com", ["Agua", "Internet"]]]);
    expect(await avisos("2027-01-06")).toEqual([["ana@example.com", ["Gas"]]]);
    expect(await avisos("2027-01-03")).toEqual([]);
    expect(await avisos("2027-01-07")).toEqual([]);

    await comoUsuario(db, ANA);
    await db.query(
      `insert into movimientos (fecha, tipo, monto, cuenta_id, categoria_id, obligacion_periodo_id)
       select '2027-01-05', 'gasto', 50000.5, c.id, o.categoria_id, o.id
       from cuentas c, obligaciones_periodo o where c.nombre = 'Efectivo' and o.nombre = 'Agua'`,
    );
    expect(await avisos("2027-01-05")).toEqual([["ana@example.com", ["Internet"]]]);
  });
});
