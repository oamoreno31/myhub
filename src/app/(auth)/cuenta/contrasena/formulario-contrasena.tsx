"use client";

import { Loader2Icon } from "lucide-react";
import { useActionState } from "react";
import { type EstadoContrasena, guardarContrasena } from "@/actions/auth";
import { Button } from "@/components/ui/button";
import { ariaCampo, Campo } from "@/components/ui/campo";
import { Input } from "@/components/ui/input";
import { MIN_CONTRASENA } from "@/lib/validaciones";

export function FormularioContrasena({ tokenHash }: { tokenHash: string }) {
  const [estado, accion, enviando] = useActionState<EstadoContrasena, FormData>(guardarContrasena, {});
  const errores = estado.errores ?? {};

  return (
    <form action={accion} className="flex flex-col gap-4" noValidate>
      <input type="hidden" name="token_hash" value={tokenHash} />
      <Campo
        id="password"
        etiqueta="Contraseña nueva"
        error={errores.password}
        ayuda={`Mínimo ${MIN_CONTRASENA} caracteres.`}
      >
        <Input
          {...ariaCampo("password", errores.password)}
          name="password"
          type="password"
          autoComplete="new-password"
          required
        />
      </Campo>
      <Campo id="confirmacion" etiqueta="Repítela" error={errores.confirmacion}>
        <Input
          {...ariaCampo("confirmacion", errores.confirmacion)}
          name="confirmacion"
          type="password"
          autoComplete="new-password"
          required
        />
      </Campo>
      {estado.error || errores.token_hash ? (
        <p role="alert" className="rounded-lg bg-destructive-soft px-3 py-2 text-sm font-semibold text-destructive">
          {estado.error ?? errores.token_hash}
        </p>
      ) : null}
      <Button type="submit" size="lg" disabled={enviando}>
        {enviando ? <Loader2Icon className="animate-spin" /> : null} Guardar y entrar
      </Button>
    </form>
  );
}
