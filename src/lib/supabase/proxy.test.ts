import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ getClaims: vi.fn(), signOut: vi.fn(), maybeSingle: vi.fn() }));
vi.mock("@/lib/env", () => ({ publicEnv: {} }));
vi.mock("@supabase/ssr", () => ({
  createServerClient: () => ({
    auth: { getClaims: m.getClaims, signOut: m.signOut },
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: m.maybeSingle }) }) }),
  }),
}));

import { updateSession } from "./proxy";

const ir = async (ruta: string) => {
  const r = await updateSession(new NextRequest(`https://app.test${ruta}`));
  return r.headers.get("location")?.replace("https://app.test", "") ?? "pasa";
};

beforeEach(() => {
  vi.resetAllMocks();
  m.getClaims.mockResolvedValue({ data: { claims: { sub: "u" } } });
  m.maybeSingle.mockResolvedValue({ data: { estado: "activo" }, error: null });
});

describe("protección de rutas", () => {
  it("sin sesión solo se abren login, confirmación y contraseña", async () => {
    m.getClaims.mockResolvedValue({ data: null });
    expect(await ir("/admin/usuarios")).toBe("/login?next=%2Fadmin%2Fusuarios");
    expect(await ir("/")).toBe("/login");
    for (const r of ["/login", "/auth/confirm?code=x", "/cuenta/contrasena?token_hash=x"])
      expect(await ir(r)).toBe("pasa");
    expect(await ir("/cuenta")).toMatch(/^\/login/);
  });

  it("cuenta activa: pasa, y desde login va a Inicio", async () => {
    expect(await ir("/mes")).toBe("pasa");
    expect(await ir("/login")).toBe("/");
  });

  it("cuenta bloqueada o sin perfil: cierra la sesión y la saca", async () => {
    m.maybeSingle.mockResolvedValue({ data: { estado: "bloqueado" }, error: null });
    expect(await ir("/mes")).toBe("/login?error=cuenta-suspendida");
    m.maybeSingle.mockResolvedValue({ data: null, error: null });
    expect(await ir("/mes")).toBe("/login?error=no-autorizado");
    expect(m.signOut).toHaveBeenCalledTimes(2);
  });

  it("un fallo al consultar el perfil no cierra la sesión", async () => {
    m.maybeSingle.mockResolvedValue({ data: null, error: { message: "red" } });
    expect(await ir("/mes")).toBe("pasa");
    expect(m.signOut).not.toHaveBeenCalled();
  });
});
