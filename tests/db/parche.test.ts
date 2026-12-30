/** El parche (docs/09 §5): reparto exacto, contabilidad sin doble conteo, permisos y privacidad. */
import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { comoAnonimo, comoServicio, comoUsuario, crearBaseDePruebas, crearUsuario } from "./pg-supabase";

const ANA = "00000000-0000-4000-8000-000000000002";
const BETO = "00000000-0000-4000-8000-000000000003";
const EVA = "00000000-0000-4000-8000-000000000004";
let db: PGlite;
let hoy: string;
const cuenta: Record<string, string> = {};
const cat: Record<string, string> = {};

const uno = async <T = Record<string, unknown>>(sql: string, p: unknown[] = []) => (await db.query<T>(sql, p)).rows[0];
const id = async (sql: string, p: unknown[] = []) => (await uno<{ id: string }>(sql, p)).id;
const como = (u: string) => comoUsuario(db, u);
const admin = () => db.exec("reset role;");

type Detalle = {
  yo: string;
  cerrado: boolean;
  soy_creador: boolean;
  integrantes: { id: string; nombre: string; invitado: boolean; neto: number; neto_pendiente: number }[];
  gastos: { id: string; mi_conta: string | null; anulado: boolean }[];
  pagos: { id: string; estado: string; mi_conta: string | null; puedo_confirmar: boolean }[];
  eventos: { tipo: string; actor: string; motivo: string | null }[];
};
const detalle = async (p: string) => (await uno<{ r: Detalle }>("select detalle_parche($1) as r", [p])).r;
const netos = async (p: string) =>
  Object.fromEntries((await detalle(p)).integrantes.map((i) => [i.nombre, Number(i.neto)]));
const quien: Record<string, string> = {};

/** Ana crea con Beto y el invitado Leo. */
async function crear() {
  await como(ANA);
  const p = await id("select crear_parche('Cartagena', $1, null, array[$2]::uuid[], array['Leo']) as id", [hoy, BETO]);
  for (const i of (await detalle(p)).integrantes) quien[i.nombre] = i.id;
  return p;
}
const gasto = async (
  p: string,
  por: string,
  paga: string,
  partes: Record<string, number>,
  conta: "cuenta" | "sin_cuenta" | "pendiente" = "cuenta",
) => {
  await como(por);
  const monto = Math.round(Object.values(partes).reduce((a, b) => a + b * 100, 0)) / 100;
  return id("select registrar_gasto_parche($1, 'Cena', $2, $3, $4, $5, $6, $7, $8) as id", [
    p,
    monto,
    hoy,
    quien[paga],
    JSON.stringify(Object.entries(partes).map(([n, m]) => ({ integrante: quien[n], monto: m }))),
    conta,
    conta === "cuenta" ? cuenta[por] : null,
    conta === "cuenta" ? cat[por] : null,
  ]);
};
const pago = async (p: string, por: string, de: string, a: string, monto: number, conCuenta = true) => {
  await como(por);
  return id("select registrar_pago_parche($1, $2, $3, $4, $5, $6, $7) as id", [
    p,
    quien[de],
    quien[a],
    monto,
    hoy,
    conCuenta ? cuenta[por] : null,
    conCuenta ? cat[por] : null,
  ]);
};
const confirmar = async (x: string, por = ANA) => {
  await como(por);
  await db.query("select responder_pago_parche($1, true, $2)", [x, cuenta[por]]);
};
const cerrar = async (p: string, forzar = false) => {
  await como(ANA);
  await db.query("select cerrar_parche($1, $2)", [p, forzar]);
};
const libros = async (u: string) => {
  await como(u);
  const s = await uno<{ s: number }>("select saldo::float s from v_saldos_cuentas where id = $1", [cuenta[u]]);
  const p = await uno<{ c: number; n: number }>(
    "select por_cobrar::float as c, patrimonio::float as n from v_patrimonio",
  );
  const r = await uno<{ g: number; i: number }>(
    "select coalesce(sum(gastos), 0)::float as g, coalesce(sum(ingresos), 0)::float as i from v_resumen_periodo",
  );
  return { saldo: s.s, cobrar: p.c, patrimonio: p.n, gastos: r.g, ingresos: r.i };
};

