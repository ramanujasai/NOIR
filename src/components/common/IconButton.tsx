import type { ButtonHTMLAttributes } from 'react';

export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  label: string;
  active?: boolean;
  solid?: boolean;
}

export function IconButton({
  label,
  active = false,
  solid = false,
  className = '',
  type = 'button',
  title,
  ...props
}: IconButtonProps) {
  const classes = [
    'noir-icon-btn',
    active ? 'is-active' : '',
    solid ? 'noir-icon-btn--solid' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <button
      type={type}
      className={classes}
      aria-label={label}
      title={title ?? label}
      {...props}
    />
  );
}
