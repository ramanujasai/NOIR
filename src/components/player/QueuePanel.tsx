import { ListMusic, Trash2, X } from 'lucide-react';
import type { Track } from '../../types/track';
import { formatDuration } from '../../utils/format';
import { Button } from '../common/Button';
import { EmptyState } from '../common/EmptyState';
import { IconButton } from '../common/IconButton';
import { TrackArtwork } from '../tracks/TrackArtwork';

export interface QueuePanelProps {
  open: boolean;
  queue: Track[];
  currentIndex: number;
  onClose: () => void;
  onPlayTrack: (track: Track) => void;
  onRemoveTrack: (trackId: string) => void;
  onClearQueue: () => void;
}

export function QueuePanel({
  open,
  queue,
  currentIndex,
  onClose,
  onPlayTrack,
  onRemoveTrack,
  onClearQueue,
}: QueuePanelProps) {
  if (!open) return null;

  return (
    <div
      className="noir-queue-backdrop"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <aside className="noir-queue-panel" aria-label="Playback queue">
        <div className="noir-queue-panel__header">
          <div>
            <h2 className="noir-section-title">Queue</h2>
            <p className="noir-muted">{queue.length} track{queue.length === 1 ? '' : 's'}</p>
          </div>
          <div style={{ display: 'flex', gap: 6 }}>
            {queue.length > 0 ? (
              <Button size="sm" variant="ghost" onClick={onClearQueue}>
                Clear
              </Button>
            ) : null}
            <IconButton label="Close queue" onClick={onClose}>
              <X size={16} />
            </IconButton>
          </div>
        </div>
        <div className="noir-queue-panel__body">
          {queue.length === 0 ? (
            <EmptyState
              icon={<ListMusic size={20} />}
              title="Queue is empty"
              description="Play a track or add music from Discover or your Library."
            />
          ) : (
            queue.map((track, idx) => (
              <div
                key={`${track.id}-${idx}`}
                className={['noir-track-row', idx === currentIndex ? 'is-active' : '']
                  .filter(Boolean)
                  .join(' ')}
                style={{ gridTemplateColumns: '36px minmax(0, 1fr) auto auto' }}
              >
                <TrackArtwork src={track.artworkUrl} size={36} />
                <button
                  type="button"
                  onClick={() => onPlayTrack(track)}
                  style={{
                    background: 'none',
                    border: 0,
                    padding: 0,
                    textAlign: 'left',
                    cursor: 'pointer',
                    minWidth: 0,
                  }}
                >
                  <div className="noir-track-row__title">{track.title}</div>
                  <div className="noir-track-row__artist">{track.artist}</div>
                </button>
                <span className="noir-track-row__duration">{formatDuration(track.durationSec)}</span>
                <IconButton label={`Remove ${track.title} from queue`} onClick={() => onRemoveTrack(track.id)}>
                  <Trash2 size={14} />
                </IconButton>
              </div>
            ))
          )}
        </div>
      </aside>
    </div>
  );
}
