/** Alertas ocultas de Inicio: propias, con forma válida e incluidas en el respaldo. */
import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { comoUsuario, crearBaseDePruebas, crearUsuario } from "./pg-supabase";

const ANA = "00000000-0000-4000-8000-000000000001";
const BETO = "00000000-0000-4000-8000-000000000002";
let db: PGlite;

const ocultas = async (user: string) => {
  await db.exec("reset role;");
  const r = await db.query<{ a: string[] }>("select alertas_ocultas as a from parametros where user_id = $1", [user]);
  return r.rows[0].a;
};

beforeAll(async () => {
  db = await crearBaseDePruebas();
  await crearUsuario(db, ANA, "ana@example.com");
  await crearUsuario(db, BETO, "beto@example.com");
}, 60_000);

describe("parametros.alertas_ocultas", () => {
  it("empieza vacía y cada quien cambia solo la suya", async () => {
    expect(await ocultas(ANA)).toEqual([]);
    await comoUsuario(db, ANA);
    await db.query(`update parametros set alertas_ocultas = '["cierre:2026-11"]'`);
    expect(await ocultas(ANA)).toEqual(["cierre:2026-11"]);
    expect(await ocultas(BETO)).toEqual([]);
  });

  it("rechaza lo que no es una lista o es demasiado larga", async () => {
    await comoUsuario(db, ANA);
    await expect(db.query(`update parametros set alertas_ocultas = '{"a":1}'`)).rejects.toThrow();
    await expect(
      db.query("update parametros set alertas_ocultas = (select jsonb_agg(n) from generate_series(1, 201) n)"),
    ).rejects.toThrow();
  });

  it("se conserva al restaurar, y un respaldo anterior a esta columna se restaura con la lista vacía", async () => {
    await comoUsuario(db, ANA);
    const { r } = (
      await db.query<{ r: { tablas: { parametros: Record<string, unknown>[] } } }>("select exportar_respaldo() as r")
    ).rows[0];
    await db.query("select restaurar_respaldo($1)", [JSON.stringify(r)]);
    expect(await ocultas(ANA)).toEqual(["cierre:2026-11"]);
    delete r.tablas.parametros[0].alertas_ocultas;
    await comoUsuario(db, ANA);
    await db.query("select restaurar_respaldo($1)", [JSON.stringify(r)]);
    expect(await ocultas(ANA)).toEqual([]);
  });
});
