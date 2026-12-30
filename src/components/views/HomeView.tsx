import { Compass, Heart, History, Library } from 'lucide-react';
import type { NoirStore, NoirStoreState } from '../../state/useNoirStore';
import type { Track } from '../../types/track';
import { handleStoreAction } from '../../utils/async';
import { Button } from '../common/Button';
import { EmptyState } from '../common/EmptyState';
import { TrackList } from '../tracks/TrackList';

export interface HomeViewProps {
  state: NoirStoreState;
  store: NoirStore;
}

export function HomeView({ state, store }: HomeViewProps) {
  const recentTracks: Track[] = [];
  const seen = new Set<string>();
  for (const entry of state.history) {
    if (entry.track && !seen.has(entry.track.id)) {
      seen.add(entry.track.id);
      recentTracks.push(entry.track);
    }
    if (recentTracks.length >= 8) break;
  }

  const favoriteTracks = state.libraryTracks.filter((track) => state.favorites.includes(track.id)).slice(0, 6);

  return (
    <div className="noir-section">
      <div className="noir-section__header">
        <div>
          <h1 className="noir-view-title">NOIR</h1>
          <p className="noir-muted">Focused listening across your local library and open audio sources.</p>
        </div>
        <div className="noir-filter-bar">
          <Button variant="primary" onClick={() => store.setActiveView('discover')}>
            <Compass size={15} /> Discover
          </Button>
          <Button variant="secondary" onClick={() => store.setActiveView('library')}>
            <Library size={15} /> Your Library
          </Button>
        </div>
      </div>

      <section className="noir-section">
        <div className="noir-section__header">
          <h2 className="noir-section-title">Recently Played</h2>
        </div>
        {recentTracks.length === 0 ? (
          <EmptyState
            icon={<History size={20} />}
            title="No listening history yet"
            description="Play tracks from Discover or import local audio files to build your history."
            action={
              <Button variant="secondary" onClick={() => store.setActiveView('discover')}>
                Explore Discover
              </Button>
            }
          />
        ) : (
          <TrackList
            tracks={recentTracks}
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
      </section>

      {favoriteTracks.length > 0 ? (
        <section className="noir-section">
          <div className="noir-section__header">
            <h2 className="noir-section-title">Favorites</h2>
            <Button size="sm" variant="ghost" onClick={() => store.setActiveView('favorites')}>
              <Heart size={13} /> View all
            </Button>
          </div>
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
        </section>
      ) : null}
    </div>
  );
}
