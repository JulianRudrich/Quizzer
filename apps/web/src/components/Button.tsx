import type { ButtonHTMLAttributes } from 'react';
import { cx } from '../lib/cx';
import styles from './Button.module.css';

export type ButtonVariant = 'gold' | 'discord' | 'ok' | 'bad' | 'ghost';
export type ButtonSize = 'md' | 'sm';

/** Class names for anything that should look like a button (also links). */
export function buttonClass(
  variant: ButtonVariant = 'gold',
  { block = false, size = 'md' }: { block?: boolean; size?: ButtonSize } = {},
): string {
  return cx(styles.button, styles[variant], size === 'sm' && styles.sm, block && styles.block);
}

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
  block?: boolean;
};

export function Button({
  variant = 'gold',
  size = 'md',
  block = false,
  className,
  type,
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type ?? 'button'}
      className={cx(buttonClass(variant, { block, size }), className)}
      {...rest}
    />
  );
}
