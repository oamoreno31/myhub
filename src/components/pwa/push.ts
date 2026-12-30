import { nombreDispositivo } from "@/lib/domain/push";

export type EstadoPush =
  { tipo: "cargando" | "no_soportado" | "falta_instalar" | "bloqueado" } | { tipo: "listo"; endpoint: string | null };

const base64url = (b: ArrayBuffer | null) =>
  b
    ? btoa(String.fromCharCode(...new Uint8Array(b)))
        .replace(/\+/g, "-")
        .replace(/\//g, "_")
        .replace(/=+$/, "")
    : "";

const aBytes = (s: string) =>
  Uint8Array.from(
    atob(
      s
        .replace(/-/g, "+")
        .replace(/_/g, "/")
        .padEnd(Math.ceil(s.length / 4) * 4, "="),
    ),
    (c) => c.charCodeAt(0),
  );

const soportado = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

async function suscripcionActual(): Promise<PushSubscription | null> {
  if (!soportado()) return null;
  const registro = await navigator.serviceWorker.getRegistration("/");
  return (await registro?.pushManager.getSubscription()) ?? null;
}

export async function leerEstadoPush(): Promise<EstadoPush> {
  if (!soportado()) {
    // En iPhone y iPad las notificaciones solo existen con la app abierta desde la pantalla de inicio.
    const nav = navigator as Navigator & { standalone?: boolean };
    const esApple = /iPhone|iPad/.test(nav.userAgent) || (/Macintosh/.test(nav.userAgent) && nav.maxTouchPoints > 1);
    return { tipo: esApple && !nav.standalone ? "falta_instalar" : "no_soportado" };
  }
  if (Notification.permission === "denied") return { tipo: "bloqueado" };
  return { tipo: "listo", endpoint: (await suscripcionActual())?.endpoint ?? null };
}

export type DatosDispositivo = { endpoint: string; p256dh: string; auth: string; nombre: string };

/** Pide permiso y suscribe el dispositivo. Debe llamarse al tocar un botón (lo exige iOS). Null si no se permite. */
export async function suscribir(llavePublica: string): Promise<DatosDispositivo | null> {
  if ((await Notification.requestPermission()) !== "granted") return null;
  await navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" });
  const registro = await navigator.serviceWorker.ready;
  let s = await registro.pushManager.getSubscription();
  // Una suscripción hecha con otra llave del servidor ya no sirve.
  if (s && base64url(s.options.applicationServerKey) !== llavePublica) {
    await s.unsubscribe();
    s = null;
  }
  s ??= await registro.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: aBytes(llavePublica) });
  return {
    endpoint: s.endpoint,
    p256dh: base64url(s.getKey("p256dh")),
    auth: base64url(s.getKey("auth")),
    nombre: nombreDispositivo(navigator.userAgent, navigator.maxTouchPoints > 1),
  };
}

/** Anula la suscripción en el navegador. Devuelve su dirección para borrarla también del servidor. */
export async function desuscribir(): Promise<string | null> {
  const s = await suscripcionActual();
  if (!s) return null;
  await s.unsubscribe();
  return s.endpoint;
}
