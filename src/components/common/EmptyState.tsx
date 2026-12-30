import type { ReactNode } from 'react';

export interface EmptyStateProps {
  icon?: ReactNode;
  title: string;
  description: string;
  action?: ReactNode;
}

export function EmptyState({ icon, title, description, action }: EmptyStateProps) {
  return (
    <div className="noir-empty-state">
      {icon ? <div className="noir-empty-state__icon">{icon}</div> : null}
      <h3 className="noir-empty-state__title">{title}</h3>
      <p className="noir-empty-state__desc">{description}</p>
      {action ? <div>{action}</div> : null}
    </div>
  );
}
