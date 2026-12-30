"use client";

import { useEffect } from "react";
import { medirTeclado } from "@/lib/teclado";

const TIPOS_SIN_TECLADO = ["checkbox", "radio", "button", "submit", "reset", "file", "range", "color", "hidden"];

function escribiendoEn(el: Element | null): el is HTMLElement {
  if (el instanceof HTMLInputElement) return !TIPOS_SIN_TECLADO.includes(el.type);
  return el instanceof HTMLTextAreaElement || (el instanceof HTMLElement && el.isContentEditable);
}

/**
 * Cuando se abre el teclado del celular, ajusta la app al espacio que queda visible: las hojas y los
 * diálogos se apoyan sobre el teclado, la barra inferior se esconde y el campo activo queda a la vista.
 * Android encoge la ventana solo (viewport `interactiveWidget`); iPhone no, por eso se mide aquí.
 */
export function AjusteTeclado() {
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const raiz = document.documentElement;
    let altoMaximo = vv.height;
    let ancho = window.innerWidth;
    let abierto = false;
    let espera = 0;

    const mostrarCampo = () => {
      window.clearTimeout(espera);
      espera = window.setTimeout(() => {
        const el = document.activeElement;
        if (!abierto || !escribiendoEn(el)) return;
        const r = el.getBoundingClientRect();
        // Margen para que también se vea la etiqueta del campo.
        if (r.top < vv.offsetTop + 48 || r.bottom > vv.offsetTop + vv.height - 16)
          el.scrollIntoView({ block: "center" });
      }, 80);
    };

    const medir = () => {
      if (window.innerWidth !== ancho) {
        ancho = window.innerWidth;
        altoMaximo = vv.height;
      }
      altoMaximo = Math.max(altoMaximo, vv.height);
      const espacio = medirTeclado({
        altoVisible: vv.height,
        desplazamiento: vv.offsetTop,
        altoVentana: window.innerHeight,
        altoMaximo,
        escribiendo: escribiendoEn(document.activeElement),
        zoom: vv.scale,
      });
      if (espacio) {
        raiz.dataset.teclado = "abierto";
        raiz.style.setProperty("--alto-visible", `${espacio.alto}px`);
        raiz.style.setProperty("--tapado", `${espacio.tapado}px`);
        raiz.style.setProperty("--centro-visible", `${espacio.centro}px`);
        if (!abierto) {
          abierto = true;
          mostrarCampo();
        }
      } else if (abierto) {
        abierto = false;
        delete raiz.dataset.teclado;
        for (const v of ["--alto-visible", "--tapado", "--centro-visible"]) raiz.style.removeProperty(v);
      }
    };
    const alEnfocar = () => {
      medir();
      if (abierto) mostrarCampo();
    };

    vv.addEventListener("resize", medir);
    window.addEventListener("resize", medir);
    vv.addEventListener("scroll", medir);
    document.addEventListener("focusin", alEnfocar);
    document.addEventListener("focusout", medir);
    return () => {
      window.clearTimeout(espera);
      vv.removeEventListener("resize", medir);
      window.removeEventListener("resize", medir);
      vv.removeEventListener("scroll", medir);
      document.removeEventListener("focusin", alEnfocar);
      document.removeEventListener("focusout", medir);
    };
  }, []);

  return null;
}
