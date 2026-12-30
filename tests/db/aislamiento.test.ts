/**
 * Aislamiento entre usuarios (docs/07 §8). Recorre TODO el esquema public, sin listas de tablas:
 * una tabla, vista o función nueva que olvide su protección hace fallar esta prueba.
 */
import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { comoServicio, comoUsuario, crearBaseDePruebas, crearUsuario } from "./pg-supabase";

const ANA = "00000000-0000-4000-8000-00000000000a";
const BETO = "00000000-0000-4000-8000-00000000000b";

/** Tablas de administración: sin datos financieros, con reglas propias (multiusuario.test.ts). */
const ADMINISTRACION = ["admin_bitacora", "parametros_sistema", "perfiles", "solicitudes_registro"];

/** Funciones que saltan RLS y puede llamar una sesión. Agregar aquí solo tras revisar que validan al usuario. */
const DEFINER_PERMITIDAS: Record<"anon" | "authenticated", string[]> = {
  anon: ["atajo_contexto", "atajo_registrar"],
  authenticated: [
    "actualizar_mi_perfil",
    "admin_cambiar_estado",
    "admin_descartar_invitacion",
    "admin_listar_bitacora",
    "admin_listar_invitaciones",
    "admin_listar_solicitudes",
    "admin_listar_usuarios",
    "admin_resumen",
    "agregar_integrante",
    "anular_deuda_compartida",
    "anular_gasto_parche",
    "anular_pago_parche",
    "atajo_contexto",
    "atajo_registrar",
    "cancelar_deuda_compartida",
    "cancelar_pago_compartido",
    "cancelar_pago_parche",
    "cerrar_parche",
    "contabilizar_gasto_parche",
    "contabilizar_pago_parche",
    "crear_deuda_compartida",
    "crear_parche",
    "crear_token_api",
    "cuenta_activa",
    "detalle_parche",
    "es_superadmin",
    "exportar_respaldo",
    "generar_periodo",
    "mis_amistades",
    "mis_deudas_compartidas",
    "mis_parches",
    "quitar_amistad",
    "quitar_integrante",
    "registrar_dispositivo_push",
    "registrar_gasto_parche",
    "registrar_pago_compartido",
    "registrar_pago_parche",
    "responder_amistad",
    "responder_deuda_compartida",
    "responder_pago_compartido",
    "responder_pago_parche",
    "restaurar_respaldo",
    "revocar_token_api",
    "solicitar_amistad",
  ],
};

let db: PGlite;
let tablas: string[] = [];
let vistas: string[] = [];

async function uno<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T> {
  return (await db.query<T>(sql, params)).rows[0];
}
const id = async (sql: string, params: unknown[] = []) => (await uno<{ id: string }>(sql, params)).id;
const cat = (nombre: string) => id("select id from categorias where nombre = $1 and tipo = 'gasto'", [nombre]);

