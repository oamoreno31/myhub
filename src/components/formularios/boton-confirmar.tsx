"use client";

import { Trash2Icon } from "lucide-react";
import type { ReactNode } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";

/** Botón con confirmación. Por defecto es de eliminar; con `destructivo={false}` toma el color normal. */
export function BotonConfirmar({
  etiqueta,
  titulo,
  detalle,
  confirmar = "Eliminar",
  icono = <Trash2Icon />,
  onConfirmar,
  disabled,
  destructivo = true,
}: {
  etiqueta: ReactNode;
  titulo: string;
  detalle: string;
  confirmar?: string;
  icono?: ReactNode;
  onConfirmar: () => void;
  disabled?: boolean;
  destructivo?: boolean;
}) {
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button variant="ghost" className={destructivo ? "text-destructive" : undefined} disabled={disabled}>
          {icono} {etiqueta}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogTitle>{titulo}</AlertDialogTitle>
        <AlertDialogDescription>{detalle}</AlertDialogDescription>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancelar</AlertDialogCancel>
          <AlertDialogAction destructivo={destructivo} onClick={onConfirmar}>
            {confirmar}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
