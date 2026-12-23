import { describe, expect, it } from "vitest";
import { rutaSegura } from "./ruta-segura";

describe("rutaSegura", () => {
  it("permite rutas internas", () => {
    expect(rutaSegura("/tarjetas?x=1")).toBe("/tarjetas?x=1");
  });

  it("bloquea redirecciones externas y bucles de login", () => {
    expect(rutaSegura("https://malo.com")).toBe("/");
    expect(rutaSegura("//malo.com")).toBe("/");
    expect(rutaSegura("/\\malo.com")).toBe("/");
    expect(rutaSegura("/login")).toBe("/");
    expect(rutaSegura(null)).toBe("/");
  });
});