/** Al menos una fila en cada tabla del usuario (lo comprueba la primera prueba). */
async function sembrar(user: string) {
  await comoUsuario(db, user);
  const cuenta = await id(
    "insert into cuentas (nombre, tipo, saldo_inicial, fecha_saldo_inicial) values ('Ahorros', 'ahorros', 9000000, '2026-07-01') returning id",
  );
  await db.query(
    `insert into obligaciones (nombre, tipo, categoria_id, monto_estimado, dia_vencimiento, fecha_inicio)
     values ('Arriendo', 'arriendo', $1, 1500000, 5, '2026-07-01')`,
    [await cat("Arriendo")],
  );
  const julio = await id("select generar_periodo('2026-07-01') as id");
  await db.query(
    `insert into movimientos (fecha, tipo, monto, cuenta_id, categoria_id, reembolsable, por_revisar, comercio, descripcion)
     values ('2026-07-10', 'gasto', 100000, $1, $2, true, true, 'Hosting SA', 'Hosting')`,
    [cuenta, await cat("Otros gastos")],
  );
  const reembolsado = await id(
    `insert into movimientos (fecha, tipo, monto, cuenta_id, categoria_id, reembolsable, descripcion)
     values ('2026-07-11', 'gasto', 50000, $1, $2, true, 'Dominio') returning id`,
    [cuenta, await cat("Otros gastos")],
  );
  await db.query("select registrar_reembolso($1, '2026-07-20', 50000, array[$2]::uuid[])", [cuenta, reembolsado]);
  const tarjeta = await id("select crear_tarjeta('Visa', 'visa', '1234', 4000000, 15::smallint, 30::smallint) as id");
  await db.query(
    `insert into compras_tc (tarjeta_id, fecha, tipo, monto, num_cuotas, categoria_id, comercio)
     values ($1, '2026-07-05', 'compra', 600000, 3, $2, 'Éxito')`,
    [tarjeta, await cat("Mercado")],
  );
  await db.query(
    `insert into extractos_tc (tarjeta_id, fecha_corte, fecha_limite_pago, pago_total_banco, pago_minimo_banco)
     values ($1, '2026-07-15', '2026-07-30', 640000, 240000)`,
    [tarjeta],
  );
  await db.query(
    "insert into pagos_tc (tarjeta_id, cuenta_origen_id, fecha, monto) values ($1, $2, '2026-07-28', 240000)",
    [tarjeta, cuenta],
  );
  const deuda = await id(
    `insert into deudas (nombre, tipo, monto_original, fecha_desembolso, tasa_ea, plazo_meses, cuota, dia_pago,
        saldo_inicial, fecha_saldo_inicial, cuenta_desembolso_id)
     values ('Libre', 'banco', 2000000, '2026-07-02', 0.24, 12, 187000, 2, 2000000, '2026-07-02', $1) returning id`,
    [cuenta],
  );
  await db.query(
    `insert into pagos_deuda (deuda_id, cuenta_origen_id, fecha, monto, a_capital, a_intereses)
     values ($1, $2, '2026-07-25', 187000, 150000, 37000)`,
    [deuda, cuenta],
  );
  await db.query(
    "insert into prestamos_otorgados (deudor, monto, fecha, cuenta_origen_id) values ('Juan', 300000, '2026-07-12', $1)",
    [cuenta],
  );
  await db.query(
    "insert into metas (nombre, tipo, monto_objetivo, cuenta_id) values ('Fondo', 'fondo_emergencia', 9000000, $1)",
    [cuenta],
  );
  await db.query("select guardar_presupuesto($1, $2)", [
    julio,
    JSON.stringify([{ categoria_id: await cat("Mercado"), monto: 500000 }]),
  ]);
  await db.query("insert into alias_origen (tipo, valor, cuenta_id) values ('nombre_dictado', 'ahorros', $1)", [
    cuenta,
  ]);
  await db.query("insert into bitacora (entidad, accion) values ('prueba', 'sembrar')");
  const token = (await uno<{ r: { token: string } }>("select crear_token_api('iPhone') as r")).r.token;
  await db.query("select atajo_contexto($1)", [token]);
  await db.query("select registrar_dispositivo_push($1, $2, $3, 'iPhone')", [
    `https://web.push.apple.com/${user}`,
    "B".repeat(87),
    "a".repeat(22),
  ]);
}

const respaldoDe = async (user: string) => {
  await comoServicio(db);
  const { r } = await uno<{ r: { tablas: unknown } }>("select exportar_respaldo_usuario($1) as r", [user]);
  return r.tablas;
};
const idDe = async (tabla: string, user: string) => {
  await db.exec("reset role;");
  return id(`select id from ${tabla} where user_id = $1 limit 1`, [user]);
};

beforeAll(async () => {
  db = await crearBaseDePruebas();
  await crearUsuario(db, ANA, "ana@example.com");
  await crearUsuario(db, BETO, "beto@example.com");
  await sembrar(ANA);
  await sembrar(BETO);
  await db.exec("reset role;");
  const { rows } = await db.query<{ relname: string; relkind: string }>(
    "select relname, relkind from pg_class where relnamespace = 'public'::regnamespace and relkind in ('r', 'p', 'v', 'm') order by relname",
  );
  tablas = rows.filter((r) => r.relkind === "r" || r.relkind === "p").map((r) => r.relname);
  vistas = rows.filter((r) => r.relkind === "v" || r.relkind === "m").map((r) => r.relname);
}, 90_000);

