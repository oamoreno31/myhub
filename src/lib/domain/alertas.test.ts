import { describe, expect, it } from "vitest";
import { conOculta, esClaveAlerta, leerOcultas, MAX_OCULTAS, repartirAlertas, sinOculta } from "./alertas";

describe("alertas ocultas", () => {
  it("lee solo claves válidas y sin repetir", () => {
    expect(leerOcultas(["uso:a:2026-12", "uso:a:2026-12", 5, "<b>", null])).toEqual(["uso:a:2026-12"]);
    expect(leerOcultas(null)).toEqual([]);
    expect(leerOcultas({ a: 1 })).toEqual([]);
    expect(esClaveAlerta("x".repeat(121))).toBe(false);
  });

  it("oculta, restaura y conserva solo las más recientes", () => {
    expect(conOculta(["a", "b"], "a")).toEqual(["b", "a"]);
    expect(sinOculta(["a", "b"], "a")).toEqual(["b"]);
    const llena = Array.from({ length: MAX_OCULTAS }, (_, i) => `k${i}`);
    const nueva = conOculta(llena, "nueva");
    expect(nueva).toHaveLength(MAX_OCULTAS);
    expect(nueva.at(-1)).toBe("nueva");
    expect(nueva).not.toContain("k0");
  });

  it("una situación nueva (otra clave) se vuelve a mostrar", () => {
    const r = repartirAlertas([{ clave: "ext:t1:2026-12-15" }, { clave: "ext:t1:2027-01-15" }], ["ext:t1:2026-12-15"]);
    expect(r.visibles).toEqual([{ clave: "ext:t1:2027-01-15" }]);
    expect(r.ocultas).toEqual([{ clave: "ext:t1:2026-12-15" }]);
  });
});
