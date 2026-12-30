/** Avisos en el service worker (public/sw.js), que es JavaScript suelto: se carga con un entorno simulado. */
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { beforeEach, describe, expect, it, vi } from "vitest";

type Oyente = (e: Record<string, unknown>) => void;
const ORIGEN = "https://ejemplo.test";
let oyentes: Record<string, Oyente>;
const mostrar = vi.fn(async () => {});
const abrir = vi.fn(async () => {});
let ventanas: { focus: () => Promise<void>; navigate: (u: string) => Promise<void> }[];

beforeEach(() => {
  oyentes = {};
  ventanas = [];
  vi.clearAllMocks();
  const self = {
    addEventListener: (t: string, f: Oyente) => (oyentes[t] = f),
    location: { origin: ORIGEN },
    registration: { showNotification: mostrar },
    clients: { matchAll: async () => ventanas, openWindow: abrir },
  };
  vm.runInNewContext(readFileSync("public/sw.js", "utf8"), { self, caches: {}, URL, Promise });
});

async function lanzar(tipo: string, e: Record<string, unknown>) {
  let espera: unknown;
  oyentes[tipo]({ ...e, waitUntil: (p: unknown) => (espera = p) });
  await espera;
}
const tocar = (url?: string) => lanzar("notificationclick", { notification: { close: () => {}, data: { url } } });

describe("service worker", () => {
  it("muestra el aviso, y uno genérico si llega vacío o dañado", async () => {
    await lanzar("push", { data: { json: () => ({ titulo: "Hoy vence 1 pago", url: "/mes", etiqueta: "v" }) } });
    expect(mostrar).toHaveBeenLastCalledWith(
      "Hoy vence 1 pago",
      expect.objectContaining({ tag: "v", data: { url: "/mes" } }),
    );
    await lanzar("push", { data: null });
    expect(mostrar).toHaveBeenLastCalledWith("Plata Clara", expect.anything());
    await lanzar("push", { data: { json: () => JSON.parse("{") } });
    expect(mostrar).toHaveBeenCalledTimes(3);
  });

  it("al tocarlo usa la ventana abierta o abre la app", async () => {
    await tocar("/mes");
    expect(abrir).toHaveBeenCalledWith(`${ORIGEN}/mes`);
    const navigate = vi.fn(async () => {});
    ventanas = [{ focus: async () => {}, navigate }];
    await tocar("/mes");
    expect(navigate).toHaveBeenCalledWith(`${ORIGEN}/mes`);
    expect(abrir).toHaveBeenCalledTimes(1);
  });

  it("nunca abre otro sitio", async () => {
    await tocar("https://malo.co/x");
    expect(abrir).not.toHaveBeenCalled();
  });
});