/** Datos públicos iguales para todos, sin dueño: la TRM oficial (solo lectura, ver tarjetas-dolares.test.ts). */
const REFERENCIA = ["trm"];

const financieras = () => tablas.filter((t) => !ADMINISTRACION.includes(t) && !REFERENCIA.includes(t));

describe("estructura", () => {
  it("la siembra cubre todas las tablas financieras (si no, el resto de pruebas no diría nada)", async () => {
    const vacias: string[] = [];
    for (const t of financieras()) {
      for (const u of [ANA, BETO]) {
        const { n } = await uno<{ n: number }>(`select count(*)::int as n from ${t} where user_id = $1`, [u]);
        if (n === 0) vacias.push(t);
      }
    }
    expect(vacias).toEqual([]);
  });

  it("toda tabla tiene RLS y toda tabla financiera, además, la política restrictiva cuenta_activa", async () => {
    const { rows } = await db.query<{ relname: string }>(
      "select relname from pg_class where relnamespace = 'public'::regnamespace and relkind in ('r', 'p') and not relrowsecurity",
    );
    expect(rows).toEqual([]);
    const { rows: politicas } = await db.query<{ tablename: string }>(
      "select tablename from pg_policies where schemaname = 'public' and policyname = 'cuenta_activa' and permissive = 'RESTRICTIVE' and cmd = 'ALL' order by tablename",
    );
    expect(politicas.map((p) => p.tablename)).toEqual(financieras());
  });

  it("toda vista respeta la RLS de quien consulta (security_invoker)", async () => {
    const { rows } = await db.query<{ relname: string }>(
      `select relname from pg_class where relnamespace = 'public'::regnamespace and relkind in ('v', 'm')
       and not coalesce(reloptions, '{}') @> array['security_invoker=true']`,
    );
    expect(rows).toEqual([]);
  });

  it("el rol anónimo no tiene permisos sobre ninguna tabla ni vista", async () => {
    const { rows } = await db.query<{ relname: string }>(
      `select relname from pg_class where relnamespace = 'public'::regnamespace and relkind in ('r', 'p', 'v', 'm')
       and (has_table_privilege('anon', oid, 'select, insert, update, delete')
            or has_any_column_privilege('anon', oid, 'select, insert, update'))`,
    );
    expect(rows).toEqual([]);
  });

  it.each(["anon", "authenticated"] as const)(
    "%s solo ejecuta las funciones security definer revisadas",
    async (rol) => {
      const { rows } = await db.query<{ proname: string }>(
        `select proname from pg_proc where pronamespace = 'public'::regnamespace and prosecdef
       and has_function_privilege($1, oid, 'execute') order by proname`,
        [rol],
      );
      expect(rows.map((r) => r.proname)).toEqual(DEFINER_PERMITIDAS[rol]);
    },
  );
});