beforeAll(async () => {
  db = await crearBaseDePruebas();
  hoy = (await uno<{ h: string }>("select (now() at time zone 'America/Bogota')::date::text as h")).h;
  for (const [u, n] of [
    [ANA, "Ana"],
    [BETO, "Beto"],
    [EVA, "Eva"],
  ]) {
    await crearUsuario(db, u, `${n.toLowerCase()}@example.com`);
    await db.query("update perfiles set nombre = $2 where user_id = $1", [u, n]);
    await como(u);
    cuenta[u] = await id(
      "insert into cuentas (nombre, tipo, saldo_inicial, fecha_saldo_inicial) values ('Ahorros', 'ahorros', 1000000, '2020-01-01') returning id",
    );
    cat[u] = await id("select id from categorias where nombre = 'Otros gastos' and padre_id is null");
  }
  await como(ANA);
  await db.query("select solicitar_amistad('beto@example.com')");
  await admin();
  await db.exec("update compartido.amistades set estado = 'aceptada'");
}, 60_000);

beforeEach(async () => {
  await admin();
  await db.exec(`
    update periodos set estado = 'abierto', cerrado_en = null;
    truncate compartido.parches, compartido.avisos, compartido.deudas cascade;
    delete from pagos_deuda; delete from deudas;
    delete from movimientos where tipo = 'recuperacion_prestamo'; delete from prestamos_otorgados; delete from movimientos;
  `);
});

