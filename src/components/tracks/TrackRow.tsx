import { Heart, Pause, Play } from 'lucide-react';
import type { Playlist } from '../../types/library';
import type { Track } from '../../types/track';
import { formatDuration, formatQualitySpecs } from '../../utils/format';
import { IconButton } from '../common/IconButton';
import { TrackArtwork } from './TrackArtwork';
import { TrackContextMenu } from './TrackContextMenu';

const SOURCE_LABELS: Record<Track['sourceId'], string> = {
  local: 'Local',
  jamendo: 'Jamendo',
  archive: 'Archive',
};

export interface TrackRowProps {
  track: Track;
  active: boolean;
  playing: boolean;
  isFavorite: boolean;
  playlists?: Playlist[];
  onPlay: (track: Track) => void;
  onToggleFavorite: (trackId: string) => void;
  onAddNext?: (track: Track) => void;
  onAddToQueue?: (track: Track) => void;
  onAddToPlaylist?: (playlistId: string, track: Track) => void;
  onRemove?: (trackId: string) => void;
}

export function TrackRow({
  track,
  active,
  playing,
  isFavorite,
  playlists,
  onPlay,
  onToggleFavorite,
  onAddNext,
  onAddToQueue,
  onAddToPlaylist,
  onRemove,
}: TrackRowProps) {
  const specs = formatQualitySpecs(track.quality);
  const badgeClass =
    track.quality.losslessStatus === 'lossless'
      ? 'noir-badge noir-badge--lossless'
      : 'noir-badge noir-badge--lossy';

  return (
    <div
      className={['noir-track-row', active ? 'is-active' : ''].filter(Boolean).join(' ')}
      role="listitem"
    >
      <IconButton
        label={`${active && playing ? 'Pause' : 'Play'} ${track.title}`}
        active={active}
        onClick={() => onPlay(track)}
      >
        {active && playing ? <Pause size={15} /> : <Play size={15} fill="currentColor" />}
      </IconButton>

      <TrackArtwork src={track.artworkUrl} size={40} />

      <div className="noir-track-row__meta">
        <span className="noir-track-row__title" title={track.title}>
          {track.title}
        </span>
        <span className="noir-track-row__artist" title={`${track.artist} · ${track.album}`}>
          {track.artist} · {track.album}
        </span>
      </div>

      <div className="noir-track-row__badges">
        <span className="noir-badge">{SOURCE_LABELS[track.sourceId]}</span>
        <span className={badgeClass} title={track.quality.qualityNote}>
          {track.quality.label}
        </span>
        {specs ? <span className="noir-badge">{specs}</span> : null}
      </div>

      <span className="noir-track-row__duration">{formatDuration(track.durationSec)}</span>

      <IconButton
        label={isFavorite ? `Remove ${track.title} from favourites` : `Add ${track.title} to favourites`}
        active={isFavorite}
        onClick={() => onToggleFavorite(track.id)}
      >
        <Heart size={15} fill={isFavorite ? 'currentColor' : 'none'} />
      </IconButton>

      <TrackContextMenu
        track={track}
        isFavorite={isFavorite}
        playlists={playlists}
        onPlay={onPlay}
        onAddNext={onAddNext}
        onAddToQueue={onAddToQueue}
        onToggleFavorite={onToggleFavorite}
        onAddToPlaylist={onAddToPlaylist}
        onRemove={onRemove}
      />
    </div>
  );
}
