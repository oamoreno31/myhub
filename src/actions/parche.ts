"use server";

import { type EstadoAccion, falla } from "@/lib/acciones";
import { DESCONOCIDO, ejecutar, esId, invalido } from "@/lib/compartido";
import {
  anularParcheSchema,
  cuentaParcheSchema,
  gastoParcheSchema,
  integranteSchema,
  pagoParcheSchema,
  parcheSchema,
} from "@/lib/validaciones";

/*
 * El parche (F9.4). Quién puede qué, los saldos y la contabilidad los exige la base en cada función;
 * aquí solo se valida la forma y se traducen los mensajes.
 */

export async function crearParche(_prev: EstadoAccion, formData: FormData): Promise<EstadoAccion> {
  const parsed = parcheSchema.safeParse({ ...Object.fromEntries(formData), amigos: formData.getAll("amigos") });
  if (!parsed.success) return invalido(parsed.error);
  const p = parsed.data;
  return ejecutar(
    (s) =>
      s.rpc("crear_parche", {
        p_nombre: p.nombre,
        p_inicio: p.fecha_inicio,
        p_fin: p.fecha_fin,
        p_amigos: p.amigos,
        p_invitados: p.invitados,
      }),
    "Parche creado. Ya pueden registrar gastos.",
  );
}

export async function agregarIntegrante(_prev: EstadoAccion, formData: FormData): Promise<EstadoAccion> {
  const parsed = integranteSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return invalido(parsed.error);
  const { parche_id, amigo_id, nombre } = parsed.data;
  return ejecutar(
    (s) =>
      s.rpc("agregar_integrante", {
        p_parche: parche_id,
        p_amigo: amigo_id ?? undefined,
        p_nombre: amigo_id ? undefined : (nombre ?? undefined),
      }),
    "Listo, ya está en el parche.",
  );
}

export async function quitarIntegrante(id: string): Promise<EstadoAccion> {
  if (!esId(id)) return falla(DESCONOCIDO);
  return ejecutar((s) => s.rpc("quitar_integrante", { p_id: id }), "Listo, ya no está en el parche.");
}

/** `conSaldos`: la persona ya vio que falta plata por saldar y confirmó. */
export async function cerrarParche(id: string, conSaldos: boolean): Promise<EstadoAccion> {
  if (!esId(id)) return falla(DESCONOCIDO);
  return ejecutar(
    (s) => s.rpc("cerrar_parche", { p_id: id, p_forzar: conSaldos === true }),
    "Parche cerrado. Queda guardado para consultarlo.",
  );
}

export async function registrarGastoParche(_prev: EstadoAccion, formData: FormData): Promise<EstadoAccion> {
  const parsed = gastoParcheSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return invalido(parsed.error);
  const g = parsed.data;
  return ejecutar(
    (s) =>
      s.rpc("registrar_gasto_parche", {
        p_parche: g.parche_id,
        p_concepto: g.concepto,
        p_monto: g.monto,
        p_fecha: g.fecha,
        p_pagador: g.pagador,
        p_partes: g.partes,
        p_conta: g.conta,
        p_cuenta: g.cuenta_id ?? undefined,
        p_categoria: g.categoria_id ?? undefined,
      }),
    "Gasto registrado.",
  );
}

export async function contabilizarGastoParche(_prev: EstadoAccion, formData: FormData): Promise<EstadoAccion> {
  const parsed = cuentaParcheSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return invalido(parsed.error);
  const { id, cuenta_id, categoria_id } = parsed.data;
  return ejecutar(
    (s) =>
      s.rpc("contabilizar_gasto_parche", {
        p_id: id,
        p_cuenta: cuenta_id ?? undefined,
        p_categoria: categoria_id ?? undefined,
      }),
    cuenta_id ? "Listo, ya quedó en tus cuentas." : "Listo. Tus cuentas no se movieron.",
  );
}

export async function anularGastoParche(_prev: EstadoAccion, formData: FormData): Promise<EstadoAccion> {
  const parsed = anularParcheSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return invalido(parsed.error);
  const { id, motivo } = parsed.data;
  return ejecutar((s) => s.rpc("anular_gasto_parche", { p_id: id, p_motivo: motivo }), "Gasto anulado.");
}

export async function registrarPagoParche(_prev: EstadoAccion, formData: FormData): Promise<EstadoAccion> {
  const parsed = pagoParcheSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return invalido(parsed.error);
  const p = parsed.data;
  return ejecutar(
    (s) =>
      s.rpc("registrar_pago_parche", {
        p_parche: p.parche_id,
        p_de: p.de,
        p_a: p.a,
        p_monto: p.monto,
        p_fecha: p.fecha,
        p_cuenta: p.cuenta_id ?? undefined,
        p_categoria: p.categoria_id ?? undefined,
      }),
    "Pago registrado.",
  );
}

export async function confirmarPagoParche(_prev: EstadoAccion, formData: FormData): Promise<EstadoAccion> {
  const parsed = cuentaParcheSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return invalido(parsed.error);
  const { id, cuenta_id } = parsed.data;
  return ejecutar(
    (s) => s.rpc("responder_pago_parche", { p_id: id, p_confirmar: true, p_cuenta: cuenta_id ?? undefined }),
    "Pago confirmado.",
  );
}

export async function rechazarPagoParche(id: string): Promise<EstadoAccion> {
  if (!esId(id)) return falla(DESCONOCIDO);
  return ejecutar(
    (s) => s.rpc("responder_pago_parche", { p_id: id, p_confirmar: false }),
    "Pago rechazado. No se contabilizó nada.",
  );
}

export async function contabilizarPagoParche(_prev: EstadoAccion, formData: FormData): Promise<EstadoAccion> {
  const parsed = cuentaParcheSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return invalido(parsed.error);
  const { id, cuenta_id, categoria_id } = parsed.data;
  return ejecutar(
    (s) =>
      s.rpc("contabilizar_pago_parche", {
        p_id: id,
        p_cuenta: cuenta_id ?? undefined,
        p_categoria: categoria_id ?? undefined,
      }),
    cuenta_id ? "Listo, ya quedó en tus cuentas." : "Listo. Tus cuentas no se movieron.",
  );
}

export async function cancelarPagoParche(id: string): Promise<EstadoAccion> {
  if (!esId(id)) return falla(DESCONOCIDO);
  return ejecutar((s) => s.rpc("cancelar_pago_parche", { p_id: id }), "Pago cancelado.");
}

export async function anularPagoParche(_prev: EstadoAccion, formData: FormData): Promise<EstadoAccion> {
  const parsed = anularParcheSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return invalido(parsed.error);
  const { id, motivo } = parsed.data;
  return ejecutar((s) => s.rpc("anular_pago_parche", { p_id: id, p_motivo: motivo }), "Pago anulado.");
}
