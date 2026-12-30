import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  type Amistad,
  armarCorreoAviso,
  avisoCompartido,
  type DeudaCompartida,
  disponibleParaPagar,
  netoConAmigo,
  type PagoCompartido,
  porResponder,
  situacionDeuda,
  tiempoRestante,
  TIPOS_AVISO,
} from "./compartidas";

const pago = (p: Partial<PagoCompartido> = {}): PagoCompartido => ({
  id: "p",
  monto: 100,
  fecha: "2026-12-01",
  nota: null,
  estado: "pendiente",
  vence_en: "2026-12-03T00:00:00Z",
  registrado_por_mi: false,
  ...p,
});
const deuda = (d: Partial<DeudaCompartida> = {}): DeudaCompartida => ({
  id: "d",
  amigo_id: "beto",
  amigo: "Beto",
  me_deben: true,
  creada_por_mi: false,
  monto: 1000,
  saldo: 1000,
  fecha: "2026-12-01",
  fecha_esperada: null,
  nota: null,
  estado: "aceptada",
  vence_en: "2026-12-03T00:00:00Z",
  anulacion: null,
  registro_id: null,
  pagos: [],
  ...d,
});
const amistad = (a: Partial<Amistad> = {}): Amistad => ({
  id: "a",
  estado: "pendiente",
  enviada: false,
  amigo_id: null,
  nombre: "Eva",
  email: "eva@example.com",
  ...a,
});

describe("deudas compartidas", () => {
  it("distingue quién debe responder y qué sigue abierto", () => {
    expect(situacionDeuda(deuda({ estado: "pendiente" })).etiqueta).toBe("Por aceptar");
    expect(situacionDeuda(deuda({ estado: "pendiente", creada_por_mi: true })).etiqueta).toBe("Esperando respuesta");
    expect(situacionDeuda(deuda({ saldo: 0 }))).toMatchObject({ etiqueta: "Saldada", abierta: false });
    expect(situacionDeuda(deuda({ estado: "vencida" })).abierta).toBe(false);
  });

  it("lo que se puede pagar descuenta lo que espera confirmación, sin errores de decimales", () => {
    const pagos = [pago({ monto: 0.1 }), pago({ monto: 0.2 }), pago({ monto: 50, estado: "rechazado" })];
    expect(disponibleParaPagar(deuda({ saldo: 1, pagos }))).toBe(0.7);
    expect(disponibleParaPagar(deuda({ saldo: 0.2, pagos }))).toBe(0);
  });

  it("el neto con un amigo cruza ambos sentidos y solo cuenta lo aceptado", () => {
    const lista = [
      deuda({ saldo: 300 }),
      deuda({ saldo: 500, me_deben: false }),
      deuda({ saldo: 900, estado: "pendiente" }),
      deuda({ saldo: 900, amigo_id: "otro" }),
    ];
    expect(netoConAmigo(lista, "beto")).toBe(-200);
  });

  it("por responder trae solo lo que espera por mí, primero lo que vence antes", () => {
    const lista = [
      deuda({ id: "nueva", estado: "pendiente", vence_en: "2026-12-05T00:00:00Z" }),
      deuda({ id: "mia", estado: "pendiente", creada_por_mi: true }),
      deuda({ id: "vieja", pagos: [pago({ id: "urgente" }), pago({ registrado_por_mi: true })] }),
      deuda({ id: "anular", anulacion: "suya" }),
      deuda({ id: "anular-mia", anulacion: "mia" }),
    ];
    const r = porResponder([amistad(), amistad({ enviada: true }), amistad({ estado: "aceptada" })], lista);
    expect(r.map((x) => `${x.tipo}:${x.id}`)).toEqual(["pago:urgente", "deuda:nueva", "amistad:a", "anulacion:anular"]);
  });

  it("dice cuánto queda para responder", () => {
    const ahora = Date.parse("2026-12-01T00:00:00Z");
    expect(tiempoRestante("2026-12-03T00:00:00Z", ahora)).toBe("Quedan 2 días");
    expect(tiempoRestante("2026-12-02T10:00:00Z", ahora)).toBe("Queda más de 1 día");
    expect(tiempoRestante("2026-12-01T05:30:00Z", ahora)).toBe("Quedan 5 horas");
    expect(tiempoRestante("2026-12-01T01:30:00Z", ahora)).toBe("Queda 1 hora");
    expect(tiempoRestante("2026-12-01T00:10:00Z", ahora)).toBe("Queda menos de 1 hora");
  });
});

describe("avisos", () => {
  it("cubre todos los tipos que genera la base", () => {
    const sql = readFileSync("supabase/migrations/20261230000500_el_parche.sql", "utf8");
    const bloque = sql.slice(sql.indexOf("tipo in ("), sql.indexOf("-- Protección de los registros"));
    const enSql = [...bloque.matchAll(/'(\w+)'/g)].map((m) => m[1]);
    expect([...TIPOS_AVISO].sort()).toEqual(enSql.sort());
    expect(avisoCompartido("otro")).toBeNull();
  });

  it("el correo enlaza a la app y no lleva montos", () => {
    const correo = armarCorreoAviso(avisoCompartido("deuda_por_aceptar")!, "https://app.example.com");
    expect(correo.html).toContain("https://app.example.com/amigos");
    expect(correo.texto).not.toContain("$");
  });
});
