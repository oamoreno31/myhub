/**
 * Notificaciones push (docs/09 §3): textos y validación. El envío vive en lib/push.ts.
 * El texto se ve con el celular bloqueado: nunca lleva montos ni nombres.
 */
export type AvisoPush = {
  titulo: string;
  cuerpo: string;
  /** Ruta interna que se abre al tocar el aviso. */
  url: string;
  /** Un aviso con la misma etiqueta reemplaza al anterior. */
  etiqueta: string;
};

export type DispositivoPush = { id: string; endpoint: string; p256dh: string; auth: string };

/** Servicios de push de Chrome/Android, Firefox, Apple y Edge (espejo del check en SQL). */
const SERVICIOS =
  /^https:\/\/(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|([a-z0-9-]+\.)+push\.apple\.com|([a-z0-9-]+\.)+notify\.windows\.com)\//;

/** El servidor hará una petición a esta dirección: solo se aceptan servicios conocidos. */
export const esEndpointPush = (url: string) => url.length <= 1000 && SERVICIOS.test(url);

export function avisoVencimientos(vencen: number): AvisoPush | null {
  if (vencen <= 0) return null;
  return {
    titulo: vencen === 1 ? "Hoy vence 1 pago" : `Hoy vencen ${vencen} pagos`,
    cuerpo: "Toca para ver el mes y registrarlo.",
    url: "/mes",
    etiqueta: "vencimientos",
  };
}

export const AVISO_PRUEBA: AvisoPush = {
  titulo: "Las notificaciones funcionan",
  cuerpo: "Así te avisaremos los días en que venza algo.",
  url: "/configuracion?seccion=notificaciones",
  etiqueta: "prueba",
};

/** Nombre legible del dispositivo a partir del navegador ("iPhone · Safari"). */
export function nombreDispositivo(ua: string, tactil = false): string {
  const equipo = /iPhone/.test(ua)
    ? "iPhone"
    : /iPad/.test(ua) || (/Macintosh/.test(ua) && tactil)
      ? "iPad"
      : /Android/.test(ua)
        ? "Android"
        : /Windows/.test(ua)
          ? "Windows"
          : /Macintosh/.test(ua)
            ? "Mac"
            : "Dispositivo";
  const navegador = /Edg/.test(ua)
    ? "Edge"
    : /SamsungBrowser/.test(ua)
      ? "Samsung Internet"
      : /Firefox|FxiOS/.test(ua)
        ? "Firefox"
        : /Chrome|CriOS/.test(ua)
          ? "Chrome"
          : /Safari|AppleWebKit/.test(ua)
            ? "Safari"
            : null;
  return navegador ? `${equipo} · ${navegador}` : equipo;
}
