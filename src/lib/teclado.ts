/** Cálculo puro del espacio que deja libre el teclado del celular (visualViewport). */
export type MedidaVentana = {
  /** Alto visible (visualViewport.height) y su desplazamiento dentro de la página. */
  altoVisible: number;
  desplazamiento: number;
  /** window.innerHeight: en Android se encoge con el teclado; en iPhone no. */
  altoVentana: number;
  /** Mayor alto visible visto con este ancho (sin teclado). */
  altoMaximo: number;
  escribiendo: boolean;
  zoom: number;
};

const MINIMO_TECLADO = 120;

export type EspacioTeclado = { alto: number; tapado: number; centro: number } | null;

export function medirTeclado(m: MedidaVentana): EspacioTeclado {
  if (!m.escribiendo || m.zoom > 1.05 || m.altoMaximo - m.altoVisible < MINIMO_TECLADO) return null;
  return {
    alto: Math.round(m.altoVisible),
    tapado: Math.max(0, Math.round(m.altoVentana - m.altoVisible - m.desplazamiento)),
    centro: Math.round(m.desplazamiento + m.altoVisible / 2),
  };
}
