/**
 * Migración F7.1 · perfiles, roles, bloqueo, administración y backfill (docs/07-multiusuario.md).
 */
import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { aplicarDesde, comoAnonimo, comoServicio, comoUsuario, crearBaseDePruebas, crearUsuario } from "./pg-supabase";

const MIGRACION = "20261223000100_multiusuario.sql";
const ADMIN = "00000000-0000-4000-8000-000000000001";
const ANA = "00000000-0000-4000-8000-000000000002";
const LUIS = "00000000-0000-4000-8000-000000000003";

let db: PGlite;
let tokenAna = "";

async function uno<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T> {
  return (await db.query<T>(sql, params)).rows[0];
}
const contar = async (tabla: string) => (await uno<{ n: number }>(`select count(*)::int as n from ${tabla}`)).n;
const cambiarEstado = async (user: string, estado: string, motivo: string | null = null) => {
  await comoUsuario(db, ADMIN);
  return (
    await uno<{ r: boolean }>("select admin_cambiar_estado($1, $2::estado_cuenta, $3) as r", [user, estado, motivo])
  ).r;
};

beforeAll(async () => {
  db = await crearBaseDePruebas();
  await crearUsuario(db, ADMIN, "admin@example.com");
  await crearUsuario(db, ANA, "ana@example.com");
  await crearUsuario(db, LUIS, "luis@example.com");
  await comoUsuario(db, ANA);
  await db.query("insert into cuentas (nombre, tipo, saldo_inicial) values ('Ahorros', 'ahorros', 123456)");
  tokenAna = (await uno<{ r: { token: string } }>("select crear_token_api('iPhone de Ana') as r")).r.token;
}, 60_000);

describe("perfiles", () => {
  it("el primer usuario de una instalación nueva es superadmin; los demás, usuarios activos", async () => {
    await db.exec("reset role;");
    const { rows } = await db.query("select user_id, rol, estado from perfiles order by user_id");
    expect(rows).toEqual([
      { user_id: ADMIN, rol: "superadmin", estado: "activo" },
      { user_id: ANA, rol: "usuario", estado: "activo" },
      { user_id: LUIS, rol: "usuario", estado: "activo" },
    ]);
  });

  it("solo puede haber un superadmin y no se puede bloquear ni a la fuerza", async () => {
    await db.exec("reset role;");
    await expect(db.query("update perfiles set rol = 'superadmin' where user_id = $1", [ANA])).rejects.toThrow(
      /un_superadmin/,
    );
    await expect(
      db.query("update perfiles set estado = 'bloqueado', bloqueado_en = now() where user_id = $1", [ADMIN]),
    ).rejects.toThrow(/check/);
  });

  it("cada quien ve solo su perfil, sin el motivo de bloqueo", async () => {
    await comoUsuario(db, ANA);
    expect((await db.query("select user_id, rol from perfiles")).rows).toEqual([{ user_id: ANA, rol: "usuario" }]);
    await expect(db.query("select motivo_bloqueo from perfiles")).rejects.toThrow(/permission denied/);
  });

  it("nadie se cambia el rol ni el estado; sí sus datos", async () => {
    await comoUsuario(db, ANA);
    await expect(db.query("update perfiles set rol = 'superadmin'")).rejects.toThrow(/permission denied/);
    await expect(db.query("insert into perfiles (user_id) values ($1)", [ANA])).rejects.toThrow(/permission denied/);
    await db.query("select actualizar_mi_perfil(' Ana Pérez ', '3001234567', '')");
    expect(await uno("select nombre, celular, ciudad, rol from perfiles")).toEqual({
      nombre: "Ana Pérez",
      celular: "3001234567",
      ciudad: null,
      rol: "usuario",
    });
    await expect(db.query("select actualizar_mi_perfil('  ')")).rejects.toThrow(/Escribe tu nombre/);
  });
});

