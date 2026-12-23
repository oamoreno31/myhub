import { beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({
  verifyOtp: vi.fn(),
  updateUser: vi.fn(),
  signOut: vi.fn(),
  signInWithOtp: vi.fn(),
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ origin: "https://app.test" }) }));
vi.mock("next/navigation", () => ({
  redirect: (r: string) => {
    throw new Error(`redirect:${r}`);
  },
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ auth }) }));

import { enviarEnlaceMagico, guardarContrasena } from "./auth";

const datos = (extra: Record<string, string> = {}) => {
  const f = new FormData();
  Object.entries({ token_hash: "abc", password: "una clave larga", confirmacion: "una clave larga", ...extra }).forEach(
    ([k, v]) => f.set(k, v),
  );
  return f;
};

beforeEach(() => {
  vi.resetAllMocks();
  for (const f of Object.values(auth)) f.mockResolvedValue({ error: null });
});

describe("guardarContrasena", () => {
  it("valida antes de gastar el enlace", async () => {
    expect((await guardarContrasena({}, datos({ password: "corta" }))).errores?.password).toMatch(/Mínimo 10/);
    expect((await guardarContrasena({}, datos({ confirmacion: "otra" }))).errores?.confirmacion).toMatch(/coinciden/);
    expect((await guardarContrasena({}, datos({ password: "ñ".repeat(40) }))).errores?.password).toMatch(/larga/);
    expect(auth.verifyOtp).not.toHaveBeenCalled();
  });

  it("consume el enlace, guarda, cierra las otras sesiones y entra", async () => {
    await expect(guardarContrasena({}, datos())).rejects.toThrow("redirect:/");
    expect(auth.verifyOtp).toHaveBeenCalledWith({ type: "recovery", token_hash: "abc" });
    expect(auth.updateUser).toHaveBeenCalledWith({ password: "una clave larga" });
    expect(auth.signOut).toHaveBeenCalledWith({ scope: "others" });
  });

  it("con un enlace vencido no cambia la clave de la sesión que hubiera abierta", async () => {
    auth.verifyOtp.mockResolvedValue({ error: { message: "expired" } });
    expect((await guardarContrasena({}, datos())).error).toMatch(/expiró/);
    expect(auth.updateUser).not.toHaveBeenCalled();
  });

  it("si Auth rechaza la clave se puede reintentar sin pedir otro enlace", async () => {
    auth.updateUser.mockResolvedValueOnce({ error: { code: "same_password" } });
    const r = await guardarContrasena({}, datos());
    expect(r).toMatchObject({ verificado: true, error: expect.stringMatching(/distinta/) });
    await expect(guardarContrasena(r, datos())).rejects.toThrow("redirect:/");
    expect(auth.verifyOtp).toHaveBeenCalledTimes(1);
  });
});

describe("enviarEnlaceMagico", () => {
  it("responde igual exista o no la cuenta; solo avisa si falla el servicio", async () => {
    const f = datos({ email: "ana@example.com" });
    const normal = await enviarEnlaceMagico({}, f);
    expect(normal.mensaje).toMatch(/Si el correo tiene acceso/);
    for (const status of [400, 403, 422, 429]) {
      auth.signInWithOtp.mockResolvedValue({ error: { status } });
      expect(await enviarEnlaceMagico({}, f)).toEqual(normal);
    }
    auth.signInWithOtp.mockResolvedValue({ error: { status: 500 } });
    expect((await enviarEnlaceMagico({}, f)).error).toBeDefined();
  });
});