describe("contabilidad", () => {
  it("de lo que pago, solo mi parte es gasto; lo que me devuelven no es ingreso", async () => {
    const p = await crear();
    await gasto(p, ANA, "Ana", { Ana: 100000, Beto: 100000, Leo: 100000 });
    expect(await libros(ANA)).toEqual({
      saldo: 700000,
      cobrar: 200000,
      patrimonio: 900000,
      gastos: 100000,
      ingresos: 0,
    });
    expect(await libros(BETO)).toMatchObject({ saldo: 1000000, gastos: 0 });
    expect(await netos(p)).toEqual({ Ana: 200000, Beto: -100000, Leo: -100000 });

    const x = await pago(p, BETO, "Beto", "Ana", 100000);
    expect(await libros(BETO)).toMatchObject({ saldo: 1000000, gastos: 0 });
    await confirmar(x);
    expect(await libros(BETO)).toMatchObject({ saldo: 900000, gastos: 100000 });
    expect(await libros(ANA)).toMatchObject({ saldo: 800000, cobrar: 100000, gastos: 100000, ingresos: 0 });
    // Leo no usa la app: quien recibe lo registra y queda confirmado.
    await como(ANA);
    await db.query("select registrar_pago_parche($1, $2, $3, 100000, $4, $5)", [
      p,
      quien.Leo,
      quien.Ana,
      hoy,
      cuenta[ANA],
    ]);
    await cerrar(p);
    expect(await libros(ANA)).toEqual({ saldo: 900000, cobrar: 0, patrimonio: 900000, gastos: 100000, ingresos: 0 });
  });

  it("cuando ambos pagaron cosas, al cerrar el gasto de cada quien es exactamente lo que consumió", async () => {
    const p = await crear();
    await gasto(p, ANA, "Ana", { Ana: 100000, Beto: 100000 });
    await gasto(p, BETO, "Beto", { Ana: 30000.01, Beto: 30000 });
    await confirmar(await pago(p, BETO, "Beto", "Ana", 69999.99));
    await cerrar(p);
    for (const u of [ANA, BETO]) {
      const consumo = u === ANA ? 130000.01 : 130000;
      expect(await libros(u)).toEqual({
        saldo: 1000000 - consumo,
        cobrar: 0,
        patrimonio: 1000000 - consumo,
        gastos: consumo,
        ingresos: 0,
      });
    }
  });

  it("cerrar con cuentas sin saldar pide confirmarlo y deja como préstamo solo lo que falta", async () => {
    const p = await crear();
    await gasto(p, ANA, "Ana", { Ana: 100000, Beto: 100000 });
    await gasto(p, BETO, "Beto", { Ana: 30000, Beto: 30000 });
    await expect(cerrar(p)).rejects.toThrow(/sin saldar/);
    await cerrar(p, true);
    expect(await libros(ANA)).toMatchObject({ saldo: 800000, cobrar: 70000, gastos: 130000 });
    expect((await detalle(p)).eventos[0].tipo).toBe("cerrado_con_saldos");
    await expect(gasto(p, ANA, "Ana", { Ana: 1 })).rejects.toThrow(/cerrado/);
    // Cerrado, el préstamo que quedó es de Ana y lo maneja como cualquiera.
    await como(ANA);
    await db.query(
      `insert into movimientos (fecha, tipo, monto, cuenta_id, prestamo_otorgado_id)
       select $1, 'recuperacion_prestamo', 70000, $2, id from prestamos_otorgados`,
      [hoy, cuenta[ANA]],
    );
    expect(await libros(ANA)).toMatchObject({ cobrar: 0 });
  });

  it("si otro registra que pagué, mis cuentas esperan a que yo diga de cuál salió", async () => {
    const p = await crear();
    const g = await gasto(p, ANA, "Beto", { Ana: 50000, Beto: 50000 }, "pendiente");
    expect(await libros(BETO)).toMatchObject({ saldo: 1000000, cobrar: 0 });
    const x = await pago(p, ANA, "Ana", "Beto", 50000);
    await expect(confirmar(x, BETO)).rejects.toThrow(/Primero indica/);
    await como(ANA);
    expect((await detalle(p)).gastos[0].mi_conta).toBeNull();
    await expect(
      db.query("select contabilizar_gasto_parche($1, $2, $3)", [g, cuenta[ANA], cat[ANA]]),
    ).rejects.toThrow();
    await como(BETO);
    expect((await detalle(p)).gastos[0].mi_conta).toBe("pendiente");
    await db.query("select contabilizar_gasto_parche($1, $2, $3)", [g, cuenta[BETO], cat[BETO]]);
    await expect(db.query("select contabilizar_gasto_parche($1)", [g])).rejects.toThrow(/no espera/);
    await confirmar(x, BETO);
    expect(await libros(BETO)).toMatchObject({ saldo: 950000, cobrar: 0, gastos: 50000 });
    expect(await libros(ANA)).toMatchObject({ saldo: 950000, gastos: 50000 });
  });

  it("si ya lo había registrado aparte, solo queda lo que me deben", async () => {
    const p = await crear();
    await gasto(p, ANA, "Ana", { Ana: 60000, Beto: 40000 }, "sin_cuenta");
    expect(await libros(ANA)).toMatchObject({ saldo: 1000000, cobrar: 40000, gastos: 0 });
  });

  it("indicar la cuenta después de cerrado llega al mismo resultado", async () => {
    const p = await crear();
    const g = await gasto(p, ANA, "Beto", { Ana: 50000, Beto: 50000 }, "pendiente");
    await gasto(p, ANA, "Ana", { Ana: 50000, Beto: 50000 });
    await cerrar(p);
    expect(await libros(ANA)).toMatchObject({ saldo: 900000, cobrar: 0, gastos: 100000 });
    await como(BETO);
    await db.query("select contabilizar_gasto_parche($1, $2, $3)", [g, cuenta[BETO], cat[BETO]]);
    expect(await libros(BETO)).toMatchObject({ saldo: 900000, cobrar: 0, gastos: 100000 });
  });

  it("anular deshace las cuentas de todos y deja el motivo en la auditoría", async () => {
    const p = await crear();
    const g = await gasto(p, ANA, "Ana", { Ana: 100000, Beto: 100000 });
    const x = await pago(p, BETO, "Beto", "Ana", 100000);
    await confirmar(x);
    await expect(db.query("select anular_gasto_parche($1, 'Repetido')", [g])).rejects.toThrow(/anula primero/);
    await expect(db.query("select anular_pago_parche($1, ' ')", [x])).rejects.toThrow(/motivo/);
    await db.query("select anular_pago_parche($1, 'No llegó')", [x]);
    await db.query("select anular_gasto_parche($1, 'Repetido')", [g]);
    expect((await detalle(p)).eventos.slice(0, 2).map((e) => [e.tipo, e.actor, e.motivo])).toEqual([
      ["gasto_anulado", "Ana", "Repetido"],
      ["pago_anulado", "Ana", "No llegó"],
    ]);
    for (const u of [ANA, BETO])
      expect(await libros(u)).toEqual({ saldo: 1000000, cobrar: 0, patrimonio: 1000000, gastos: 0, ingresos: 0 });
    await como(ANA);
    expect(await netos(p)).toEqual({ Ana: 0, Beto: 0, Leo: 0 });
  });

  it("devolver algo que se pagó de más entra como recuperación, no como ingreso", async () => {
    const p = await crear();
    const g = await gasto(p, ANA, "Leo", { Beto: 40000 }, "pendiente");
    await como(BETO);
    const x = await id("select registrar_pago_parche($1, $2, $3, 40000, $4, $5, $6) as id", [
      p,
      quien.Beto,
      quien.Leo,
      hoy,
      cuenta[BETO],
      cat[BETO],
    ]);
    // Leo es invitado: confirma quien creó el parche, sin tocar sus propias cuentas.
    await como(ANA);
    await db.query("select responder_pago_parche($1, true)", [x]);
    expect(await libros(ANA)).toMatchObject({ saldo: 1000000 });
    await como(ANA);
    await db.query("select anular_gasto_parche($1, 'Error')", [g]);
    await como(BETO);
    await db.query("select registrar_pago_parche($1, $2, $3, 40000, $4, $5)", [
      p,
      quien.Leo,
      quien.Beto,
      hoy,
      cuenta[BETO],
    ]);
    expect(await libros(BETO)).toMatchObject({ saldo: 1000000, ingresos: 0 });
  });

  it("un mes cerrado de alguien impide anular lo que quedó en él", async () => {
    const p = await crear();
    const g = await gasto(p, ANA, "Ana", { Ana: 100, Beto: 100 });
    await admin();
    await db.query("update periodos set estado = 'cerrado', cerrado_en = now() where user_id = $1", [ANA]);
    await como(ANA);
    await expect(db.query("select anular_gasto_parche($1, 'x')", [g])).rejects.toThrow(/mes cerrado/);
  });
});