describe("rol de superadmin", () => {
  const LLAMADAS = [
    "select * from admin_listar_solicitudes()",
    "select * from admin_listar_usuarios()",
    "select admin_resumen()",
    "select * from admin_listar_bitacora()",
    `select admin_cambiar_estado('${LUIS}', 'bloqueado', 'x')`,
  ];

  it.each(LLAMADAS)("un usuario normal no puede: %s", async (sql) => {
    await comoUsuario(db, ANA);
    await expect(db.query(sql)).rejects.toThrow(/No autorizado/);
    await comoAnonimo(db);
    await expect(db.query(sql)).rejects.toThrow(/permission denied/);
  });

  it("ni siquiera el superadmin lee o escribe directamente las tablas de administración", async () => {
    await comoUsuario(db, ADMIN);
    for (const t of ["solicitudes_registro", "admin_bitacora", "parametros_sistema"]) {
      await expect(db.query(`select * from ${t}`)).rejects.toThrow(/permission denied/);
    }
    await expect(db.query("select admin_registrar($1, 'aprobar')", [ADMIN])).rejects.toThrow(/permission denied/);
  });

  it("listar usuarios devuelve solo datos de registro y estado", async () => {
    await comoUsuario(db, ADMIN);
    const r = await db.query<{ email: string }>("select * from admin_listar_usuarios('ANA')");
    expect(r.rows.map((x) => x.email)).toEqual(["ana@example.com"]);
    expect(r.fields.map((f) => f.name)).toEqual([
      "user_id",
      "nombre",
      "email",
      "celular",
      "ciudad",
      "rol",
      "estado",
      "aprobado_en",
      "bloqueado_en",
      "motivo_bloqueo",
      "ultimo_ingreso",
      "created_at",
    ]);
  });

  it("no ve datos financieros de nadie más", async () => {
    await comoUsuario(db, ADMIN);
    const { rows } = await db.query<{ user_id: string }>("select distinct user_id from cuentas");
    expect(rows).toEqual([{ user_id: ADMIN }]);
  });

  it("el resumen trae conteos y el tope de usuarios", async () => {
    await comoUsuario(db, ADMIN);
    expect((await uno<{ r: unknown }>("select admin_resumen() as r")).r).toEqual({
      usuarios_activos: 3,
      usuarios_bloqueados: 0,
      solicitudes_pendientes: 0,
      max_usuarios: 10,
    });
  });
});

