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

export interface TrackGridProps {
  tracks: Track[];
  currentTrackId?: string;
  playing: boolean;
  favorites: string[];
  playlists?: Playlist[];
  onPlay: (track: Track, queue: Track[]) => void;
  onToggleFavorite: (trackId: string) => void;
  onAddNext?: (track: Track) => void;
  onAddToQueue?: (track: Track) => void;
  onAddToPlaylist?: (playlistId: string, track: Track) => void;
}

export function TrackGrid({
  tracks,
  currentTrackId,
  playing,
  favorites,
  playlists,
  onPlay,
  onToggleFavorite,
  onAddNext,
  onAddToQueue,
  onAddToPlaylist,
}: TrackGridProps) {
  const favSet = new Set(favorites);

  return (
    <div className="noir-track-grid" role="list">
      {tracks.map((track) => {
        const active = currentTrackId === track.id;
        const isFav = favSet.has(track.id);
        const specs = formatQualitySpecs(track.quality);
        const badgeClass =
          track.quality.losslessStatus === 'lossless'
            ? 'noir-badge noir-badge--lossless'
            : 'noir-badge noir-badge--lossy';

        return (
          <article
            key={track.id}
            role="listitem"
            className={['noir-track-card', active ? 'is-active' : ''].filter(Boolean).join(' ')}
          >
            <div className="noir-track-card__top">
              <TrackArtwork src={track.artworkUrl} size={64} />
              <div className="noir-track-card__actions">
                <IconButton
                  label={`${active && playing ? 'Pause' : 'Play'} ${track.title}`}
                  solid={active}
                  active={active}
                  onClick={() => onPlay(track, tracks)}
                >
                  {active && playing ? <Pause size={15} /> : <Play size={15} fill="currentColor" />}
                </IconButton>
                <IconButton
                  label={isFav ? `Remove ${track.title} from favourites` : `Add ${track.title} to favourites`}
                  active={isFav}
                  onClick={() => onToggleFavorite(track.id)}
                >
                  <Heart size={15} fill={isFav ? 'currentColor' : 'none'} />
                </IconButton>
                <TrackContextMenu
                  track={track}
                  isFavorite={isFav}
                  playlists={playlists}
                  onPlay={(t) => onPlay(t, tracks)}
                  onAddNext={onAddNext}
                  onAddToQueue={onAddToQueue}
                  onToggleFavorite={onToggleFavorite}
                  onAddToPlaylist={onAddToPlaylist}
                />
              </div>
            </div>

            <div className="noir-track-row__meta">
              <span className="noir-track-row__title" title={track.title}>
                {track.title}
              </span>
              <span className="noir-track-row__artist" title={`${track.artist} · ${track.album}`}>
                {track.artist} · {formatDuration(track.durationSec)}
              </span>
            </div>

            <div className="noir-track-row__badges" style={{ flexWrap: 'wrap' }}>
              <span className="noir-badge">{SOURCE_LABELS[track.sourceId]}</span>
              <span className={badgeClass} title={track.quality.qualityNote}>
                {track.quality.label}
              </span>
              {specs ? <span className="noir-badge">{specs}</span> : null}
            </div>
          </article>
        );
      })}
    </div>
  );
}
