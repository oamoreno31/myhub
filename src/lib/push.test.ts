import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ env: {} as Record<string, string | undefined> }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/env.server", () => ({ serverEnv: () => m.env }));

import webpush from "web-push";
import { AVISO_PRUEBA } from "@/lib/domain/push";
import { enviarPush, llavePublicaPush } from "./push";

const servidor = webpush.generateVAPIDKeys();
const navegador = webpush.generateVAPIDKeys(); // mismo tipo de llave (P-256) que crea el navegador
const D = {
  id: "d",
  endpoint: "https://fcm.googleapis.com/fcm/send/abc",
  p256dh: navegador.publicKey,
  auth: Buffer.alloc(16, 7).toString("base64url"),
};
const enviar = vi.spyOn(webpush, "sendNotification");

beforeEach(() => {
  m.env = { VAPID_PRIVATE_KEY: servidor.privateKey, APP_URL: "https://ejemplo.test" };
  enviar.mockReset();
});

describe("push", () => {
  it("la llave pública sale de la privada", () => {
    expect(llavePublicaPush()).toBe(servidor.publicKey);
    m.env = {};
    expect(llavePublicaPush()).toBeNull();
    m.env = { VAPID_PRIVATE_KEY: "corta" };
    expect(llavePublicaPush()).toBeNull();
  });

  it("arma una petición firmada y cifrada que la librería acepta", async () => {
    enviar.mockResolvedValue({ statusCode: 201, body: "", headers: {} });
    expect(await enviarPush(D, AVISO_PRUEBA)).toEqual({ ok: true });
    const [suscripcion, texto, opciones] = enviar.mock.calls[0];
    const r = webpush.generateRequestDetails(suscripcion, String(texto), opciones);
    expect(r.headers.Authorization).toContain(servidor.publicKey);
    expect(String(r.body)).not.toContain(AVISO_PRUEBA.titulo);
  });

  it("distingue un dispositivo vencido de un fallo pasajero", async () => {
    for (const statusCode of [404, 410]) {
      enviar.mockRejectedValueOnce(Object.assign(new Error("x"), { statusCode }));
      expect(await enviarPush(D, AVISO_PRUEBA)).toMatchObject({ ok: false, vencido: true });
    }
    enviar.mockRejectedValueOnce(Object.assign(new Error("x"), { statusCode: 500 }));
    expect(await enviarPush(D, AVISO_PRUEBA)).toMatchObject({ ok: false, vencido: false });
  });

  it("no llama a direcciones desconocidas ni sin llave", async () => {
    expect((await enviarPush({ ...D, endpoint: "https://localhost/x" }, AVISO_PRUEBA)).ok).toBe(false);
    m.env = {};
    expect((await enviarPush(D, AVISO_PRUEBA)).ok).toBe(false);
    expect(enviar).not.toHaveBeenCalled();
  });
});
