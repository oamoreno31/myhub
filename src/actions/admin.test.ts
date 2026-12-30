/**
 * Acciones de administración con Supabase y Resend simulados: quién puede, qué se llama y en qué orden.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  getClaims: vi.fn(),
  rpc: vi.fn(),
  adminRpc: vi.fn(),
  createUser: vi.fn(),
  deleteUser: vi.fn(),
  updateUserById: vi.fn(),
  generateLink: vi.fn(),
  createAdminClient: vi.fn(),
  enviarCorreo: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/env.server", () => ({ serverEnv: () => ({ APP_URL: "https://app.test" }) }));
vi.mock("@/lib/avisos", () => ({ avisarDespues: vi.fn() }));
vi.mock("@/lib/correo", () => ({ enviarCorreo: m.enviarCorreo }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getClaims: m.getClaims }, rpc: m.rpc }),
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: m.createAdminClient }));

import { bloquearUsuario, crearUsuario, desbloquearUsuario, enviarRecuperacion } from "./admin";

const ADMIN = "11111111-1111-4111-8111-111111111111";
const ANA = "22222222-2222-4222-8222-222222222222";

const formulario = (datos: Record<string, string>) => {
  const f = new FormData();
  Object.entries(datos).forEach(([k, v]) => f.set(k, v));
  return f;
};
const nueva = (datos = {}) => crearUsuario({}, formulario({ nombre: "Ana", email: " Ana@Example.com ", ...datos }));

/** Respuestas de las funciones SQL que llama la sesión. */
let sql: Record<string, { data?: unknown; error?: unknown }>;

beforeEach(() => {
  vi.resetAllMocks();
  sql = {
    es_superadmin: { data: true },
    admin_resumen: { data: { usuarios_activos: 1, max_usuarios: 10 } },
    admin_listar_usuarios: {
      data: [{ user_id: ANA, email: "ana@example.com", nombre: "Ana", estado: "activo", ultimo_ingreso: "2026-12-20" }],
    },
    admin_cambiar_estado: { data: true },
  };
  m.getClaims.mockResolvedValue({ data: { claims: { sub: ADMIN } } });
  m.rpc.mockImplementation(async (f: string) => ({ data: null, error: null, ...sql[f] }));
  m.adminRpc.mockResolvedValue({ data: null, error: null });
  m.createUser.mockResolvedValue({ data: { user: { id: ANA } }, error: null });
  m.deleteUser.mockResolvedValue({ error: null });
  m.updateUserById.mockResolvedValue({ error: null });
  m.generateLink.mockResolvedValue({ data: { properties: { hashed_token: "abc123" } }, error: null });
  m.enviarCorreo.mockResolvedValue({ ok: true, id: "1" });
  m.createAdminClient.mockReturnValue({
    rpc: m.adminRpc,
    auth: {
      admin: {
        createUser: m.createUser,
        deleteUser: m.deleteUser,
        updateUserById: m.updateUserById,
        generateLink: m.generateLink,
      },
    },
  });
});

describe("permiso", () => {
  const acciones = {
    crearUsuario: () => nueva(),
    enviarRecuperacion: () => enviarRecuperacion(ANA),
    bloquearUsuario: () => bloquearUsuario({}, formulario({ user_id: ANA, motivo: "x" })),
    desbloquearUsuario: () => desbloquearUsuario(ANA),
  };

  it.each(Object.entries(acciones))("%s: sin sesión o sin rol no se usa la llave secreta", async (_n, accion) => {
    m.getClaims.mockResolvedValue({ data: null });
    expect((await accion()).error).toMatch(/permiso/);
    m.getClaims.mockResolvedValue({ data: { claims: { sub: ANA } } });
    for (const r of [{ data: false }, { data: null }, { data: true, error: { message: "x" } }]) {
      sql.es_superadmin = r;
      expect((await accion()).error).toMatch(/permiso/);
    }
    expect(m.createAdminClient).not.toHaveBeenCalled();
    expect(m.rpc.mock.calls.every(([f]) => f === "es_superadmin")).toBe(true);
  });
});

