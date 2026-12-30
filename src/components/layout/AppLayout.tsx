import type { ReactNode } from 'react';
import type { AppView, PlaybackState } from '../../types/library';
import { BottomPlayerBar } from './BottomPlayerBar';
import { MainContent } from './MainContent';
import { MobileNav, Sidebar } from './Sidebar';
import { TopBar } from './TopBar';

export interface AppLayoutProps {
  activeView: AppView;
  onSelectView: (view: AppView) => void;
  playback: PlaybackState;
  queueOpen: boolean;
  onToggleQueue: () => void;
  onTogglePlayPause: () => void;
  onPrevious: () => void;
  onNext: () => void;
  onSeek: (positionSec: number) => void;
  onVolumeChange: (volume: number) => void;
  onToggleMute: () => void;
  onToggleShuffle: () => void;
  onCycleRepeat: () => void;
  topBarActions?: ReactNode;
  children: ReactNode;
}

export function AppLayout({
  activeView,
  onSelectView,
  playback,
  queueOpen,
  onToggleQueue,
  onTogglePlayPause,
  onPrevious,
  onNext,
  onSeek,
  onVolumeChange,
  onToggleMute,
  onToggleShuffle,
  onCycleRepeat,
  topBarActions,
  children,
}: AppLayoutProps) {
  return (
    <div className="noir-app">
      <Sidebar activeView={activeView} onSelectView={onSelectView} />

      <div className="noir-main-column">
        <TopBar
          activeView={activeView}
          onOpenSearch={() => onSelectView('discover')}
          actions={topBarActions}
        />
        <MainContent>{children}</MainContent>
      </div>

      <BottomPlayerBar
        playback={playback}
        queueOpen={queueOpen}
        onTogglePlayPause={onTogglePlayPause}
        onPrevious={onPrevious}
        onNext={onNext}
        onSeek={onSeek}
        onVolumeChange={onVolumeChange}
        onToggleMute={onToggleMute}
        onToggleShuffle={onToggleShuffle}
        onCycleRepeat={onCycleRepeat}
        onToggleQueue={onToggleQueue}
      />

      <MobileNav activeView={activeView} onSelectView={onSelectView} />
    </div>
  );
}
