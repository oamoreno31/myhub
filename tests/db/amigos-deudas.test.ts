/** Amigos y deudas compartidas (docs/09 §4): acuerdo de ambos, contabilidad de cada quien y privacidad. */
import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { comoAnonimo, comoServicio, comoUsuario, crearBaseDePruebas, crearUsuario } from "./pg-supabase";

const ADMIN = "00000000-0000-4000-8000-000000000001";
const ANA = "00000000-0000-4000-8000-000000000002";
const BETO = "00000000-0000-4000-8000-000000000003";
const EVA = "00000000-0000-4000-8000-000000000004";
let db: PGlite;
let hoy: string;
const cuentas: Record<string, string> = {};

const uno = async <T = Record<string, unknown>>(sql: string, p: unknown[] = []) => (await db.query<T>(sql, p)).rows[0];
const id = async (sql: string, p: unknown[] = []) => (await uno<{ id: string }>(sql, p)).id;
const como = (u: string) => comoUsuario(db, u);
const admin = () => db.exec("reset role;");

type Amistad = { id: string; estado: string; enviada: boolean; nombre: string; email: string; amigo_id: string | null };
type Pago = { id: string; monto: number; estado: string; registrado_por_mi: boolean };
type Deuda = {
  id: string;
  amigo: string;
  me_deben: boolean;
  estado: string;
  saldo: number;
  anulacion: string | null;
  registro_id: string | null;
  pagos: Pago[];
};
const amistades = async () => (await uno<{ r: Amistad[] }>("select mis_amistades() as r")).r;
const deudas = async () => (await uno<{ r: Deuda[] }>("select mis_deudas_compartidas() as r")).r;
const deuda = async (d: string) => (await deudas()).find((x) => x.id === d)!;

async function hacerAmigos(a: string, b: string, correoB: string) {
  await como(a);
  await db.query("select solicitar_amistad($1)", [correoB]);
  await como(b);
  const s = (await amistades()).find((x) => x.estado === "pendiente" && !x.enviada)!;
  await db.query("select responder_amistad($1, true)", [s.id]);
}
/** Ana presta a Beto (salvo que se diga otra cosa). Queda por aceptar. */
async function crear(p: {
  por?: string;
  amigo?: string;
  preste?: boolean;
  monto?: number;
  fecha?: string;
  cuenta?: string | null;
}) {
  const por = p.por ?? ANA;
  await como(por);
  return id("select crear_deuda_compartida($1, $2, $3, $4, null, 'Almuerzo', $5) as id", [
    p.amigo ?? BETO,
    p.preste ?? true,
    p.monto ?? 100000,
    p.fecha ?? hoy,
    p.cuenta === undefined ? cuentas[por] : p.cuenta,
  ]);
}
const aceptar = async (d: string, quien = BETO, cuenta: string | null = cuentas[quien]) => {
  await como(quien);
  await db.query("select responder_deuda_compartida($1, true, $2)", [d, cuenta]);
};
const pagar = async (d: string, monto: number, quien = BETO) => {
  await como(quien);
  return id("select registrar_pago_compartido($1, $2, $3, $4) as id", [d, monto, hoy, cuentas[quien]]);
};
const confirmar = async (p: string, quien = ANA) => {
  await como(quien);
  await db.query("select responder_pago_compartido($1, true, $2)", [p, cuentas[quien]]);
};
const vencer = async (tabla: string, i: string) => {
  await admin();
  await db.query(`update compartido.${tabla} set vence_en = now() - interval '1 minute' where id = $1`, [i]);
};
/** Lo que ve la contabilidad de cada quien. */
const finanzas = async (u: string) => {
  await como(u);
  const saldo = await uno<{ s: number }>("select saldo::float as s from v_saldos_cuentas where id = $1", [cuentas[u]]);
  const p = await uno<{ c: number; d: number; n: number }>(
    "select por_cobrar::float as c, prestamos::float as d, patrimonio::float as n from v_patrimonio",
  );
  const r = await uno<{ g: number; i: number }>(
    "select coalesce(sum(gastos), 0)::float as g, coalesce(sum(ingresos), 0)::float as i from v_resumen_periodo",
  );
  return { saldo: saldo.s, cobrar: p.c, debo: p.d, patrimonio: p.n, gastos: r.g, ingresos: r.i };
};
const avisos = async () => {
  await comoServicio(db);
  return (
    await db.query<{ user_id: string; tipo: string; email: string | null }>(
      "select * from tomar_avisos() order by tipo",
    )
  ).rows;
};