describe("Beto no alcanza los datos de Ana", () => {
  it("lectura: ninguna tabla ni vista le devuelve filas ajenas", async () => {
    await comoUsuario(db, BETO);
    const problemas: string[] = [];
    const vacias: string[] = [];
    for (const t of [...financieras(), ...vistas]) {
      const { rows } = await db.query<{ user_id: string }>(`select user_id from ${t}`);
      if (rows.some((r) => r.user_id !== BETO)) problemas.push(t);
      if (rows.length === 0) vacias.push(t);
    }
    expect(problemas).toEqual([]);
    expect(vacias).toEqual([]);
  });

  it("escritura: no actualiza, borra ni inserta a nombre de Ana en ninguna tabla", async () => {
    const antes = await respaldoDe(ANA);
    const logrados: string[] = [];
    for (const t of tablas) {
      await db.exec("reset role;");
      const tieneUsuario = await uno<{ si: boolean }>(
        "select exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = $1 and column_name = 'user_id') as si",
        [t],
      );
      if (!tieneUsuario.si) continue;
      const fila = await uno<{ f: Record<string, unknown> }>(
        `select to_jsonb(x) as f from ${t} x where user_id = $1 limit 1`,
        [ANA],
      );
      await comoUsuario(db, BETO);
      for (const sql of [
        `update ${t} set user_id = user_id where user_id = '${ANA}'`,
        `delete from ${t} where user_id = '${ANA}'`,
      ]) {
        const n = await db.query(sql).then(
          (r) => r.affectedRows ?? 0,
          () => 0,
        );
        if (n > 0) logrados.push(sql);
      }
      if (fila) {
        const copia = "id" in fila.f ? { ...fila.f, id: crypto.randomUUID() } : fila.f;
        const insertado = await db
          .query(`insert into ${t} select * from jsonb_populate_record(null::${t}, $1)`, [JSON.stringify(copia)])
          .then(
            () => true,
            () => false,
          );
        if (insertado) logrados.push(`insert ${t}`);
      }
    }
    expect(logrados).toEqual([]);
    expect(await respaldoDe(ANA)).toEqual(antes);
  });

  it("no puede apropiarse de sus propias filas pasándolas a Ana", async () => {
    await comoUsuario(db, BETO);
    await expect(db.query("update cuentas set user_id = $1", [ANA])).rejects.toThrow(/row-level security/);
  });

  it("funciones: con ids de Ana no obtiene ni cambia nada", async () => {
    const antes = await respaldoDe(ANA);
    const periodo = await idDe("periodos", ANA);
    const tarjeta = await idDe("tarjetas_credito", ANA);
    const cuenta = await idDe("cuentas", ANA);
    const token = await idDe("tokens_api", ANA);
    const categoria = await idDe("categorias", ANA);
    const gasto = (
      await uno<{ id: string }>(
        "select id from movimientos where user_id = $1 and reembolsable and reembolsado_por_id is null limit 1",
        [ANA],
      )
    ).id;

    await comoUsuario(db, BETO);
    const rechazadas: [string, unknown[]][] = [
      ["select cerrar_periodo($1)", [periodo]],
      ["select reabrir_periodo($1, 'x')", [periodo]],
      ["select revocar_token_api($1)", [token]],
      ["select registrar_reembolso($1, '2026-07-21', 100000, array[$2]::uuid[])", [cuenta, gasto]],
      ["select guardar_presupuesto($1, $2)", [periodo, JSON.stringify([{ categoria_id: categoria, monto: 1 }])]],
      ["select exportar_respaldo_usuario($1)", [ANA]],
      ["select _respaldo_de($1)", [ANA]],
      ["select generar_periodo_de_usuario($1, '2026-08-01')", [ANA]],
      ["select inicializar_usuario($1)", [ANA]],
      ["select * from recordatorios_hoy('2026-07-05')", []],
      ["select * from recordatorios_push_hoy('2026-07-05')", []],
      ["select * from usuarios_activos()", []],
    ];
    for (const [sql, params] of rechazadas) {
      await expect(db.query(sql, params), sql).rejects.toThrow();
    }
    // Estas no fallan por diseño o dependen de RLS: basta con que no devuelvan ni cambien nada de Ana.
    await db.query("select recalcular_tarjeta($1)", [tarjeta]).catch(() => null);
    const insumos = await db.query<{ r: unknown }>("select insumos_salud($1) as r", [periodo]).catch(() => null);
    expect(insumos?.rows[0]?.r ?? null).toBeNull();

    expect(await respaldoDe(ANA)).toEqual(antes);
    await db.exec("reset role;");
    expect(await uno("select revocado_en from tokens_api where id = $1", [token])).toEqual({ revocado_en: null });
  });

  it("restaurar un respaldo de Ana no toca los datos de Ana", async () => {
    const antes = await respaldoDe(ANA);
    await comoServicio(db);
    const archivo = (await uno<{ r: unknown }>("select exportar_respaldo_usuario($1) as r", [ANA])).r;
    await comoUsuario(db, BETO);
    await expect(db.query("select restaurar_respaldo($1)", [JSON.stringify(archivo)])).rejects.toThrow();
    expect(await respaldoDe(ANA)).toEqual(antes);
  });
});
