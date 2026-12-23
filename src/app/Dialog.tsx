import { Dialog as AstryxDialog } from '@astryxdesign/core/Dialog';
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';

/**
 * irori's modal: Astryx's dialog (ADR 076 stage 3), open for as long as it is mounted.
 * Astryx draws the surface, the backdrop and the entrance; what is inside keeps irori's
 * layout. Escape closes it unless it is busy; a press on the backdrop closes it too when
 * `closeOnBackdrop` says so, for a sheet that only changes settings. It is drawn at the
 * document's root, so it looks the same whether the chrome or the stage opened it.
 */
export function Dialog({
  children,
  label,
  busy = false,
  onClose,
  className = 'modal-dialog',
  closeOnBackdrop = false,
}: {
  children: ReactNode;
  label: string;
  busy?: boolean;
  onClose: () => void;
  className?: string;
  closeOnBackdrop?: boolean;
}) {
  return createPortal(
    <AstryxDialog
      isOpen
      className={className}
      aria-label={label}
      width="fit-content"
      padding={0}
      purpose={closeOnBackdrop ? 'info' : 'form'}
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      {children}
    </AstryxDialog>,
    document.body,
  );
}