beforeAll(async () => {
  db = await crearBaseDePruebas();
  hoy = await uno<{ h: string }>("select (now() at time zone 'America/Bogota')::date::text as h").then((r) => r.h);
  await crearUsuario(db, ADMIN, "admin@example.com");
  await crearUsuario(db, ANA, "ana@example.com");
  await crearUsuario(db, BETO, "beto@example.com");
  await crearUsuario(db, EVA, "eva@example.com");
  await admin();
  await db.exec(
    `update perfiles set nombre = 'Ana' where user_id = '${ANA}'; update perfiles set nombre = 'Beto' where user_id = '${BETO}';`,
  );
  for (const u of [ANA, BETO, EVA]) {
    await como(u);
    cuentas[u] = await id(
      "insert into cuentas (nombre, tipo, saldo_inicial, fecha_saldo_inicial) values ('Ahorros', 'ahorros', 1000000, '2020-01-01') returning id",
    );
  }
  await hacerAmigos(ANA, BETO, "beto@example.com");
}, 60_000);

beforeEach(async () => {
  await admin();
  await db.exec(`
    truncate compartido.deudas, compartido.avisos cascade;
    delete from pagos_deuda; delete from movimientos where tipo = 'recuperacion_prestamo';
    delete from prestamos_otorgados; delete from deudas; delete from movimientos;
    update periodos set estado = 'abierto', cerrado_en = null;
  `);
});

describe("amigos", () => {
  it("quien pide no puede saber si el correo tiene cuenta", async () => {
    await como(EVA);
    await db.query("select solicitar_amistad('ANA@example.com ')");
    await db.query("select solicitar_amistad('nadie@example.com')");
    const lista = (await amistades()).sort((a, b) => a.email.localeCompare(b.email));
    const forma = lista.map(({ estado, enviada, nombre, email, amigo_id }) => ({
      estado,
      enviada,
      nombre,
      email,
      amigo_id,
    }));
    expect(forma).toEqual(
      ["ana@example.com", "nadie@example.com"].map((email) => ({
        estado: "pendiente",
        enviada: true,
        nombre: email,
        email,
        amigo_id: null,
      })),
    );
    const enviados = await avisos();
    expect(enviados.map((a) => [a.user_id, a.tipo])).toEqual([
      [ANA, "amistad_solicitud"],
      [ADMIN, "invitacion"],
    ]);
    for (const a of lista) {
      await como(EVA);
      await db.query("select quitar_amistad($1)", [a.id]);
    }
  });

  it("no se repite, no es con uno mismo y solo responde quien la recibe", async () => {
    await como(ANA);
    await expect(db.query("select solicitar_amistad('ana@example.com')")).rejects.toThrow(/propio correo/);
    await expect(db.query("select solicitar_amistad('beto@example.com')")).rejects.toThrow(/Ya son amigos/);
    await expect(db.query("select solicitar_amistad('no es correo')")).rejects.toThrow(/válido/);
    await db.query("select solicitar_amistad('eva@example.com')");
    await db.query("select solicitar_amistad('eva@example.com')");
    const s = (await amistades()).filter((x) => x.estado === "pendiente");
    expect(s).toHaveLength(1);
    await expect(db.query("select responder_amistad($1, true)", [s[0].id])).rejects.toThrow(/disponible/);
    await como(BETO);
    await expect(db.query("select responder_amistad($1, true)", [s[0].id])).rejects.toThrow(/disponible/);
    await como(EVA);
    await expect(db.query("select solicitar_amistad('ana@example.com')")).rejects.toThrow(/ya te envió/);
    await db.query("select responder_amistad($1, false)", [s[0].id]);
    expect(await amistades()).toEqual([]);
    await como(ANA);
    expect((await amistades()).find((x) => x.id === s[0].id)?.estado).toBe("rechazada");
  });

  it("la invitación le llega solo al superadmin y se vuelve solicitud al crear la cuenta", async () => {
    await como(ANA);
    await db.query("select solicitar_amistad('luis@example.com', 'Luis')");
    await expect(db.query("select * from admin_listar_invitaciones()")).rejects.toThrow(/autorizado/);
    await como(ADMIN);
    const inv = await uno("select email, nombre, invitado_por from admin_listar_invitaciones()");
    expect(inv).toEqual({ email: "luis@example.com", nombre: "Luis", invitado_por: "Ana" });
    const LUIS = "00000000-0000-4000-8000-000000000005";
    await crearUsuario(db, LUIS, "luis@example.com");
    await como(LUIS);
    expect(await amistades()).toMatchObject([{ estado: "pendiente", enviada: false, nombre: "Ana" }]);
    await como(ADMIN);
    expect((await db.query("select * from admin_listar_invitaciones()")).rows).toEqual([]);
  });
});

