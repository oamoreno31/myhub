import { describe, expect, it } from "vitest";
import { medirTeclado } from "./teclado";

const base = { altoVisible: 800, desplazamiento: 0, altoVentana: 800, altoMaximo: 800, escribiendo: true, zoom: 1 };

describe("medirTeclado", () => {
  it("sin teclado no cambia nada (ni por la barra del navegador, el zoom o un cambio de alto sin escribir)", () => {
    expect(medirTeclado(base)).toBeNull();
    expect(medirTeclado({ ...base, altoVisible: 740 })).toBeNull();
    expect(medirTeclado({ ...base, altoVisible: 400, zoom: 2 })).toBeNull();
    expect(medirTeclado({ ...base, altoVisible: 460, escribiendo: false })).toBeNull();
  });

  it("iPhone: la ventana no se encoge, el teclado tapa la parte de abajo", () => {
    expect(medirTeclado({ ...base, altoVisible: 460 })).toEqual({ alto: 460, tapado: 340, centro: 230 });
    expect(medirTeclado({ ...base, altoVisible: 460, desplazamiento: 100 })).toEqual({
      alto: 460,
      tapado: 240,
      centro: 330,
    });
  });

  it("Android: la ventana ya se encogió, no hay nada tapado", () => {
    expect(medirTeclado({ ...base, altoVisible: 460, altoVentana: 460 })).toEqual({
      alto: 460,
      tapado: 0,
      centro: 230,
    });
  });
});
