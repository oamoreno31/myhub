import "server-only";
import { z } from "zod";

const serverSchema = z.object({
  APP_TIMEZONE: z.string().default("America/Bogota"),
  /** Solo para rutas de cron y la administración de usuarios. */
  SUPABASE_SECRET_KEY: z.string().optional(),
  CRON_SECRET: z.string().optional(),
  /** Recordatorios y enlaces de contraseña. Sin llave no se envía ningún correo. */
  RESEND_API_KEY: z.string().optional(),
  RESEND_API_URL: z.url().default("https://api.resend.com"),
  /** TRM oficial (datos abiertos). Solo se cambia en pruebas. */
  TRM_API_URL: z.url().default("https://www.datos.gov.co/resource/32sa-8pi3.json"),
  EMAIL_FROM: z.string().default("Plata Clara <onboarding@resend.dev>"),
  /** Llave privada de las notificaciones push (VAPID). Sin ella no se ofrecen ni se envían. */
  VAPID_PRIVATE_KEY: z.string().optional(),
  /** URL pública de la app para los enlaces del correo (en Vercel se deduce sola). */
  APP_URL: z.url().optional(),
});

export type ServerEnv = z.infer<typeof serverSchema>;

let cache: ServerEnv | null = null;

export function serverEnv(): ServerEnv {
  cache ??= serverSchema.parse({
    APP_TIMEZONE: process.env.APP_TIMEZONE || undefined,
    SUPABASE_SECRET_KEY: process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY,
    CRON_SECRET: process.env.CRON_SECRET,
    RESEND_API_KEY: process.env.RESEND_API_KEY || undefined,
    RESEND_API_URL: process.env.RESEND_API_URL || undefined,
    TRM_API_URL: process.env.TRM_API_URL || undefined,
    VAPID_PRIVATE_KEY: process.env.VAPID_PRIVATE_KEY?.trim() || undefined,
    EMAIL_FROM: process.env.EMAIL_FROM || undefined,
    APP_URL:
      process.env.APP_URL ||
      (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : undefined),
  });
  return cache;
}
