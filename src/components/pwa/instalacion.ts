"use client";

import { useSyncExternalStore } from "react";

/** Evento de Chrome, Edge y Samsung Internet (no está en los tipos del DOM). */
type EventoInstalacion = Event & { prompt: () => Promise<{ outcome: "accepted" | "dismissed" }> };

/**
 * - `lista`: el navegador deja instalar con un botón (Android, Chrome o Edge).
 * - `iphone`: Apple no permite instalar desde un botón; se muestran los pasos.
 * - `manual`: otro navegador; se muestran los pasos generales.
 * - `instalada`: ya se abrió desde el ícono.
 */
export type EstadoInstalacion = "cargando" | "lista" | "iphone" | "manual" | "instalada";

let evento: EventoInstalacion | null = null;
let recienInstalada = false;
const oyentes = new Set<() => void>();
const avisar = () => oyentes.forEach((f) => f());

// El navegador lanza el evento una sola vez y puede llegar antes de que se pinte el botón: por eso se
// escucha al cargar el módulo (lo importa RegistrarSW, que está en todas las páginas).
if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    evento = e as EventoInstalacion;
    avisar();
  });
  window.addEventListener("appinstalled", () => {
    evento = null;
    recienInstalada = true;
    avisar();
  });
}

function leer(): EstadoInstalacion {
  const nav = navigator as Navigator & { standalone?: boolean };
  if (recienInstalada || nav.standalone || window.matchMedia("(display-mode: standalone)").matches) return "instalada";
  if (evento) return "lista";
  // El iPad se presenta como Mac, pero con pantalla táctil.
  const esApple = /iPhone|iPad|iPod/.test(nav.userAgent) || (/Macintosh/.test(nav.userAgent) && nav.maxTouchPoints > 1);
  return esApple ? "iphone" : "manual";
}

function suscribir(f: () => void) {
  oyentes.add(f);
  return () => {
    oyentes.delete(f);
  };
}

export const useInstalacion = () => useSyncExternalStore<EstadoInstalacion>(suscribir, leer, () => "cargando");

/** Abre la ventana de instalación del navegador. Devuelve si la persona aceptó. */
export async function instalar(): Promise<boolean> {
  const e = evento;
  if (!e) return false;
  evento = null; // solo se puede usar una vez
  const { outcome } = await e.prompt();
  avisar();
  return outcome === "accepted";
}