describe("deudas", () => {
  it("no cuenta hasta que la otra persona la acepta; luego cada quien ve su lado", async () => {
    const d = await crear({});
    const nada = { saldo: 1000000, cobrar: 0, debo: 0, patrimonio: 1000000, gastos: 0, ingresos: 0 };
    expect(await finanzas(ANA)).toEqual(nada);
    expect(await finanzas(BETO)).toEqual(nada);
    await expect(aceptar(d, ANA)).rejects.toThrow(/pendiente/);
    await aceptar(d);
    expect(await finanzas(ANA)).toEqual({ ...nada, saldo: 900000, cobrar: 100000 });
    expect(await finanzas(BETO)).toEqual({ ...nada, saldo: 1100000, debo: 100000 });
    await como(ANA);
    expect(await deuda(d)).toMatchObject({ amigo: "Beto", me_deben: true, estado: "aceptada", saldo: 100000 });
    await como(BETO);
    expect(await deuda(d)).toMatchObject({ amigo: "Ana", me_deben: false, saldo: 100000 });
  });

  it("también la puede registrar quien debe, y sin mover ninguna cuenta", async () => {
    const d = await crear({ por: BETO, amigo: ANA, preste: false, cuenta: null });
    await aceptar(d, ANA, null);
    expect(await finanzas(ANA)).toMatchObject({ saldo: 1000000, cobrar: 100000 });
    expect(await finanzas(BETO)).toMatchObject({ saldo: 1000000, debo: 100000 });
  });

  it("si nadie la acepta en 2 días queda cancelada", async () => {
    const d = await crear({});
    await admin();
    const h = await uno<{ h: number }>(
      "select extract(epoch from vence_en - created_at)::int / 3600 as h from compartido.deudas",
    );
    expect(h.h).toBe(48);
    await vencer("deudas", d);
    await expect(aceptar(d)).rejects.toThrow(/2 días/);
    await como(ANA);
    expect((await deuda(d)).estado).toBe("vencida");
  });

  it("rechazar o cancelar no deja rastro en las cuentas", async () => {
    const a = await crear({});
    await como(BETO);
    await expect(db.query("select cancelar_deuda_compartida($1)", [a])).rejects.toThrow();
    await db.query("select responder_deuda_compartida($1, false)", [a]);
    const b = await crear({});
    await db.query("select cancelar_deuda_compartida($1)", [b]);
    await expect(aceptar(b)).rejects.toThrow();
    expect(await finanzas(ANA)).toMatchObject({ saldo: 1000000, cobrar: 0 });
  });

  it("exige amistad, cuenta propia, monto positivo y fecha no futura", async () => {
    await expect(crear({ amigo: EVA })).rejects.toThrow(/amigos/);
    await expect(crear({ cuenta: cuentas[BETO] })).rejects.toThrow(/tus cuentas/);
    await expect(crear({ monto: 0 })).rejects.toThrow();
    await expect(crear({ fecha: "2999-01-01" })).rejects.toThrow(/futura/);
    const d = await crear({});
    await expect(aceptar(d, BETO, cuentas[ANA])).rejects.toThrow(/tus cuentas/);
  });

  it("con el mes cerrado se contabiliza hoy, sin tocar el mes cerrado", async () => {
    await como(ANA);
    const per = await id("select generar_periodo('2026-01-01') as id");
    await db.query("select cerrar_periodo($1)", [per]);
    const d = await crear({ fecha: "2026-01-15" });
    await aceptar(d);
    await como(ANA);
    expect(await uno("select fecha::text from movimientos")).toEqual({ fecha: hoy });
    await como(BETO);
    expect(await uno("select fecha::text from movimientos")).toEqual({ fecha: "2026-01-15" });
  });

  it("anular una deuda aceptada requiere a los dos", async () => {
    const d = await crear({});
    await aceptar(d);
    const anular = async (u: string, si = true) => {
      await como(u);
      return (await uno<{ r: boolean }>("select anular_deuda_compartida($1, $2) as r", [d, si])).r;
    };
    expect(await anular(ANA)).toBe(false);
    await expect(anular(ANA)).rejects.toThrow(/falta que la otra/);
    expect(await anular(BETO, false)).toBe(false);
    expect(await finanzas(ANA)).toMatchObject({ cobrar: 100000 });
    expect(await anular(BETO)).toBe(false);
    expect(await anular(ANA)).toBe(true);
    expect(await finanzas(ANA)).toMatchObject({ saldo: 1000000, cobrar: 0 });
    expect(await finanzas(BETO)).toMatchObject({ saldo: 1000000, debo: 0 });
  });
});

