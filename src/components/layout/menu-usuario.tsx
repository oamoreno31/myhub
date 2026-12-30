"use client";

import { DownloadIcon, LogOutIcon, MonitorIcon, MoonIcon, SunIcon } from "lucide-react";
import { useTheme } from "next-themes";
import { useState, useTransition } from "react";
import { cerrarSesion } from "@/actions/auth";
import { desuscribir } from "@/components/pwa/push";
import { instalar, useInstalacion } from "@/components/pwa/instalacion";
import { HojaInstalar } from "@/components/pwa/instalar-app";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

export function MenuUsuario({ nombre, email }: { nombre: string; email: string }) {
  const { theme, setTheme } = useTheme();
  const [saliendo, startTransition] = useTransition();
  const instalacion = useInstalacion();
  const [verPasos, setVerPasos] = useState(false);
  const inicial = nombre.charAt(0).toUpperCase();

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label="Menú de usuario"
          className="flex size-11 items-center justify-center rounded-xl bg-primary font-display text-lg font-semibold text-primary-foreground outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          {inicial}
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-64">
          <DropdownMenuLabel className="flex flex-col gap-0.5">
            <span className="text-sm text-foreground">{nombre}</span>
            <span className="truncate font-normal">{email}</span>
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuLabel>Tema</DropdownMenuLabel>
          <DropdownMenuRadioGroup value={theme ?? "system"} onValueChange={setTheme}>
            <DropdownMenuRadioItem value="light">
              <SunIcon /> Claro
            </DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="dark">
              <MoonIcon /> Oscuro
            </DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="system">
              <MonitorIcon /> Según el sistema
            </DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
          <DropdownMenuSeparator />
          {instalacion === "instalada" ? null : (
            <>
              <DropdownMenuItem onSelect={() => (instalacion === "lista" ? void instalar() : setVerPasos(true))}>
                <DownloadIcon /> Instalar app
              </DropdownMenuItem>
              <DropdownMenuSeparator />
            </>
          )}
          {/* El menú se desmonta al elegir una opción: se llama la acción directamente, no vía <form>. */}
          <DropdownMenuItem
            className="text-destructive"
            disabled={saliendo}
            onSelect={() =>
              startTransition(async () => {
                // Si el navegador no responde, igual se cierra la sesión.
                const endpoint = await Promise.race([
                  desuscribir().catch(() => null),
                  new Promise<null>((listo) => setTimeout(() => listo(null), 3000)),
                ]);
                await cerrarSesion(endpoint);
              })
            }
          >
            <LogOutIcon /> {saliendo ? "Cerrando…" : "Cerrar sesión"}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <HojaInstalar open={verPasos} onOpenChange={setVerPasos} />
    </>
  );
}
