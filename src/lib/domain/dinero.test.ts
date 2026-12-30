import { describe, expect, it } from "vitest";
import {
  aCentavos,
  aPesos,
  dolaresAPesos,
  formatearCOP,
  formatearMoneda,
  formatearUSD,
  montoParaCampo,
  parsearMontoCOP,
  sumar,
} from "./dinero";

describe("dinero", () => {
  it("muestra los centavos solo cuando existen", () => {
    expect(formatearCOP(1250.5)).toBe("$ 1.250,50");
    expect(formatearCOP("45000.05")).toBe("$ 45.000,05");
    expect(formatearCOP(-1250.75)).toBe("−$ 1.250,75");
    expect(formatearCOP(0.1 + 0.2 - 0.3)).toBe("$ 0");
    expect(formatearCOP(-0.001)).toBe("$ 0");
    expect(formatearCOP(33333.333, { entero: true })).toBe("$ 33.333");
  });

  it("formatea COP sin decimales y con punto de miles", () => {
    expect(formatearCOP(1250000)).toBe("$ 1.250.000");
    expect(formatearCOP("2948500.00")).toBe("$ 2.948.500");
    expect(formatearCOP(0)).toBe("$ 0");
  });

  it("muestra signos", () => {
    expect(formatearCOP(-48500)).toBe("−$ 48.500");
    expect(formatearCOP(300000, { signo: true })).toBe("+ $ 300.000");
  });

  it("opera en centavos enteros sin errores de coma flotante", () => {
    const total = sumar(aCentavos(0.1), aCentavos(0.2));
    expect(total).toBe(30);
    expect(aPesos(total)).toBe(0.3);
    expect(aPesos(sumar(aCentavos("2900000.00"), aCentavos(48500)))).toBe(2948500);
  });

  it("interpreta montos escritos por el usuario", () => {
    expect(parsearMontoCOP("1.250.000")).toBe(1250000);
    expect(parsearMontoCOP("$ 45.000")).toBe(45000);
    expect(parsearMontoCOP("1250000,50")).toBe(1250000.5);
    expect(parsearMontoCOP("")).toBeNull();
    expect(parsearMontoCOP("abc")).toBeNull();
  });

  it.each([
    ["1.250,50", 1250.5],
    ["1250,5", 1250.5],
    ["1250.50", 1250.5],
    ["1250.5", 1250.5],
    ["1,250.50", 1250.5],
    ["1.250.000,75", 1250000.75],
    ["1,250,000.75", 1250000.75],
    ["$ 45.000", 45000],
    ["45,000", 45000],
    ["45.", 45],
    ["45,", 45],
    ["0,5", 0.5],
    [",5", 0.5],
    ["0,125", 0.13],
    ["10,999", 10999],
    ["1250,505", 1250.51],
    ["-1.250,50", -1250.5],
    ["1.250", 1250],
  ])("acepta coma o punto como decimal: %s", (texto, esperado) => {
    expect(parsearMontoCOP(texto)).toBe(esperado);
  });

  it("el campo conserva los centavos al salir y al volver a entrar", () => {
    for (const v of [1250.5, 45000, 1250000.75, 0.05, 1.5, 999999999.99]) {
      expect(parsearMontoCOP(montoParaCampo(v))).toBe(v);
      expect(parsearMontoCOP(montoParaCampo(v, true))).toBe(v);
    }
    expect(montoParaCampo(1250.5)).toBe("1.250,50");
    expect(montoParaCampo(45000, true)).toBe("45000");
    expect(montoParaCampo(null)).toBe("");
  });

  it("rechaza montos inválidos", () => {
    expect(() => aCentavos("abc")).toThrow(/inválido/);
  });
});

describe("dólares", () => {
  it("muestra siempre dos decimales y el signo", () => {
    expect([formatearUSD(1250.5), formatearUSD("20"), formatearUSD(-3.25)]).toEqual([
      "US$ 1.250,50",
      "US$ 20,00",
      "−US$ 3,25",
    ]);
    expect([formatearMoneda(1000, "COP"), formatearMoneda(1000, "USD")]).toEqual(["$ 1.000", "US$ 1.000,00"]);
  });

  it("convierte a pesos sin errores de coma flotante", () => {
    expect(dolaresAPesos(19.99, 3419.64)).toBe(68358.6);
    expect(dolaresAPesos(0.01, 4000.5)).toBe(40.01); // 40,005: la mitad sube, como en Postgres
    expect(dolaresAPesos(-0.01, 4000.5)).toBe(-40.01);
    expect(dolaresAPesos(999_999.99, 9999.99)).toBe(9999989900);
  });
});
