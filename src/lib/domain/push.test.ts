import { describe, expect, it } from "vitest";
import { AVISO_PRUEBA, avisoVencimientos, esEndpointPush, nombreDispositivo } from "./push";

describe("avisoVencimientos", () => {
  it("dice cuántos pagos vencen, sin montos", () => {
    expect(avisoVencimientos(0)).toBeNull();
    expect(avisoVencimientos(1)?.titulo).toBe("Hoy vence 1 pago");
    expect(avisoVencimientos(3)?.titulo).toBe("Hoy vencen 3 pagos");
    for (const a of [avisoVencimientos(3)!, AVISO_PRUEBA]) expect(`${a.titulo} ${a.cuerpo}`).not.toContain("$");
  });
});

describe("esEndpointPush", () => {
  it("acepta los servicios de cada navegador", () => {
    for (const u of [
      "https://fcm.googleapis.com/fcm/send/abc",
      "https://updates.push.services.mozilla.com/wpush/v2/abc",
      "https://web.push.apple.com/abc",
      "https://wns2-bl2p.notify.windows.com/w/?token=abc",
    ])
      expect(esEndpointPush(u), u).toBe(true);
  });
  it("rechaza cualquier otra dirección", () => {
    for (const u of [
      "http://fcm.googleapis.com/x",
      "https://localhost/x",
      "https://169.254.169.254/latest",
      "https://fcm.googleapis.com.malo.co/x",
      "https://malo.co/fcm.googleapis.com/",
      "https://fcm.googleapis.com@malo.co/x",
      "https://malopush.apple.com/x",
      `https://web.push.apple.com/${"a".repeat(1000)}`,
    ])
      expect(esEndpointPush(u), u).toBe(false);
  });
});

describe("nombreDispositivo", () => {
  it("reconoce los más comunes", () => {
    const iphone = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148";
    const android = "Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/140.0 Mobile Safari/537.36";
    const edge = "Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/140.0 Safari/537.36 Edg/140.0";
    const mac = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15";
    expect(nombreDispositivo(iphone)).toBe("iPhone · Safari");
    expect(nombreDispositivo(android)).toBe("Android · Chrome");
    expect(nombreDispositivo(edge)).toBe("Windows · Edge");
    expect(nombreDispositivo(mac)).toBe("Mac · Safari");
    expect(nombreDispositivo(mac, true)).toBe("iPad · Safari");
    expect(nombreDispositivo("otro")).toBe("Dispositivo");
  });
});
