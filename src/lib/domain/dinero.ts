/**
 * Dinero — reglas del proyecto:
 * - En BD: numeric(14,2).
 * - En TypeScript: aritmética en CENTAVOS enteros; nunca sumar floats directamente.
 * - En pantalla: COP con punto de miles; los centavos solo si existen ("$ 1.250.000", "$ 1.250,50").
 */

export type Centavos = number;

const formatoCon = (decimales: number) =>
  new Intl.NumberFormat("es-CO", {
    style: "currency",
    currency: "COP",
    minimumFractionDigits: decimales,
    maximumFractionDigits: decimales,
  });
const formatoEntero = formatoCon(0);
const formatoCentavos = formatoCon(2);

/** Convierte pesos (number o string de numeric) a centavos enteros. */
export function aCentavos(pesos: number | string): Centavos {
  const valor = typeof pesos === "string" ? Number(pesos) : pesos;
  if (!Number.isFinite(valor)) throw new Error(`Monto inválido: ${pesos}`);
  return Math.round(valor * 100);
}

/** Convierte centavos a pesos (para enviar a la BD). */
export function aPesos(centavos: Centavos): number {
  return centavos / 100;
}

export function sumar(...montos: Centavos[]): Centavos {
  return montos.reduce((acc, m) => acc + m, 0);
}

/**
 * "$ 1.250.000" o "$ 1.250,50" si hay centavos (usa espacio normal; Intl devuelve espacio duro).
 * `entero` redondea al peso: para promedios y estimados, donde los centavos no dicen nada.
 */
export function formatearCOP(pesos: number | string, opciones: { signo?: boolean; entero?: boolean } = {}): string {
  const original = typeof pesos === "string" ? Number(pesos) : pesos;
  const valor = opciones.entero ? Math.round(original) : Math.round(original * 100) / 100;
  const texto = (Number.isInteger(valor) ? formatoEntero : formatoCentavos)
    .format(Math.abs(valor))
    .replace(/\s/g, " ")
    .replace(/^\$(?=\d)/, "$ ");
  if (valor < 0) return `−${texto}`;
  if (opciones.signo && valor > 0) return `+ ${texto}`;
  return texto;
}

const formatoDolar = new Intl.NumberFormat("es-CO", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** "US$ 1.250,50": siempre con centavos, como llegan en los extractos. */
export function formatearUSD(dolares: number | string): string {
  const valor = Math.round(Number(dolares) * 100) / 100;
  return `${valor < 0 ? "−" : ""}US$ ${formatoDolar.format(Math.abs(valor))}`;
}

export type Moneda = "COP" | "USD";

export const formatearMoneda = (valor: number | string, moneda: Moneda) =>
  moneda === "USD" ? formatearUSD(valor) : formatearCOP(valor);

/** Pesos de un valor en dólares, a dos decimales (igual que `round(usd * trm, 2)` en la base). */
export function dolaresAPesos(dolares: number | string, trm: number | string): number {
  return dividirRedondeado(aCentavos(dolares), aCentavos(trm), 100) / 100;
}

/** `a × b / divisor` en enteros exactos, redondeando la mitad hacia afuera (como `round` de Postgres). */
export function dividirRedondeado(a: Centavos, b: number, divisor: number): Centavos {
  const n = BigInt(a) * BigInt(b);
  const d = BigInt(divisor);
  const cero = BigInt(0);
  const negativo = n < cero !== d < cero;
  const num = n < cero ? -n : n;
  const den = d < cero ? -d : d;
  const r = Number((num * BigInt(2) + den) / (den * BigInt(2)));
  return negativo && r !== 0 ? -r : r;
}

/** Quita los separadores de miles y deja el decimal como punto. */
function normalizarSeparadores(s: string): string {
  const ultimoPunto = s.lastIndexOf(".");
  const ultimaComa = s.lastIndexOf(",");
  // Con los dos separadores, el último es el decimal: "1.250,50" (es-CO) o "1,250.50".
  if (ultimoPunto >= 0 && ultimaComa >= 0) {
    const [miles, decimal] = ultimoPunto > ultimaComa ? [",", "."] : [".", ","];
    const sinMiles = s.split(miles).join("");
    const corte = sinMiles.lastIndexOf(decimal);
    return `${sinMiles.slice(0, corte).split(decimal).join("")}.${sinMiles.slice(corte + 1)}`;
  }
  const separador = ultimoPunto >= 0 ? "." : ",";
  const grupos = s.split(separador);
  if (grupos.length === 1) return s;
  const final = grupos[grupos.length - 1];
  // Una o dos cifras al final son centavos ("1250.5", "1250,50"); con tres, el separador es de miles.
  if (final.length <= 2) return `${grupos.slice(0, -1).join("")}.${final}`;
  const soloMiles = separador === "." || grupos.length > 2 || (final.length === 3 && /^[1-9]\d{0,2}$/.test(grupos[0]));
  return soloMiles ? grupos.join("") : `${grupos[0]}.${final}`;
}

/**
 * Interpreta lo que el usuario escribe a pesos, con máximo 2 decimales. Acepta coma o punto como
 * decimal: "1.250.000", "$ 45.000", "1.250,50", "1250,5", "1250.50".
 */
export function parsearMontoCOP(texto: string): number | null {
  const limpio = texto.replace(/[^\d,.-]/g, "");
  if (!/\d/.test(limpio)) return null;
  const valor = Number(normalizarSeparadores(limpio));
  return Number.isFinite(valor) ? Math.round(valor * 100) / 100 : null;
}

/** Texto para escribir en un campo: "1.250,50" en reposo; sin puntos de miles ("1250,5") al editar. */
export function montoParaCampo(valor: number | null, editando = false): string {
  if (valor === null) return "";
  return editando ? String(valor).replace(".", ",") : formatearCOP(valor).replace("$ ", "");
}
