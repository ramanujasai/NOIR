import { LoaderCircle } from 'lucide-react';

export interface LoadingStateProps {
  message?: string;
}

export function LoadingState({ message = 'Loading...' }: LoadingStateProps) {
  return (
    <div className="noir-loading-state" role="status" aria-live="polite">
      <LoaderCircle size={20} className="noir-spin" />
      <p className="noir-muted">{message}</p>
    </div>
  );
}
