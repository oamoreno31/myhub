import "server-only";
import { createECDH } from "node:crypto";
import webpush from "web-push";
import { type AvisoPush, type DispositivoPush, esEndpointPush } from "@/lib/domain/push";
import { serverEnv } from "@/lib/env.server";

/** `vencido`: el navegador anuló el permiso o la app se desinstaló; el dispositivo debe borrarse. */
export type ResultadoPush = { ok: true } | { ok: false; vencido: boolean; error: string };

type Llaves = { publica: string; privada: string };

/** Solo se configura la llave privada: la pública se calcula a partir de ella. */
function llaves(): Llaves | null {
  const { VAPID_PRIVATE_KEY: privada } = serverEnv();
  if (!privada) return null;
  try {
    const bytes = Buffer.from(privada, "base64url");
    if (bytes.length !== 32) return null;
    const ec = createECDH("prime256v1");
    ec.setPrivateKey(bytes);
    return { privada: bytes.toString("base64url"), publica: ec.getPublicKey("base64url") };
  } catch {
    return null;
  }
}

/** Llave pública que necesita el navegador; null si las notificaciones no están configuradas. */
export const llavePublicaPush = () => llaves()?.publica ?? null;

export async function enviarPush(d: DispositivoPush, aviso: AvisoPush): Promise<ResultadoPush> {
  const ll = llaves();
  if (!ll) return { ok: false, vencido: false, error: "Notificaciones desactivadas (falta VAPID_PRIVATE_KEY)" };
  if (!esEndpointPush(d.endpoint)) return { ok: false, vencido: false, error: "Dirección de envío no permitida" };
  try {
    await webpush.sendNotification(
      { endpoint: d.endpoint, keys: { p256dh: d.p256dh, auth: d.auth } },
      JSON.stringify(aviso),
      {
        vapidDetails: {
          subject: serverEnv().APP_URL ?? "https://plataclara.devtopiaws.com",
          publicKey: ll.publica,
          privateKey: ll.privada,
        },
        // Si el celular está apagado, el aviso se entrega ese mismo día o no se entrega.
        TTL: 12 * 60 * 60,
        urgency: "high",
        timeout: 10_000,
      },
    );
    return { ok: true };
  } catch (e) {
    const codigo = (e as { statusCode?: number }).statusCode;
    if (codigo === 404 || codigo === 410)
      return { ok: false, vencido: true, error: "El dispositivo ya no recibe avisos" };
    return { ok: false, vencido: false, error: codigo ? `HTTP ${codigo}` : "Sin respuesta del servicio de avisos" };
  }
}