describe("bloqueo con la sesión todavía vigente", () => {
  beforeEach(async () => {
    await cambiarEstado(ANA, "activo");
  });

  it("deja de leer y escribir al instante, y al desbloquear recupera todo", async () => {
    await comoUsuario(db, ANA);
    const antes = await contar("cuentas");
    expect(antes).toBe(2);

    expect(await cambiarEstado(ANA, "bloqueado", "Prueba")).toBe(true);
    await comoUsuario(db, ANA);
    for (const t of ["cuentas", "categorias", "parametros", "tokens_api", "v_saldos_cuentas", "v_patrimonio"]) {
      expect(await contar(t), t).toBe(0);
    }
    await expect(db.query("insert into cuentas (nombre, tipo) values ('Otra', 'ahorros')")).rejects.toThrow(
      /row-level security/,
    );
    // Sí puede saber que está bloqueado.
    expect(await uno("select estado from perfiles")).toEqual({ estado: "bloqueado" });

    expect(await cambiarEstado(ANA, "activo")).toBe(true);
    await comoUsuario(db, ANA);
    expect(await contar("cuentas")).toBe(antes);
  });

  it("las funciones que saltan RLS también lo rechazan", async () => {
    await comoUsuario(db, ANA);
    const respaldo = (await uno<{ r: unknown }>("select exportar_respaldo() as r")).r;
    const tokenId = (await uno<{ id: string }>("select id from tokens_api")).id;
    await cambiarEstado(ANA, "bloqueado", "Prueba");
    await comoUsuario(db, ANA);
    const intentos: [string, unknown[]][] = [
      ["select exportar_respaldo()", []],
      ["select restaurar_respaldo($1)", [JSON.stringify(respaldo)]],
      ["select generar_periodo('2026-12-01')", []],
      ["select crear_token_api('Nuevo')", []],
      ["select revocar_token_api($1)", [tokenId]],
      ["select actualizar_mi_perfil('Ana')", []],
    ];
    for (const [sql, params] of intentos) {
      await expect(db.query(sql, params), sql).rejects.toThrow(/suspendida/);
    }
  });

  it("su token del iPhone deja de servir (PT403)", async () => {
    await cambiarEstado(ANA, "bloqueado", "Prueba");
    await comoAnonimo(db);
    await expect(db.query("select atajo_contexto($1)", [tokenAna])).rejects.toMatchObject({ code: "PT403" });
    await expect(db.query("select atajo_registrar($1, '{}')", [tokenAna])).rejects.toMatchObject({ code: "PT403" });
    await cambiarEstado(ANA, "activo");
    await comoAnonimo(db);
    await expect(db.query("select atajo_contexto($1)", [tokenAna])).resolves.toBeDefined();
  });

  it("no alcanza sus comprobantes ni respaldos; los demás sí los suyos", async () => {
    await comoServicio(db);
    await db.query("delete from storage.objects");
    for (const u of [ANA, LUIS]) {
      await db.query("insert into storage.objects (bucket_id, name) values ('comprobantes', $1), ('respaldos', $2)", [
        `${u}/recibo.jpg`,
        `${u}/2026-12-20.json`,
      ]);
    }
    await comoUsuario(db, ANA);
    expect(await contar("storage.objects")).toBe(2);
    await cambiarEstado(ANA, "bloqueado", "Prueba");
    await comoUsuario(db, ANA);
    expect(await contar("storage.objects")).toBe(0);
    await comoUsuario(db, LUIS);
    expect(await contar("storage.objects")).toBe(2);
  });

  it("el cron omite las cuentas bloqueadas", async () => {
    await comoUsuario(db, ANA);
    await db.query(
      `insert into obligaciones (nombre, tipo, categoria_id, monto_estimado, dia_vencimiento, fecha_inicio)
       select 'Arriendo', 'arriendo', id, 1000000, 5, '2027-01-01' from categorias where nombre = 'Arriendo'
       on conflict do nothing`,
    );
    const activos = async () => (await db.query<{ user_id: string }>("select * from usuarios_activos()")).rows;
    const avisos = async () =>
      (await db.query<{ user_id: string }>("select * from recordatorios_hoy('2027-01-05')")).rows;

    await comoServicio(db);
    expect(await uno("select generar_periodo_todos('2027-01-01') as n")).toEqual({ n: 3 });
    expect((await avisos()).map((r) => r.user_id)).toEqual([ANA]);

    await cambiarEstado(ANA, "bloqueado", "Prueba");
    await comoServicio(db);
    expect((await activos()).map((r) => r.user_id)).toEqual([ADMIN, LUIS]);
    expect(await uno("select generar_periodo_todos('2027-02-01') as n")).toEqual({ n: 2 });
    expect(await avisos()).toEqual([]);
  });

  it("exige motivo, es idempotente y no toca al superadmin", async () => {
    await expect(cambiarEstado(ANA, "bloqueado", "  ")).rejects.toThrow(/motivo/);
    await expect(cambiarEstado(ADMIN, "bloqueado", "Ups")).rejects.toThrow(/superadmin/);
    await expect(cambiarEstado("00000000-0000-4000-8000-0000000000ff", "bloqueado", "x")).rejects.toThrow(
      /no encontrado/,
    );
    expect(await cambiarEstado(ANA, "activo")).toBe(false);
  });
});

