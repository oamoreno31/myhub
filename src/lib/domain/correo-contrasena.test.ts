import { describe, expect, it } from "vitest";
import { armarCorreoContrasena, enlaceContrasena } from "./correo-contrasena";

describe("correo de contraseña", () => {
  it("distingue cuenta nueva de recuperación y escapa el nombre", () => {
    const enlace = enlaceContrasena("https://app.test/", "a+b", true);
    expect(enlace).toBe("https://app.test/cuenta/contrasena?token_hash=a%2Bb&nueva=1");
    const nueva = armarCorreoContrasena({ nombre: "<b>Ana</b>", enlace, nueva: true });
    expect(nueva.asunto).toMatch(/lista/);
    expect(nueva.html).toContain("Hola, &lt;b&gt;Ana&lt;/b&gt;");
    expect(nueva.html).toContain("token_hash=a%2Bb&amp;nueva=1");
    const cambio = armarCorreoContrasena({ nombre: null, enlace, nueva: false });
    expect(cambio.asunto).toMatch(/Cambia/);
    expect(cambio.texto).toMatch(/^Hola:/);
  });
});