describe("reglas", () => {
  it("las partes deben sumar el total y ser de integrantes", async () => {
    const p = await crear();
    const registrar = (partes: unknown) =>
      db.query("select registrar_gasto_parche($1, 'Taxi', 100, $2, $3, $4)", [
        p,
        hoy,
        quien.Leo,
        JSON.stringify(partes),
      ]);
    await expect(registrar([{ integrante: quien.Ana, monto: 99.99 }])).rejects.toThrow(/no suman/);
    await expect(registrar([{ integrante: ANA, monto: 100 }])).rejects.toThrow(/entre quiénes/);
    await expect(
      registrar([
        { integrante: quien.Ana, monto: 150 },
        { integrante: quien.Beto, monto: -50 },
      ]),
    ).rejects.toThrow();
  });

  it("nadie paga más de lo que debe, contando lo que espera confirmación", async () => {
    const p = await crear();
    await gasto(p, ANA, "Ana", { Ana: 100, Beto: 100 });
    await pago(p, BETO, "Beto", "Ana", 60);
    await expect(pago(p, BETO, "Beto", "Ana", 41)).rejects.toThrow(/supera/);
    await expect(pago(p, ANA, "Ana", "Beto", 1)).rejects.toThrow(/supera/);
    await expect(pago(p, BETO, "Leo", "Ana", 1)).rejects.toThrow(/quien paga o quien recibe/);
  });

  it("solo quien creó el parche anula, agrega personas y cierra", async () => {
    const p = await crear();
    const g = await gasto(p, BETO, "Beto", { Ana: 100, Beto: 100 });
    const x = await pago(p, ANA, "Ana", "Beto", 50);
    await como(BETO);
    for (const sql of [
      `select anular_gasto_parche('${g}', 'x')`,
      `select anular_pago_parche('${x}', 'x')`,
      `select cerrar_parche('${p}', true)`,
      `select agregar_integrante('${p}', null, 'Otro')`,
      `select quitar_integrante('${quien.Leo}')`,
    ])
      await expect(db.query(sql), sql).rejects.toThrow(/Solo quien creó/);
    await como(ANA);
    await expect(db.query("select quitar_integrante($1)", [quien.Beto])).rejects.toThrow(/ya aparece/);
    await expect(db.query("select quitar_integrante($1)", [quien.Ana])).rejects.toThrow(/no puede salirse/);
    await expect(db.query("select agregar_integrante($1, $2)", [p, EVA])).rejects.toThrow(/amigos/);
    await expect(db.query("select agregar_integrante($1, null, 'leo')", [p])).rejects.toThrow(/ya está/);
    await db.query("select quitar_integrante($1)", [quien.Leo]);
  });

  it("los registros propios de un parche abierto no se cambian por fuera", async () => {
    const p = await crear();
    await gasto(p, ANA, "Ana", { Ana: 100, Beto: 100 });
    await como(ANA);
    for (const sql of [
      "delete from prestamos_otorgados",
      "delete from movimientos where tipo = 'prestamo_otorgado'",
      "delete from movimientos where tipo = 'gasto'",
      "update movimientos set monto = 5 where tipo = 'gasto'",
    ])
      await expect(db.query(sql), sql).rejects.toThrow(/El parche/);
    await db.query("update movimientos set descripcion = 'Cena rica' where tipo = 'gasto'");
  });

  it("borrar el movimiento que originó una deuda entre amigos tampoco se permite (hueco de F9.3)", async () => {
    await como(ANA);
    const d = await id("select crear_deuda_compartida($1, true, 1000, $2, null, null, $3) as id", [
      BETO,
      hoy,
      cuenta[ANA],
    ]);
    await como(BETO);
    await db.query("select responder_deuda_compartida($1, true, $2)", [d, cuenta[BETO]]);
    const x = await id("select registrar_pago_compartido($1, 100, $2, $3) as id", [d, hoy, cuenta[BETO]]);
    await como(ANA);
    await db.query("select responder_pago_compartido($1, true, $2)", [x, cuenta[ANA]]);
    await expect(db.query("delete from movimientos where tipo = 'prestamo_otorgado'")).rejects.toThrow(/Amigos/);
    await como(BETO);
    await expect(db.query("delete from movimientos where tipo = 'pago_deuda'")).rejects.toThrow(/Amigos/);
    await expect(db.query("delete from movimientos where tipo = 'desembolso_deuda'")).rejects.toThrow(/Amigos/);
  });
});

