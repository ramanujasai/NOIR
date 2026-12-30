import type { ReactNode } from 'react';

export interface MainContentProps {
  children: ReactNode;
}

export function MainContent({ children }: MainContentProps) {
  return (
    <main className="noir-main">
      <div className="noir-main__inner">{children}</div>
    </main>
  );
}
