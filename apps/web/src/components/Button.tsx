import type { ButtonHTMLAttributes } from 'react';
import { cx } from '../lib/cx';
import styles from './Button.module.css';

export type ButtonVariant = 'gold' | 'discord' | 'ok' | 'bad' | 'ghost';

/** Class names for anything that should look like a button (also links). */
export function buttonClass(variant: ButtonVariant = 'gold', block = false): string {
  return cx(styles.button, styles[variant], block && styles.block);
}

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  block?: boolean;
};

export function Button({ variant = 'gold', block = false, className, type, ...rest }: ButtonProps) {
  return (
    <button
      type={type ?? 'button'}
      className={cx(buttonClass(variant, block), className)}
      {...rest}
    />
  );
}
