import { describe, expect, it } from "vitest";
import { esDelDia, leerTRM, trmParaFecha } from "./trm";

const RESPUESTA = [
  {
    valor: "3419.64",
    unidad: "COP",
    vigenciadesde: "2026-12-30T00:00:00.000",
    vigenciahasta: "2026-12-30T00:00:00.000",
  },
  {
    valor: "3386.6",
    unidad: "COP",
    vigenciadesde: "2026-12-25T00:00:00.000",
    vigenciahasta: "2026-12-28T00:00:00.000",
  },
];

describe("TRM", () => {
  it("lee la respuesta oficial y descarta lo que no sirve", () => {
    expect(leerTRM(RESPUESTA)).toEqual([
      { desde: "2026-12-30", hasta: "2026-12-30", valor: 3419.64 },
      { desde: "2026-12-25", hasta: "2026-12-28", valor: 3386.6 },
    ]);
    expect(leerTRM({ error: true })).toEqual([]);
    expect(leerTRM([null, {}, { ...RESPUESTA[0], valor: "x" }, { ...RESPUESTA[0], valor: "0" }])).toEqual([]);
    expect(leerTRM([{ ...RESPUESTA[0], vigenciahasta: "2026-12-01" }])).toEqual([]);
  });

  it("elige la vigente ese día o la última publicada antes", () => {
    const lista = leerTRM(RESPUESTA);
    const domingo = trmParaFecha(lista, "2026-12-27")!;
    expect([domingo.valor, esDelDia(domingo, "2026-12-27")]).toEqual([3386.6, true]);
    const futura = trmParaFecha(lista, "2027-01-15")!;
    expect([futura.valor, esDelDia(futura, "2027-01-15")]).toEqual([3419.64, false]);
    expect(trmParaFecha(lista, "2026-12-01")).toBeNull();
  });
});