describe("pagos", () => {
  it("cuenta solo cuando quien recibe confirma; no es gasto ni ingreso", async () => {
    const d = await crear({});
    await aceptar(d);
    const p = await pagar(d, 40000);
    expect(await finanzas(ANA)).toMatchObject({ saldo: 900000, cobrar: 100000 });
    await expect(confirmar(p, BETO)).rejects.toThrow(/pendiente/);
    await confirmar(p);
    const comunes = { patrimonio: 1000000, gastos: 0, ingresos: 0 };
    expect(await finanzas(ANA)).toEqual({ ...comunes, saldo: 940000, cobrar: 60000, debo: 0 });
    expect(await finanzas(BETO)).toEqual({ ...comunes, saldo: 1060000, cobrar: 0, debo: 60000 });
    await expect(confirmar(p)).rejects.toThrow(/pendiente/);
  });

  it("quien prestó también puede registrarlo, y al completarse la deuda se archiva", async () => {
    const d = await crear({});
    await aceptar(d);
    await confirmar(await pagar(d, 100000, ANA), BETO);
    await como(BETO);
    expect((await deuda(d)).saldo).toBe(0);
    expect(await uno("select activa from deudas")).toEqual({ activa: false });
    expect(await finanzas(ANA)).toMatchObject({ saldo: 1000000, cobrar: 0 });
  });

  it("no se puede pagar de más, contando lo que espera confirmación", async () => {
    const d = await crear({});
    await aceptar(d);
    const p = await pagar(d, 70000);
    await expect(pagar(d, 40000)).rejects.toThrow(/supera/);
    await vencer("pagos", p);
    await expect(confirmar(p)).rejects.toThrow(/2 días/);
    await pagar(d, 100000);
  });

  it("con pagos confirmados ya no se anula", async () => {
    const d = await crear({});
    await aceptar(d);
    await confirmar(await pagar(d, 10000));
    await expect(db.query("select anular_deuda_compartida($1)", [d])).rejects.toThrow(/pagos confirmados/);
  });

  it("no se quita una amistad con deudas sin saldar", async () => {
    const d = await crear({});
    await aceptar(d);
    const a = (await amistades()).find((x) => x.estado === "aceptada")!;
    await expect(db.query("select quitar_amistad($1)", [a.id])).rejects.toThrow(/sin saldar/);
  });
});

