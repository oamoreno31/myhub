import {
  ArrowLeftRightIcon,
  CalendarCheckIcon,
  ChartColumnIcon,
  CreditCardIcon,
  HeartPulseIcon,
  HistoryIcon,
  HouseIcon,
  HandCoinsIcon,
  HandshakeIcon,
  PartyPopperIcon,
  type LucideIcon,
  PieChartIcon,
  SettingsIcon,
  UsersIcon,
} from "lucide-react";

export type ItemNavegacion = {
  href: string;
  etiqueta: string;
  icono: LucideIcon;
  /** Fase del plan en la que se construye la pantalla (docs/06). */
  fase: number;
  /** Aparece directamente en la barra inferior del móvil. */
  enBarraMovil?: boolean;
};

export const NAVEGACION: ItemNavegacion[] = [
  { href: "/", etiqueta: "Inicio", icono: HouseIcon, fase: 1, enBarraMovil: true },
  { href: "/mes", etiqueta: "Mes actual", icono: CalendarCheckIcon, fase: 1, enBarraMovil: true },
  { href: "/movimientos", etiqueta: "Movimientos", icono: ArrowLeftRightIcon, fase: 1 },
  { href: "/tarjetas", etiqueta: "Tarjetas de crédito", icono: CreditCardIcon, fase: 2, enBarraMovil: true },
  { href: "/deudas", etiqueta: "Deudas y préstamos", icono: HandCoinsIcon, fase: 3 },
  { href: "/amigos", etiqueta: "Amigos", icono: HandshakeIcon, fase: 9 },
  { href: "/parche", etiqueta: "El parche", icono: PartyPopperIcon, fase: 9 },
  { href: "/analisis", etiqueta: "Análisis", icono: ChartColumnIcon, fase: 4 },
  { href: "/presupuesto", etiqueta: "Presupuesto", icono: PieChartIcon, fase: 4 },
  { href: "/salud", etiqueta: "Salud financiera", icono: HeartPulseIcon, fase: 5 },
  { href: "/historico", etiqueta: "Histórico", icono: HistoryIcon, fase: 4 },
  { href: "/configuracion", etiqueta: "Configuración", icono: SettingsIcon, fase: 1 },
];

const ADMINISTRACION: ItemNavegacion[] = [{ href: "/admin/usuarios", etiqueta: "Usuarios", icono: UsersIcon, fase: 7 }];

/** Menú según el rol. Es solo comodidad: el permiso lo exige la página y la base de datos. */
export function navegacionPara(esSuperadmin: boolean): ItemNavegacion[] {
  return esSuperadmin ? [...NAVEGACION, ...ADMINISTRACION] : NAVEGACION;
}

/** Un ítem está activo si la ruta coincide o es una subruta (salvo Inicio, que es exacto). */
export function estaActivo(href: string, pathname: string): boolean {
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(`${href}/`);
}
