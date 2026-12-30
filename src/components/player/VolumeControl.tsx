import { Volume2, VolumeX } from 'lucide-react';
import { IconButton } from '../common/IconButton';

export interface VolumeControlProps {
  volume: number;
  muted: boolean;
  onVolumeChange: (volume: number) => void;
  onToggleMute: () => void;
}

export function VolumeControl({ volume, muted, onVolumeChange, onToggleMute }: VolumeControlProps) {
  return (
    <div className="noir-volume">
      <IconButton label={muted ? 'Unmute' : 'Mute'} onClick={onToggleMute}>
        {muted || volume === 0 ? <VolumeX size={16} /> : <Volume2 size={16} />}
      </IconButton>
      <input
        className="noir-range"
        type="range"
        min={0}
        max={1}
        step={0.01}
        value={muted ? 0 : volume}
        aria-label="Volume"
        onChange={(event) => onVolumeChange(Number(event.target.value))}
      />
    </div>
  );
}
