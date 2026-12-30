import { AlertCircle, X } from 'lucide-react';
import { IconButton } from './IconButton';

export interface ErrorStateProps {
  message: string;
  onDismiss?: () => void;
}

export function ErrorState({ message, onDismiss }: ErrorStateProps) {
  return (
    <div className="noir-error-state" role="alert">
      <div className="noir-error-state__content">
        <AlertCircle size={16} />
        <span>{message}</span>
      </div>
      {onDismiss ? (
        <IconButton label="Dismiss error" onClick={onDismiss}>
          <X size={14} />
        </IconButton>
      ) : null}
    </div>
  );
}
