import type { FormEvent } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

export interface AdminTokenDialogProps {
  open: boolean;
  tokenDraft: string;
  tokenError: string;
  onOpenChange: (open: boolean) => void;
  onTokenDraftChange: (value: string) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}

export function AdminTokenDialog({
  open,
  tokenDraft,
  tokenError,
  onOpenChange,
  onTokenDraftChange,
  onSubmit,
}: AdminTokenDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="bridge-dialog">
        <DialogHeader>
          <DialogTitle>Clave de administración</DialogTitle>
          <DialogDescription>
            Las vistas de administración requieren el token configurado en APP_TOKEN. La clave se guarda en este navegador y se envía como Authorization: Bearer.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} className="token-form">
          <label htmlFor="admin-gateway-token">Clave de acceso (APP_TOKEN)</label>
          <input
            id="admin-gateway-token"
            type="password"
            autoComplete="current-password"
            value={tokenDraft}
            onChange={(event) => onTokenDraftChange(event.target.value)}
            className="token-input"
            placeholder="APP_TOKEN"
            autoFocus
          />
          {tokenError && (
            <p className="token-error" role="alert">
              {tokenError}
            </p>
          )}
          <DialogFooter>
            <Button type="submit">Guardar y continuar</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