describe("privacidad y protección", () => {
  it("nadie llega a las tablas compartidas; un tercero no ve ni toca la deuda", async () => {
    const d = await crear({});
    await aceptar(d);
    const p = await pagar(d, 10000);
    for (const rol of [() => como(EVA), () => como(ANA), () => comoAnonimo(db), () => comoServicio(db)]) {
      await rol();
      for (const t of ["amistades", "deudas", "pagos", "avisos"])
        await expect(db.query(`select * from compartido.${t}`)).rejects.toThrow(/permission denied/);
    }
    for (const u of [EVA, ADMIN]) {
      await como(u);
      expect(await deudas()).toEqual([]);
      for (const sql of [
        `select responder_pago_compartido('${p}', true, '${cuentas[EVA]}')`,
        `select registrar_pago_compartido('${d}', 1, '${hoy}', '${cuentas[EVA]}')`,
        `select anular_deuda_compartida('${d}')`,
        `select cancelar_pago_compartido('${p}')`,
        "select * from tomar_avisos()",
      ])
        await expect(db.query(sql), sql).rejects.toThrow();
    }
  });

  it("lo que recibe cada parte no trae cuentas ni registros del otro", async () => {
    const d = await crear({});
    await aceptar(d);
    await confirmar(await pagar(d, 10000));
    await admin();
    const f = await uno<{ prestamo_id: string; deuda_id: string }>(
      "select prestamo_id, deuda_id from compartido.deudas",
    );
    await como(ANA);
    let texto = JSON.stringify([await deudas(), await amistades()]);
    for (const secreto of [cuentas[BETO], f.deuda_id, "cuenta"]) expect(texto).not.toContain(secreto);
    expect(texto).toContain(f.prestamo_id);
    await como(BETO);
    texto = JSON.stringify([await deudas(), await amistades()]);
    for (const secreto of [cuentas[ANA], f.prestamo_id, "cuenta"]) expect(texto).not.toContain(secreto);
  });

  it("nadie cambia su lado sin acuerdo", async () => {
    const d = await crear({});
    await aceptar(d);
    await confirmar(await pagar(d, 10000));
    await como(ANA);
    const c = cuentas[ANA];
    for (const sql of [
      "update prestamos_otorgados set monto = 5",
      "delete from prestamos_otorgados",
      "delete from movimientos where tipo = 'recuperacion_prestamo'",
      "update movimientos set monto = 5 where tipo = 'recuperacion_prestamo'",
      `insert into movimientos (fecha, tipo, monto, cuenta_id, prestamo_otorgado_id)
       select '${hoy}', 'recuperacion_prestamo', 5, '${c}', id from prestamos_otorgados`,
    ])
      await expect(db.query(sql), sql).rejects.toThrow(/compartid[oa]/);
    await db.query("update prestamos_otorgados set castigado_en = $1, motivo_castigo = 'No responde'", [hoy]);
    await como(BETO);
    for (const sql of [
      "update deudas set monto_original = 5, saldo_inicial = 5",
      "delete from deudas",
      "delete from pagos_deuda",
      `insert into pagos_deuda (deuda_id, cuenta_origen_id, fecha, monto, a_capital)
       select id, '${cuentas[BETO]}', '${hoy}', 5, 5 from deudas`,
    ])
      await expect(db.query(sql), sql).rejects.toThrow(/compartid[oa]/);
  });

  it("los préstamos y deudas normales siguen funcionando igual", async () => {
    await como(ANA);
    const p = await id(
      "insert into prestamos_otorgados (deudor, monto, fecha, cuenta_origen_id) values ('Juan', 50000, $1, $2) returning id",
      [hoy, cuentas[ANA]],
    );
    await db.query(
      `insert into movimientos (fecha, tipo, monto, cuenta_id, prestamo_otorgado_id)
       values ($1, 'recuperacion_prestamo', 20000, $2, $3)`,
      [hoy, cuentas[ANA], p],
    );
    await db.query("update prestamos_otorgados set monto = 60000 where id = $1", [p]);
    expect(await finanzas(ANA)).toMatchObject({ saldo: 960000, cobrar: 40000 });
    await db.query("delete from movimientos where tipo = 'recuperacion_prestamo'");
    await db.query("delete from prestamos_otorgados where id = $1", [p]);
    expect(await finanzas(ANA)).toMatchObject({ saldo: 1000000, cobrar: 0 });
  });

  it("restaurar un respaldo conserva el vínculo, y uno anterior no rompe los pagos", async () => {
    await como(ANA);
    const vacio = (await uno<{ r: unknown }>("select exportar_respaldo() as r")).r;
    const d = await crear({});
    await aceptar(d);
    await como(ANA);
    const lleno = (await uno<{ r: unknown }>("select exportar_respaldo() as r")).r;
    await db.query("select restaurar_respaldo($1)", [JSON.stringify(lleno)]);
    await expect(db.query("delete from prestamos_otorgados")).rejects.toThrow(/compartid[oa]/);
    await confirmar(await pagar(d, 10000));
    expect(await finanzas(ANA)).toMatchObject({ saldo: 910000, cobrar: 90000 });
    await db.query("select restaurar_respaldo($1)", [JSON.stringify(vacio)]);
    await confirmar(await pagar(d, 10000));
    expect(await finanzas(ANA)).toMatchObject({ saldo: 1000000, cobrar: 0 });
    expect(await finanzas(BETO)).toMatchObject({ saldo: 1080000, debo: 80000 });
  });

  it("si la otra persona elimina su cuenta, mi registro queda como uno normal", async () => {
    const LEO = "00000000-0000-4000-8000-000000000009";
    await crearUsuario(db, LEO, "leo@example.com");
    await hacerAmigos(ANA, LEO, "leo@example.com");
    const d = await crear({ amigo: LEO });
    await aceptar(d, LEO, null);
    await admin();
    await db.query("delete from auth.users where id = $1", [LEO]);
    await como(ANA);
    expect(await deudas()).toEqual([]);
    expect((await amistades()).map((a) => a.nombre)).not.toContain("leo@example.com");
    await db.query("delete from prestamos_otorgados");
  });

  it("un usuario bloqueado no puede usar nada de esto", async () => {
    await admin();
    await db.exec(`update perfiles set estado = 'bloqueado', bloqueado_en = now() where user_id = '${EVA}';`);
    await como(EVA);
    for (const f of ["mis_amistades()", "mis_deudas_compartidas()", "solicitar_amistad('x@example.com')"])
      await expect(db.query(`select ${f}`), f).rejects.toThrow(/suspendida/);
    await admin();
    await db.exec(`update perfiles set estado = 'activo', bloqueado_en = null where user_id = '${EVA}';`);
  });
});

describe("avisos", () => {
  it("se toman una sola vez; por correo solo si no hay dispositivo, y se pueden apagar", async () => {
    const d = await crear({});
    expect(await avisos()).toMatchObject([{ user_id: BETO, tipo: "deuda_por_aceptar", email: "beto@example.com" }]);
    expect(await avisos()).toEqual([]);
    await como(BETO);
    await db.query("select registrar_dispositivo_push($1, $2, $3, 'iPhone')", [
      "https://web.push.apple.com/beto",
      "B".repeat(87),
      "a".repeat(22),
    ]);
    await aceptar(d);
    await pagar(d, 100, ANA);
    expect(await avisos()).toMatchObject([
      { user_id: ANA, tipo: "deuda_aceptada", email: "ana@example.com" },
      { user_id: BETO, tipo: "pago_por_confirmar", email: null },
    ]);
    await como(ANA);
    await db.query("update parametros set avisos_amigos = false");
    await pagar(d, 100, BETO);
    expect(await avisos()).toEqual([]);
  });
});