describe("crearUsuario", () => {
  it("crea la cuenta sin contraseña, completa el perfil y envía el enlace", async () => {
    const r = await nueva();
    expect(r).toMatchObject({ ok: true });
    expect(r.aviso).toBeUndefined();
    expect(m.createUser).toHaveBeenCalledWith({
      email: "ana@example.com",
      email_confirm: true,
      user_metadata: { nombre: "Ana" },
    });
    expect(m.adminRpc).toHaveBeenCalledWith(
      "admin_completar_alta",
      expect.objectContaining({ p_admin: ADMIN, p_user: ANA, p_nombre: "Ana" }),
    );
    const correo = m.enviarCorreo.mock.calls[0][0];
    expect(correo.para).toBe("ana@example.com");
    expect(correo.texto).toContain("https://app.test/cuenta/contrasena?token_hash=abc123&nueva=1");
    // El enlace da acceso a la cuenta: no puede volver a la pantalla del superadmin.
    expect(JSON.stringify(r)).not.toContain("abc123");
  });

  it("valida los campos y respeta el tope sin crear nada", async () => {
    expect((await nueva({ email: "no-es-correo", nombre: " " })).errores).toEqual({
      nombre: "Escribe el nombre",
      email: "Escribe un correo válido",
    });
    sql.admin_resumen = { data: { usuarios_activos: 10, max_usuarios: 10 } };
    expect((await nueva()).error).toMatch(/tope de 10/);
    expect(m.createUser).not.toHaveBeenCalled();
  });

  it("correo repetido: lo dice en el campo", async () => {
    m.createUser.mockResolvedValue({ data: { user: null }, error: { code: "email_exists", message: "x" } });
    expect((await nueva()).errores).toEqual({ email: "Ya existe un usuario con este correo" });
    expect(m.deleteUser).not.toHaveBeenCalled();
  });

  it("si no se puede completar el perfil, retira la cuenta recién creada y no envía correo", async () => {
    m.adminRpc.mockResolvedValue({ error: { message: "x" } });
    expect((await nueva()).ok).toBe(false);
    expect(m.deleteUser).toHaveBeenCalledWith(ANA);
    expect(m.enviarCorreo).not.toHaveBeenCalled();
    m.deleteUser.mockResolvedValue({ error: { message: "x" } });
    expect((await nueva()).error).toMatch(/a medias/);
  });

  it("si el correo no sale, la cuenta queda y lo advierte", async () => {
    m.enviarCorreo.mockResolvedValue({ ok: false, error: "sin cupo" });
    expect(await nueva()).toMatchObject({ ok: true, aviso: true, mensaje: expect.stringContaining("sin cupo") });
    expect(m.deleteUser).not.toHaveBeenCalled();
  });
});

describe("enviarRecuperacion", () => {
  it("envía el enlace y lo anota en la bitácora", async () => {
    expect((await enviarRecuperacion(ANA)).ok).toBe(true);
    expect(m.generateLink).toHaveBeenCalledWith({ type: "recovery", email: "ana@example.com" });
    expect(m.enviarCorreo.mock.calls[0][0].asunto).toMatch(/Cambia tu contraseña/);
    expect(m.adminRpc).toHaveBeenCalledWith("admin_registrar", {
      p_admin: ADMIN,
      p_accion: "recuperar_clave",
      p_user: ANA,
    });
  });

  it("no la envía a cuentas bloqueadas ni inexistentes, ni anota un correo que no salió", async () => {
    m.enviarCorreo.mockResolvedValue({ ok: false, error: "x" });
    expect((await enviarRecuperacion(ANA)).ok).toBe(false);
    expect(m.adminRpc).not.toHaveBeenCalled();
    m.generateLink.mockClear();
    expect((await enviarRecuperacion(ADMIN)).error).toMatch(/No se encontró/);
    sql.admin_listar_usuarios = { data: [{ user_id: ANA, email: "a@b.co", estado: "bloqueado" }] };
    expect((await enviarRecuperacion(ANA)).error).toMatch(/bloqueada/);
    expect(m.generateLink).not.toHaveBeenCalled();
  });
});

describe("bloquear y desbloquear", () => {
  const bloquear = (motivo = "Ya no la usa") => bloquearUsuario({}, formulario({ user_id: ANA, motivo }));

  it("bloquea en la base y en Auth; exige motivo", async () => {
    expect((await bloquear("  ")).errores).toEqual({ motivo: "Escribe el motivo" });
    expect(m.updateUserById).not.toHaveBeenCalled();
    expect((await bloquear()).ok).toBe(true);
    expect(m.rpc).toHaveBeenCalledWith("admin_cambiar_estado", {
      p_user: ANA,
      p_estado: "bloqueado",
      p_motivo: "Ya no la usa",
    });
    expect(m.updateUserById).toHaveBeenCalledWith(ANA, { ban_duration: "876000h" });
  });

  it("si la base lo rechaza (p. ej. superadmin) no toca Auth", async () => {
    sql.admin_cambiar_estado = { error: { code: "P0001", message: "La cuenta del superadmin no se puede bloquear" } };
    expect((await bloquear()).error).toMatch(/superadmin/);
    expect(m.updateUserById).not.toHaveBeenCalled();
  });

  it("desbloquea primero en Auth: si falla, la cuenta sigue bloqueada", async () => {
    m.updateUserById.mockResolvedValue({ error: { message: "x" } });
    expect((await desbloquearUsuario(ANA)).ok).toBe(false);
    expect(m.rpc).not.toHaveBeenCalledWith("admin_cambiar_estado", expect.anything());
    m.updateUserById.mockResolvedValue({ error: null });
    expect((await desbloquearUsuario(ANA)).ok).toBe(true);
    expect(m.updateUserById).toHaveBeenLastCalledWith(ANA, { ban_duration: "none" });
  });
});