describe("bitácora de administración", () => {
  it("registra bloqueos y acciones del servidor; nadie la modifica", async () => {
    await cambiarEstado(LUIS, "bloqueado", "Correo falso");
    await cambiarEstado(LUIS, "activo");
    const { rows } = await db.query<{ accion: string; admin_id: string }>(
      "select accion, admin_id, detalle from admin_listar_bitacora($1)",
      [LUIS],
    );
    expect(rows).toHaveLength(2);
    expect(rows).toEqual(
      expect.arrayContaining([
        { accion: "bloquear", admin_id: ADMIN, detalle: { motivo: "Correo falso" } },
        { accion: "desbloquear", admin_id: ADMIN, detalle: null },
      ]),
    );

    await comoServicio(db);
    await db.query("select admin_registrar($1, 'reenviar_invitacion', $2)", [ADMIN, LUIS]);
    await expect(db.query("select admin_registrar($1, 'aprobar')", [ANA])).rejects.toThrow(/No autorizado/);
    await expect(db.query("delete from admin_bitacora")).rejects.toThrow(/permission denied/);

    await db.exec("reset role;");
    await expect(db.query("update admin_bitacora set accion = 'aprobar'")).rejects.toThrow(/no se puede modificar/);
    await expect(db.query("delete from admin_bitacora")).rejects.toThrow(/no se puede modificar/);
    await expect(db.query("truncate admin_bitacora")).rejects.toThrow(/no se puede modificar/);
  });
});

describe("solicitudes de registro", () => {
  const insertar = (email: string, extra = "") =>
    db.query(
      `insert into solicitudes_registro (nombre, email, acepto_politica_version${extra ? ", estado" : ""})
       values ('Eva', $1, '1.0'${extra ? `, '${extra}'` : ""})`,
      [email],
    );

  it("las escribe el servidor y las lista el superadmin", async () => {
    await comoServicio(db);
    await insertar("eva@example.com");
    await comoUsuario(db, ADMIN);
    expect((await db.query("select email, estado from admin_listar_solicitudes('sin_verificar')")).rows).toEqual([
      { email: "eva@example.com", estado: "sin_verificar" },
    ]);
    expect((await db.query("select * from admin_listar_solicitudes('pendiente')")).rows).toEqual([]);
  });

  it("una sola en curso por correo, siempre en minúsculas y verificada antes de quedar pendiente", async () => {
    await comoServicio(db);
    await expect(insertar("eva@example.com")).rejects.toThrow(/email_activa/);
    await expect(insertar("Eva@Example.com")).rejects.toThrow(/check/);
    await expect(insertar("otra@example.com", "pendiente")).rejects.toThrow(/check/);
    await db.query("update solicitudes_registro set estado = 'expirada' where email = 'eva@example.com'");
    await expect(insertar("eva@example.com")).resolves.toBeDefined();
  });

  it("ni anónimos ni usuarios pueden escribirlas", async () => {
    await comoAnonimo(db);
    await expect(insertar("x@example.com")).rejects.toThrow(/permission denied/);
    await comoUsuario(db, ANA);
    await expect(insertar("x@example.com")).rejects.toThrow(/permission denied/);
  });
});

describe("backfill sobre una base existente", () => {
  it("crea los perfiles, deja al más antiguo como superadmin y no repone datos borrados", async () => {
    const vieja = await crearBaseDePruebas({ antesDe: MIGRACION });
    // El más antiguo tiene el id mayor: manda la fecha, no el id.
    await vieja.query(
      "insert into auth.users (id, email, created_at) values ($1, 'nuevo@example.com', '2026-11-01'), ($2, 'dueno@example.com', '2026-10-01')",
      [ADMIN, LUIS],
    );
    // Como en producción: el dueño borró sus parámetros.
    await vieja.query("delete from parametros where user_id = $1", [LUIS]);
    await aplicarDesde(vieja, MIGRACION);

    const { rows } = await vieja.query("select user_id, rol, estado from perfiles order by rol");
    expect(rows).toEqual([
      { user_id: LUIS, rol: "superadmin", estado: "activo" },
      { user_id: ADMIN, rol: "usuario", estado: "activo" },
    ]);
    await comoUsuario(vieja, LUIS);
    expect((await vieja.query("select 1 from parametros")).rows).toHaveLength(0);
    expect((await vieja.query("select 1 from cuentas")).rows.length).toBeGreaterThan(0);
    await vieja.close();
  }, 60_000);
});
