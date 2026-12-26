"use client";

import { createContext, type ReactNode, useContext } from "react";

const ContextoSuperadmin = createContext(false);

/** Lo pone el layout con el rol del perfil. Solo decide qué se muestra: los permisos los da la base. */
export function PerfilProvider({ esSuperadmin, children }: { esSuperadmin: boolean; children: ReactNode }) {
  return <ContextoSuperadmin value={esSuperadmin}>{children}</ContextoSuperadmin>;
}

/** Devtopia (gastos reembolsables) solo le sirve al superadmin: a los demás no se les muestra. */
export const useEsSuperadmin = () => useContext(ContextoSuperadmin);
