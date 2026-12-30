import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  cuentasClaras,
  type GastoParche,
  type Integrante,
  type PagoParche,
  porResponderParche,
  puedeRegistrarPago,
  quedaConfirmado,
  repartir,
  textoEvento,
  totalesPorPersona,
} from "./parche";

const persona = (id: string, extra: Partial<Integrante> = {}): Integrante => ({
  id,
  nombre: id,
  invitado: false,
  activo: true,
  creador: false,
  amigo_id: null,
  neto: 0,
  neto_pendiente: 0,
  ...extra,
});
const gasto = (pagador: string, partes: Record<string, number>, extra: Partial<GastoParche> = {}): GastoParche => ({
  id: "g",
  concepto: "Cena",
  monto: Object.values(partes).reduce((a, b) => a + Math.round(b * 100), 0) / 100,
  fecha: "2026-12-01",
  pagador,
  registrado_por: "Ana",
  anulado: false,
  mi_conta: null,
  partes: Object.entries(partes).map(([integrante, monto]) => ({ integrante, monto })),
  ...extra,
});
const pago = (extra: Partial<PagoParche>): PagoParche => ({
  id: "p",
  de: "ana",
  a: "luis",
  monto: 1,
  fecha: "2026-12-01",
  estado: "pendiente",
  puedo_confirmar: false,
  puedo_cancelar: false,
  mi_conta: null,
  ...extra,
});

describe("repartir", () => {
  it("siempre suma exacto y los centavos que sobran van a los primeros", () => {
    expect(repartir(10000, 3)).toEqual([3334, 3333, 3333]);
    for (let total = 1; total < 400; total += 7)
      for (let n = 1; n <= 9; n++) expect(repartir(total, n).reduce((a, b) => a + b)).toBe(total);
  });
});

describe("cuentas claras", () => {
  it("si Ana debe a Luis y Luis a Eva lo mismo, Ana paga a Eva", () => {
    expect(
      cuentasClaras([
        { id: "ana", neto: -50 },
        { id: "luis", neto: 0 },
        { id: "eva", neto: 50 },
      ]),
    ).toEqual([{ de: "ana", a: "eva", monto: 50 }]);
  });

  it("empareja primero lo que se cancela exacto", () => {
    const r = cuentasClaras([
      { id: "a", neto: -30 },
      { id: "b", neto: -70 },
      { id: "c", neto: 70 },
      { id: "d", neto: 30 },
    ]);
    expect(r).toHaveLength(2);
  });

  it("deja a todos en cero, sin perder centavos, con menos pagos que personas", () => {
    let semilla = 7;
    const azar = (n: number) => (semilla = (semilla * 48271) % 2147483647) % n;
    for (let caso = 0; caso < 200; caso++) {
      const centavos = Array.from({ length: 2 + azar(8) }, () => azar(100000) - 50000);
      centavos.push(-centavos.reduce((a, b) => a + b, 0));
      const saldo = new Map(centavos.map((c, i) => [String(i), c]));
      const pagos = cuentasClaras(centavos.map((c, i) => ({ id: String(i), neto: c / 100 })));
      for (const p of pagos) {
        expect(p.monto).toBeGreaterThan(0);
        saldo.set(p.de, saldo.get(p.de)! + Math.round(p.monto * 100));
        saldo.set(p.a, saldo.get(p.a)! - Math.round(p.monto * 100));
      }
      expect([...saldo.values()].every((v) => v === 0)).toBe(true);
      expect(pagos.length).toBeLessThan(centavos.length);
    }
  });
});

it("totales por persona ignoran lo anulado y no pierden decimales", () => {
  const r = totalesPorPersona({
    integrantes: [persona("ana"), persona("luis")],
    gastos: [
      gasto("ana", { ana: 0.1, luis: 0.2 }),
      gasto("ana", { ana: 0.2 }),
      gasto("luis", { ana: 900 }, { anulado: true }),
    ],
  });
  expect(r.map((x) => [x.puso, x.parte])).toEqual([
    [0.5, 0.3],
    [0, 0.2],
  ]);
});

it("registra un pago quien paga, quien recibe o quien creó el parche por alguien sin acceso", () => {
  const integrantes = [persona("ana"), persona("luis"), persona("leo", { activo: false }), persona("eva")];
  const como = (yo: string, soy_creador = false) => ({ yo, soy_creador, integrantes });
  expect(puedeRegistrarPago(como("ana"), "ana", "luis")).toBe(true);
  expect(puedeRegistrarPago(como("eva", true), "ana", "luis")).toBe(false);
  expect(puedeRegistrarPago(como("eva", true), "leo", "luis")).toBe(true);
  expect(puedeRegistrarPago(como("eva"), "leo", "luis")).toBe(false);
  expect(quedaConfirmado(como("luis"), "luis")).toBe(true);
  expect(quedaConfirmado(como("eva", true), "leo")).toBe(true);
  expect(quedaConfirmado(como("ana"), "luis")).toBe(false);
});

it("por responder pide primero la cuenta de mis gastos", () => {
  const r = porResponderParche({
    gastos: [
      gasto("ana", { ana: 1 }, { mi_conta: "pendiente" }),
      gasto("ana", { ana: 1 }, { mi_conta: "pendiente", anulado: true }),
    ],
    pagos: [
      pago({ puedo_confirmar: true }),
      pago({ mi_conta: "pendiente", estado: "confirmado" }),
      pago({ mi_conta: "pendiente" }),
    ],
  });
  expect(r.map((x) => x.tipo)).toEqual(["gasto", "pago_hecho", "confirmar"]);
});

it("la auditoría tiene texto para todo lo que anota la base", () => {
  const sql = readFileSync("supabase/migrations/20261230000500_el_parche.sql", "utf8");
  const tipos = [...sql.matchAll(/compartido\.anotar\([\w.]+, ([^;]*?)(?:, jsonb|\);)/g)].flatMap((m) =>
    [...m[1].matchAll(/'(\w+)'/g)].map((x) => x[1]),
  );
  expect(new Set(tipos).size).toBe(12);
  const datos = { nombre: "Leo", concepto: "Cena", monto: 1000, de: "Ana", a: "Luis" };
  for (const tipo of tipos) expect(textoEvento({ tipo, datos })).not.toBe(tipo);
  expect(textoEvento({ tipo: "gasto_anulado", datos })).toBe("anuló “Cena” por $ 1.000, que pagó Ana");
});
