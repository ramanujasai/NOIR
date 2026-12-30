import { ListMusic } from 'lucide-react';
import type { PlaybackState } from '../../types/library';
import { IconButton } from '../common/IconButton';
import { PlayerControls } from '../player/PlayerControls';
import { ProgressBar } from '../player/ProgressBar';
import { TrackInfo } from '../player/TrackInfo';
import { VolumeControl } from '../player/VolumeControl';

export interface BottomPlayerBarProps {
  playback: PlaybackState;
  queueOpen: boolean;
  onTogglePlayPause: () => void;
  onPrevious: () => void;
  onNext: () => void;
  onSeek: (positionSec: number) => void;
  onVolumeChange: (volume: number) => void;
  onToggleMute: () => void;
  onToggleShuffle: () => void;
  onCycleRepeat: () => void;
  onToggleQueue: () => void;
}

export function BottomPlayerBar({
  playback,
  queueOpen,
  onTogglePlayPause,
  onPrevious,
  onNext,
  onSeek,
  onVolumeChange,
  onToggleMute,
  onToggleShuffle,
  onCycleRepeat,
  onToggleQueue,
}: BottomPlayerBarProps) {
  const hasTrack = Boolean(playback.currentTrack);

  return (
    <footer className="noir-player" aria-label="Audio player">
      <TrackInfo track={playback.currentTrack} />

      <div className="noir-player-center">
        <PlayerControls
          status={playback.status}
          hasTrack={hasTrack}
          shuffle={playback.shuffle}
          repeat={playback.repeat}
          onTogglePlayPause={onTogglePlayPause}
          onPrevious={onPrevious}
          onNext={onNext}
          onToggleShuffle={onToggleShuffle}
          onCycleRepeat={onCycleRepeat}
        />
        <ProgressBar
          currentTime={playback.currentTime}
          duration={playback.duration}
          disabled={!hasTrack}
          onSeek={onSeek}
        />
      </div>

      <div className="noir-player-right">
        <VolumeControl
          volume={playback.volume}
          muted={playback.muted}
          onVolumeChange={onVolumeChange}
          onToggleMute={onToggleMute}
        />
        <IconButton
          label={queueOpen ? 'Close queue' : 'Open queue'}
          active={queueOpen}
          aria-pressed={queueOpen}
          onClick={onToggleQueue}
        >
          <ListMusic size={17} />
        </IconButton>
      </div>
    </footer>
  );
}
