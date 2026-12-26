import { describe, expect, it } from "vitest";
import { armarCorreoRecordatorio, esDomingo, respaldosParaBorrar } from "./recordatorios";

describe("correo de recordatorios", () => {
  const obligaciones = [
    { nombre: "Internet <Claro>", vence: "2026-09-28", pendiente: 95000, esperado: 95000, tarjeta: false },
    { nombre: "Pago Visa", vence: "2026-09-30", pendiente: 240000, esperado: 240000, tarjeta: true },
    { nombre: "Agua", vence: "2026-10-02", pendiente: 0, esperado: 0, tarjeta: false },
  ];

  it("solo incluye lo que vence hoy, con su total", () => {
    const c = armarCorreoRecordatorio({ obligaciones, hoy: "2026-09-30", urlApp: "https://plata.example.com" })!;
    expect(c.asunto).toBe("Plata Clara: hoy vence Pago Visa · $ 240.000");
    expect(c.html).toContain("(pago mínimo)");
    expect(c.html).toContain("https://plata.example.com/mes");
    expect(c.html).not.toContain("Internet");
    expect(c.texto).not.toContain("Agua");
  });

  it("varios pagos el mismo día: cuenta, suma con centavos y escapa los nombres", () => {
    const c = armarCorreoRecordatorio({
      obligaciones: [
        { ...obligaciones[0], pendiente: 95000.1 },
        { ...obligaciones[0], nombre: "Agua", pendiente: 40000.2 },
      ],
      hoy: "2026-09-28",
      urlApp: null,
    })!;
    expect(c.asunto).toBe("Plata Clara: hoy vencen 2 pagos · $ 135.000,30");
    expect(c.html).toContain("Internet &lt;Claro&gt;");
    expect(c.html).not.toContain("<a href");
  });

  it("si nada vence hoy no hay correo; sin monto lo dice", () => {
    expect(armarCorreoRecordatorio({ obligaciones, hoy: "2026-09-29", urlApp: null })).toBeNull();
    const c = armarCorreoRecordatorio({ obligaciones, hoy: "2026-10-02", urlApp: null })!;
    expect(c.asunto).toBe("Plata Clara: hoy vence Agua · monto por definir");
  });
});

describe("respaldos semanales", () => {
  it("retención de 8 semanas y detección de domingo", () => {
    expect(
      respaldosParaBorrar(["2026-07-26.json", "2026-08-09.json", "otro.txt", "2026-09-27.json"], "2026-10-04"),
    ).toEqual(["2026-07-26.json"]);
    expect(esDomingo("2026-10-04")).toBe(true);
    expect(esDomingo("2026-09-30")).toBe(false);
  });
});
