import type { ButtonHTMLAttributes, Ref } from 'react';
import { Link, type LinkProps } from 'react-router';
import { Icon, type IconName } from './Icon';

type Look = 'primary' | 'plain' | 'quiet' | 'danger';

interface Props extends ButtonHTMLAttributes<HTMLButtonElement> {
  look?: Look;
  icon?: IconName;
  busy?: boolean;
  small?: boolean;
  ref?: Ref<HTMLButtonElement>;
}

const classes = (look: Look, small: boolean) => `button ${look}${small ? ' small' : ''}`;

export function Button({
  look = 'plain',
  icon,
  busy = false,
  small = false,
  children,
  disabled,
  type = 'button',
  ...rest
}: Props) {
  return (
    <button
      {...rest}
      type={type}
      className={classes(look, small)}
      disabled={disabled === true || busy}
      aria-busy={busy || undefined}
    >
      {icon && <Icon name={icon} />}
      {children}
    </button>
  );
}

export function LinkButton({
  look = 'plain',
  icon,
  small = false,
  children,
  ...rest
}: LinkProps & { look?: Look; icon?: IconName; small?: boolean }) {
  return (
    <Link {...rest} className={classes(look, small)}>
      {icon && <Icon name={icon} />}
      {children}
    </Link>
  );
}
