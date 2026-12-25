import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { toApiError, type ApiError } from '../api/errors';
import { Button } from './Button';
import { CopyButton } from './CopyButton';
import { Icon } from './Icon';
import { FormError } from './States';

interface DialogProps {
  title: string;
  children: ReactNode;
  onClose: () => void;
  /** False keeps the dialog open on Escape, for content that is shown only once. */
  dismissible?: boolean;
  wide?: boolean;
}

/** The native element supplies the focus trap, the inert background and focus return. */
export function Dialog({ title, children, onClose, dismissible = true, wide }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current;
    const opener = document.activeElement;
    if (dialog && !dialog.open) dialog.showModal();
    return () => {
      dialog?.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, []);

  return (
    <dialog
      ref={ref}
      className={wide ? 'dialog wide' : 'dialog'}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        if (dismissible) onClose();
      }}
      onKeyDown={(event) => {
        // Browsers let a second Escape skip the cancel event, which would lose a shown secret.
        if (event.key === 'Escape' && !dismissible) event.preventDefault();
      }}
    >
      <header>
        <h2 id={titleId}>{title}</h2>
        {dismissible && (
          <button type="button" className="icon-button" aria-label="Close" onClick={onClose}>
            <Icon name="close" />
          </button>
        )}
      </header>
      <div className="dialog-body">{children}</div>
    </dialog>
  );
}

export function ConfirmDialog({
  title,
  children,
  confirmLabel,
  onConfirm,
  onClose,
}: {
  title: string;
  children: ReactNode;
  confirmLabel: string;
  onConfirm: () => Promise<unknown>;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const confirm = async () => {
    setBusy(true);
    setError(null);
    try {
      await onConfirm();
      onClose();
    } catch (reason) {
      setError(toApiError(reason));
      setBusy(false);
    }
  };
  return (
    <Dialog title={title} onClose={onClose}>
      <div className="prose">{children}</div>
      <FormError error={error} />
      <footer className="dialog-actions">
        <Button onClick={onClose}>Keep it</Button>
        <Button look="danger" busy={busy} onClick={() => void confirm()}>
          {confirmLabel}
        </Button>
      </footer>
    </Dialog>
  );
}

/** Shows a value that the API returns only once. It closes only after an explicit confirmation. */
export function SecretDialog({
  title,
  label,
  secret,
  children,
  onClose,
}: {
  title: string;
  label: string;
  secret: string;
  children: ReactNode;
  onClose: () => void;
}) {
  const [saved, setSaved] = useState(false);
  return (
    <Dialog title={title} onClose={onClose} dismissible={false}>
      <div className="secret">
        <span className="eyebrow">{label}</span>
        <code>{secret}</code>
        <CopyButton value={secret} />
      </div>
      <div className="prose">{children}</div>
      <label className="tick">
        <input
          type="checkbox"
          checked={saved}
          onChange={(event) => {
            setSaved(event.target.checked);
          }}
        />
        I have saved it. It cannot be shown again.
      </label>
      <footer className="dialog-actions">
        <Button look="primary" disabled={!saved} onClick={onClose}>
          Done
        </Button>
      </footer>
    </Dialog>
  );
}
