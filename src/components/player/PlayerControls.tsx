import {
  LoaderCircle,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
} from 'lucide-react';
import type { PlaybackStatus, RepeatMode } from '../../types/library';
import { IconButton } from '../common/IconButton';

export interface PlayerControlsProps {
  status: PlaybackStatus;
  hasTrack: boolean;
  shuffle: boolean;
  repeat: RepeatMode;
  onTogglePlayPause: () => void;
  onPrevious: () => void;
  onNext: () => void;
  onToggleShuffle: () => void;
  onCycleRepeat: () => void;
}

export function PlayerControls({
  status,
  hasTrack,
  shuffle,
  repeat,
  onTogglePlayPause,
  onPrevious,
  onNext,
  onToggleShuffle,
  onCycleRepeat,
}: PlayerControlsProps) {
  const isPlaying = status === 'playing';
  const isLoading = status === 'loading';

  return (
    <div className="noir-player-controls">
      <IconButton
        label={shuffle ? 'Disable shuffle' : 'Enable shuffle'}
        active={shuffle}
        aria-pressed={shuffle}
        onClick={onToggleShuffle}
      >
        <Shuffle size={15} />
      </IconButton>
      <IconButton label="Previous track" disabled={!hasTrack} onClick={onPrevious}>
        <SkipBack size={16} fill="currentColor" />
      </IconButton>
      <IconButton
        label={isPlaying ? 'Pause' : 'Play'}
        solid
        disabled={!hasTrack}
        onClick={onTogglePlayPause}
      >
        {isLoading ? (
          <LoaderCircle size={16} className="noir-spin" />
        ) : isPlaying ? (
          <Pause size={16} fill="currentColor" />
        ) : (
          <Play size={16} fill="currentColor" />
        )}
      </IconButton>
      <IconButton label="Next track" disabled={!hasTrack} onClick={onNext}>
        <SkipForward size={16} fill="currentColor" />
      </IconButton>
      <IconButton
        label={`Repeat mode: ${repeat}`}
        active={repeat !== 'off'}
        aria-pressed={repeat !== 'off'}
        onClick={onCycleRepeat}
      >
        {repeat === 'one' ? <Repeat1 size={15} /> : <Repeat size={15} />}
      </IconButton>
    </div>
  );
}
