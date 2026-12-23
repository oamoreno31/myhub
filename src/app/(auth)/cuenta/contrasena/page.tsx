import type { Metadata } from "next";
import Link from "next/link";
import { Logo } from "@/components/marca/logo";
import { Button } from "@/components/ui/button";
import { FormularioContrasena } from "./formulario-contrasena";

export const metadata: Metadata = {
  title: "Contraseña",
  // La dirección lleva el token de un solo uso: que no viaje a ningún otro sitio ni se indexe.
  referrer: "no-referrer",
  robots: { index: false },
};

export default async function ContrasenaPage({ searchParams }: PageProps<"/cuenta/contrasena">) {
  const params = await searchParams;
  const tokenHash = typeof params.token_hash === "string" ? params.token_hash : "";
  const nueva = params.nueva === "1";

  return (
    <main className="flex min-h-dvh items-center justify-center px-4 py-12">
      <div className="flex w-full max-w-sm flex-col gap-8">
        <div className="flex items-center gap-3">
          <Logo className="text-primary" />
          <span className="font-display text-2xl font-semibold">Plata Clara</span>
        </div>
        {tokenHash ? (
          <>
            <div className="flex flex-col gap-2">
              <h1 className="font-display text-3xl font-semibold">
                {nueva ? "Crea tu contraseña" : "Cambia tu contraseña"}
              </h1>
              <p className="text-sm text-muted-foreground">
                {nueva ? "Con ella y tu correo entrarás a Plata Clara." : "Al guardarla se cierran tus otras sesiones."}
              </p>
            </div>
            <FormularioContrasena tokenHash={tokenHash} />
          </>
        ) : (
          <div className="flex flex-col gap-4">
            <h1 className="font-display text-3xl font-semibold">Enlace incompleto</h1>
            <p className="text-sm text-muted-foreground">
              Abre el botón del correo que recibiste o pide uno nuevo a quien administra Plata Clara.
            </p>
            <Button asChild>
              <Link href="/login">Ir a entrar</Link>
            </Button>
          </div>
        )}
      </div>
    </main>
  );
}
