"use server";

import { revalidatePath } from "next/cache";
import { type EstadoAccion, exito, falla } from "@/lib/acciones";
import { avisarDespues } from "@/lib/avisos";
import { formatearCOP } from "@/lib/domain/dinero";
import { createClient } from "@/lib/supabase/server";
import {
  amistadSchema,
  deudaCompartidaSchema,
  erroresPorCampo,
  pagoCompartidoSchema,
  respuestaDeudaSchema,
  respuestaPagoSchema,
  uuid,
} from "@/lib/validaciones";

/*
 * Amigos y deudas compartidas (F9.3). Las reglas (quién puede qué, plazos y contabilidad) las exige la
 * base en cada función; aquí solo se valida la forma y se traducen los mensajes.
 */

type Rpc = (supabase: Awaited<ReturnType<typeof createClient>>) => PromiseLike<{
  data: unknown;
  error: { code: string; message: string } | null;
}>;

async function ejecutar(rpc: Rpc, mensaje: string | ((data: unknown) => string)): Promise<EstadoAccion> {
  const { data, error } = await rpc(await createClient());
  if (error) return falla(error);
  avisarDespues();
  revalidatePath("/", "layout");
  return exito(typeof mensaje === "string" ? mensaje : mensaje(data));
}

const invalido = (error: Parameters<typeof erroresPorCampo>[0]): EstadoAccion => ({
  ok: false,
  error: "Revisa los campos marcados.",
  errores: erroresPorCampo(error),
});

const esId = (id: unknown): id is string => uuid.safeParse(id).success;
const DESCONOCIDO = "No se encontró el registro.";

// ── Amigos ───────────────────────────────────────────────────────────────

/** El mensaje es el mismo tenga o no cuenta ese correo. */
export async function solicitarAmistad(_prev: EstadoAccion, formData: FormData): Promise<EstadoAccion> {
  const parsed = amistadSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return invalido(parsed.error);
  const { email, nombre } = parsed.data;
  return ejecutar(
    (s) => s.rpc("solicitar_amistad", { p_email: email, p_nombre: nombre ?? undefined }),
    "Solicitud enviada. Verás a esa persona en tu lista cuando la acepte.",
  );
}

export async function responderAmistad(id: string, aceptar: boolean): Promise<EstadoAccion> {
  if (!esId(id)) return falla(DESCONOCIDO);
  return ejecutar(
    (s) => s.rpc("responder_amistad", { p_id: id, p_aceptar: aceptar === true }),
    aceptar ? "Ya son amigos. Pueden registrar deudas entre ustedes." : "Solicitud rechazada.",
  );
}

export async function quitarAmistad(id: string): Promise<EstadoAccion> {
  if (!esId(id)) return falla(DESCONOCIDO);
  return ejecutar((s) => s.rpc("quitar_amistad", { p_id: id }), "Listo, se quitó de tu lista.");
}

// ── Deudas ───────────────────────────────────────────────────────────────

export async function crearDeudaCompartida(_prev: EstadoAccion, formData: FormData): Promise<EstadoAccion> {
  const parsed = deudaCompartidaSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return invalido(parsed.error);
  const d = parsed.data;
  return ejecutar(
    (s) =>
      s.rpc("crear_deuda_compartida", {
        p_amigo: d.amigo_id,
        p_yo_preste: d.sentido === "preste",
        p_monto: d.monto,
        p_fecha: d.fecha,
        p_fecha_esperada: d.fecha_esperada ?? undefined,
        p_nota: d.nota ?? undefined,
        p_cuenta: d.cuenta_id ?? undefined,
      }),
    "Deuda enviada. Se contabiliza cuando la otra persona la acepte (tiene 2 días).",
  );
}

export async function aceptarDeudaCompartida(_prev: EstadoAccion, formData: FormData): Promise<EstadoAccion> {
  const parsed = respuestaDeudaSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return invalido(parsed.error);
  const { id, cuenta_id } = parsed.data;
  return ejecutar(
    (s) => s.rpc("responder_deuda_compartida", { p_id: id, p_aceptar: true, p_cuenta: cuenta_id ?? undefined }),
    "Deuda aceptada. Ya cuenta para los dos.",
  );
}

export async function rechazarDeudaCompartida(id: string): Promise<EstadoAccion> {
  if (!esId(id)) return falla(DESCONOCIDO);
  return ejecutar(
    (s) => s.rpc("responder_deuda_compartida", { p_id: id, p_aceptar: false }),
    "Deuda rechazada. No se contabilizó nada.",
  );
}

export async function cancelarDeudaCompartida(id: string): Promise<EstadoAccion> {
  if (!esId(id)) return falla(DESCONOCIDO);
  return ejecutar((s) => s.rpc("cancelar_deuda_compartida", { p_id: id }), "Deuda cancelada.");
}

/** Con `anular` en false se retira o se niega la petición de anularla. */
export async function anularDeudaCompartida(id: string, anular: boolean): Promise<EstadoAccion> {
  if (!esId(id)) return falla(DESCONOCIDO);
  return ejecutar(
    (s) => s.rpc("anular_deuda_compartida", { p_id: id, p_anular: anular === true }),
    (anulada) =>
      !anular
        ? "La deuda sigue vigente."
        : anulada
          ? "Deuda anulada. Se quitó de las cuentas de ambos."
          : "Petición enviada. Se anula cuando la otra persona confirme.",
  );
}

// ── Pagos ────────────────────────────────────────────────────────────────

export async function registrarPagoCompartido(_prev: EstadoAccion, formData: FormData): Promise<EstadoAccion> {
  const parsed = pagoCompartidoSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return invalido(parsed.error);
  const p = parsed.data;
  return ejecutar(
    (s) =>
      s.rpc("registrar_pago_compartido", {
        p_deuda: p.deuda_id,
        p_monto: p.monto,
        p_fecha: p.fecha,
        p_cuenta: p.cuenta_id,
        p_nota: p.nota ?? undefined,
      }),
    `Pago de ${formatearCOP(p.monto)} enviado. Se contabiliza cuando la otra persona lo confirme.`,
  );
}

export async function confirmarPagoCompartido(_prev: EstadoAccion, formData: FormData): Promise<EstadoAccion> {
  const parsed = respuestaPagoSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return invalido(parsed.error);
  const { id, cuenta_id } = parsed.data;
  return ejecutar(
    (s) => s.rpc("responder_pago_compartido", { p_id: id, p_confirmar: true, p_cuenta: cuenta_id }),
    "Pago confirmado. El saldo ya bajó para los dos.",
  );
}

export async function rechazarPagoCompartido(id: string): Promise<EstadoAccion> {
  if (!esId(id)) return falla(DESCONOCIDO);
  return ejecutar(
    (s) => s.rpc("responder_pago_compartido", { p_id: id, p_confirmar: false }),
    "Pago rechazado. El saldo no cambió.",
  );
}

export async function cancelarPagoCompartido(id: string): Promise<EstadoAccion> {
  if (!esId(id)) return falla(DESCONOCIDO);
  return ejecutar((s) => s.rpc("cancelar_pago_compartido", { p_id: id }), "Pago cancelado.");
}
