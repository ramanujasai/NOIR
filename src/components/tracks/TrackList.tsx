import type { Playlist } from '../../types/library';
import type { Track } from '../../types/track';
import { TrackRow } from './TrackRow';

export interface TrackListProps {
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
  onRemove?: (trackId: string) => void;
}

export function TrackList({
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
  onRemove,
}: TrackListProps) {
  const favSet = new Set(favorites);

  return (
    <div className="noir-track-list" role="list">
      {tracks.map((track) => (
        <TrackRow
          key={track.id}
          track={track}
          active={currentTrackId === track.id}
          playing={playing}
          isFavorite={favSet.has(track.id)}
          playlists={playlists}
          onPlay={(selected) => onPlay(selected, tracks)}
          onToggleFavorite={onToggleFavorite}
          onAddNext={onAddNext}
          onAddToQueue={onAddToQueue}
          onAddToPlaylist={onAddToPlaylist}
          onRemove={onRemove}
        />
      ))}
    </div>
  );
}