describe("privacidad", () => {
  it("quien no es integrante no ve ni toca nada, y nadie llega a las tablas", async () => {
    const p = await crear();
    const g = await gasto(p, ANA, "Beto", { Ana: 100, Beto: 100 }, "pendiente");
    const x = await pago(p, ANA, "Ana", "Beto", 50);
    await como(EVA);
    expect(await detalle(p)).toBeNull();
    expect(await uno("select mis_parches() as r")).toEqual({ r: [] });
    for (const sql of [
      `select registrar_gasto_parche('${p}', 'x', 1, '${hoy}', '${quien.Leo}', '[{"integrante":"${quien.Leo}","monto":1}]')`,
      `select contabilizar_gasto_parche('${g}')`,
      `select responder_pago_parche('${x}', true, '${cuenta[EVA]}')`,
      `select cancelar_pago_parche('${x}')`,
      `select contabilizar_pago_parche('${x}')`,
      `select anular_gasto_parche('${g}', 'x')`,
      `select cerrar_parche('${p}', true)`,
      `select quitar_integrante('${quien.Leo}')`,
    ])
      await expect(db.query(sql), sql).rejects.toThrow(/No se encontró/);
    for (const rol of [() => como(ANA), () => comoAnonimo(db), () => comoServicio(db)]) {
      await rol();
      for (const t of [
        "parches",
        "integrantes",
        "parche_gastos",
        "gasto_partes",
        "parche_pagos",
        "asientos",
        "parche_eventos",
      ])
        await expect(db.query(`select * from compartido.${t}`)).rejects.toThrow(/permission denied/);
    }
  });

  it("el detalle no trae correos, cuentas, usuarios ni cómo contabilizó el otro", async () => {
    const p = await crear();
    await gasto(p, ANA, "Ana", { Ana: 100, Beto: 100 });
    await confirmar(await pago(p, BETO, "Beto", "Ana", 100));
    await como(BETO);
    const texto = JSON.stringify([await detalle(p), await uno("select mis_parches() as r")]);
    for (const secreto of [ANA, cuenta[ANA], cat[ANA], "@", "cuenta_de", "conta_de"])
      expect(texto).not.toContain(secreto);
    expect((await detalle(p)).gastos[0].mi_conta).toBeNull();
  });

  it("si quien lo creó queda bloqueado, el integrante activo más antiguo puede cerrarlo", async () => {
    await como(BETO);
    const p = await id("select crear_parche('Paseo', $1, null, array[$2]::uuid[], '{}') as id", [hoy, ANA]);
    for (const i of (await detalle(p)).integrantes) quien[i.nombre] = i.id;
    await gasto(p, ANA, "Ana", { Ana: 100, Beto: 100 });
    await expect(cerrar(p, true)).rejects.toThrow(/Solo quien creó/);
    await admin();
    await db.query("update perfiles set estado = 'bloqueado', bloqueado_en = now() where user_id = $1", [BETO]);
    await como(ANA);
    expect((await detalle(p)).soy_creador).toBe(true);
    await db.query("select registrar_pago_parche($1, $2, $3, 100, $4, $5)", [
      p,
      quien.Beto,
      quien.Ana,
      hoy,
      cuenta[ANA],
    ]);
    await cerrar(p);
    await admin();
    await db.query("update perfiles set estado = 'activo', bloqueado_en = null where user_id = $1", [BETO]);
  });

  it("si alguien elimina su cuenta, queda como invitado y el parche sigue", async () => {
    const LIA = "00000000-0000-4000-8000-000000000009";
    await crearUsuario(db, LIA, "lia@example.com");
    await como(ANA);
    await db.query("select solicitar_amistad('lia@example.com')");
    await admin();
    await db.exec("update compartido.amistades set estado = 'aceptada'");
    const p = await crear();
    await db.query("select agregar_integrante($1, $2)", [p, LIA]);
    await admin();
    await db.query("delete from auth.users where id = $1", [LIA]);
    await como(ANA);
    expect((await detalle(p)).integrantes.at(-1)).toMatchObject({ nombre: "lia@example.com", invitado: true });
  });
});

it("avisa solo a quien le toca", async () => {
  const p = await crear();
  await admin();
  await db.exec("truncate compartido.avisos");
  await gasto(p, ANA, "Beto", { Ana: 100, Beto: 100 }, "pendiente");
  await pago(p, ANA, "Ana", "Beto", 50);
  await comoServicio(db);
  const r = (
    await db.query<{ user_id: string; tipo: string }>("select user_id, tipo from tomar_avisos() order by tipo")
  ).rows;
  expect(r).toEqual([
    { user_id: BETO, tipo: "parche_gasto_tuyo" },
    { user_id: BETO, tipo: "parche_pago_por_confirmar" },
  ]);
});
