import { formatDuration } from '../../utils/format';

export interface ProgressBarProps {
  currentTime: number;
  duration: number;
  disabled?: boolean;
  onSeek: (positionSec: number) => void;
}

export function ProgressBar({ currentTime, duration, disabled = false, onSeek }: ProgressBarProps) {
  const max = duration > 0 ? duration : 1;
  const value = Math.min(Math.max(currentTime, 0), max);

  return (
    <div className="noir-progress">
      <span className="noir-progress__time">{formatDuration(currentTime)}</span>
      <input
        className="noir-range"
        type="range"
        min={0}
        max={max}
        step={0.1}
        value={value}
        disabled={disabled || duration <= 0}
        aria-label="Playback position"
        onChange={(event) => onSeek(Number(event.target.value))}
      />
      <span className="noir-progress__time noir-progress__time--end">
        {formatDuration(duration > 0 ? duration : undefined)}
      </span>
    </div>
  );
}
