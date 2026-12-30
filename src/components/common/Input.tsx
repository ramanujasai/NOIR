import type { InputHTMLAttributes, ReactNode } from 'react';

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  icon?: ReactNode;
}

export function Input({ icon, className = '', ...props }: InputProps) {
  return (
    <div className="noir-input-wrap">
      {icon ? <span className="noir-input-icon">{icon}</span> : null}
      <input className={['noir-input', className].filter(Boolean).join(' ')} {...props} />
    </div>
  );
}
