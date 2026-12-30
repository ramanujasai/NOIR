import { Heart } from 'lucide-react';
import type { NoirStore, NoirStoreState } from '../../state/useNoirStore';
import { handleStoreAction } from '../../utils/async';
import { EmptyState } from '../common/EmptyState';
import { TrackList } from '../tracks/TrackList';

export interface FavoritesViewProps {
  state: NoirStoreState;
  store: NoirStore;
}

export function FavoritesView({ state, store }: FavoritesViewProps) {
  const favSet = new Set(state.favorites);
  const favoriteTracks = state.libraryTracks.filter((track) => favSet.has(track.id));

  return (
    <div className="noir-section">
      <div>
        <h1 className="noir-view-title">Favorites</h1>
        <p className="noir-muted">
          {favoriteTracks.length} track{favoriteTracks.length === 1 ? '' : 's'}
        </p>
      </div>

      {favoriteTracks.length === 0 ? (
        <EmptyState
          icon={<Heart size={20} />}
          title="No favorites yet"
          description="Select the heart icon on any track to keep it here."
        />
      ) : (
        <TrackList
          tracks={favoriteTracks}
          currentTrackId={state.playback.currentTrack?.id}
          playing={state.playback.status === 'playing'}
          favorites={state.favorites}
          playlists={state.playlists}
          onPlay={(track, queue) => handleStoreAction(store.playTrack(track, queue), store, 'Failed to play track.')}
          onToggleFavorite={(id) => handleStoreAction(store.toggleFavorite(id), store, 'Failed to update favourites.')}
          onAddNext={(track) => store.addNext(track)}
          onAddToQueue={(track) => store.addToQueue(track)}
          onAddToPlaylist={(playlistId, track) =>
            handleStoreAction(store.addTrackToPlaylist(playlistId, track), store, 'Failed to add track to playlist.')
          }
        />
      )}
    </div>
  );
}
