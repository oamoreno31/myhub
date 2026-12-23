/**
 * Migración F7.2 · altas hechas por el superadmin y tope de usuarios activos (docs/07-multiusuario.md).
 */
import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { comoAnonimo, comoServicio, comoUsuario, crearBaseDePruebas, crearUsuario } from "./pg-supabase";

const ADMIN = "00000000-0000-4000-8000-000000000001";
const ANA = "00000000-0000-4000-8000-000000000002";
const LUIS = "00000000-0000-4000-8000-000000000003";
const EVA = "00000000-0000-4000-8000-000000000004";

let db: PGlite;

async function uno<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T> {
  return (await db.query<T>(sql, params)).rows[0];
}
const completar = (admin: string, user: string, nombre = "Ana") =>
  db.query("select admin_completar_alta($1, $2, $3, ' 3001234567 ', '')", [admin, user, nombre]);
const cambiarEstado = async (user: string, estado: string) => {
  await comoUsuario(db, ADMIN);
  await db.query("select admin_cambiar_estado($1, $2::estado_cuenta, 'Prueba')", [user, estado]);
};

beforeAll(async () => {
  db = await crearBaseDePruebas();
  await crearUsuario(db, ADMIN, "admin@example.com");
  await crearUsuario(db, ANA, "ana@example.com");
}, 60_000);

describe("admin_completar_alta", () => {
  it("solo la puede llamar el servidor, ni siquiera la sesión del superadmin", async () => {
    await comoAnonimo(db);
    await expect(completar(ADMIN, ANA)).rejects.toThrow(/permission denied/);
    for (const u of [ANA, ADMIN]) {
      await comoUsuario(db, u);
      await expect(completar(ADMIN, ANA)).rejects.toThrow(/permission denied/);
    }
  });

  it("si quien aprueba no es superadmin, se deshace todo", async () => {
    await comoServicio(db);
    await expect(completar(ANA, ANA)).rejects.toThrow(/No autorizado/);
    expect(await uno("select nombre, aprobado_por from perfiles where user_id = $1", [ANA])).toEqual({
      nombre: null,
      aprobado_por: null,
    });
  });

  it("guarda los datos, deja rastro en la bitácora y solo sirve una vez", async () => {
    await comoServicio(db);
    await completar(ADMIN, ANA, " Ana Pérez ");
    const perfil = await uno<{ aprobado_en: Date }>(
      "select nombre, celular, ciudad, rol, estado, aprobado_por, aprobado_en from perfiles where user_id = $1",
      [ANA],
    );
    expect(perfil).toMatchObject({
      nombre: "Ana Pérez",
      celular: "3001234567",
      ciudad: null,
      rol: "usuario",
      estado: "activo",
      aprobado_por: ADMIN,
    });
    expect(perfil.aprobado_en).toBeInstanceOf(Date);
    await expect(completar(ADMIN, ANA)).rejects.toThrow(/no encontrado/);
    await expect(completar(ADMIN, ADMIN)).rejects.toThrow(/no encontrado/);

    await db.query("select admin_registrar($1, 'recuperar_clave', $2)", [ADMIN, ANA]);
    const { rows } = await db.query<{ accion: string }>(
      "select accion from admin_bitacora where objetivo_user_id = $1 order by accion",
      [ANA],
    );
    expect(rows.map((r) => r.accion)).toEqual(["crear_usuario", "recuperar_clave"]);
    await expect(db.query("select admin_registrar($1, 'otra_cosa')", [ADMIN])).rejects.toThrow(/check/);
  });
});

describe("tope de usuarios activos", () => {
  it("impide altas y desbloqueos de más; bloquear libera un cupo", async () => {
    await comoServicio(db);
    await db.query("update parametros_sistema set max_usuarios = 2");

    await expect(crearUsuario(db, LUIS, "luis@example.com")).rejects.toThrow(/tope de 2 usuarios/);
    await db.exec("reset role;");
    expect(await uno("select count(*)::int as n from auth.users where id = $1", [LUIS])).toEqual({ n: 0 });

    await cambiarEstado(ANA, "bloqueado");
    await crearUsuario(db, LUIS, "luis@example.com");
    await expect(cambiarEstado(ANA, "activo")).rejects.toThrow(/tope de 2 usuarios/);
    await db.exec("reset role;");
    expect(await uno("select estado from perfiles where user_id = $1", [ANA])).toEqual({ estado: "bloqueado" });

    await cambiarEstado(LUIS, "bloqueado");
    await cambiarEstado(ANA, "activo");
    await expect(crearUsuario(db, EVA, "eva@example.com")).rejects.toThrow(/tope/);
  });

  it("con el cupo lleno se siguen pudiendo editar los perfiles", async () => {
    await comoUsuario(db, ANA);
    await db.query("select actualizar_mi_perfil('Ana P.')");
    expect(await uno("select nombre from perfiles")).toEqual({ nombre: "Ana P." });
  });
});
