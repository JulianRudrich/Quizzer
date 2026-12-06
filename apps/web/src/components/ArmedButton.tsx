import { type ReactNode, useEffect, useState } from 'react';
import { de } from '../i18n/de';
import { Button, type ButtonSize, type ButtonVariant } from './Button';

const ARMED_MS = 3000;

/** Destructive actions take two clicks: the first arms the button for a few seconds. */
export function ArmedButton({
  children,
  onConfirm,
  variant = 'ghost',
  size = 'md',
  disabled,
  className,
  title,
  'aria-label': ariaLabel,
}: {
  children: ReactNode;
  onConfirm: () => void;
  variant?: ButtonVariant;
  size?: ButtonSize;
  disabled?: boolean;
  className?: string;
  title?: string;
  'aria-label'?: string;
}) {
  const [armed, setArmed] = useState(false);
  const label = ariaLabel ?? title;

  useEffect(() => {
    if (!armed) return;
    const timer = setTimeout(() => setArmed(false), ARMED_MS);
    return () => clearTimeout(timer);
  }, [armed]);

  return (
    <Button
      variant={armed ? 'bad' : variant}
      size={size}
      className={className}
      disabled={disabled}
      title={title}
      // Buttons without a label of their own are named by their text ("Wirklich?" when armed).
      aria-label={label ? (armed ? `${label} – ${de.editor.confirm}` : label) : undefined}
      onClick={() => {
        if (!armed) return setArmed(true);
        setArmed(false);
        onConfirm();
      }}
    >
      {armed ? de.editor.confirm : children}
    </Button>
  );
}
