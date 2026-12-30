import { useState, type FormEvent } from 'react';
import { AlertCircle, Compass, Grid, List, Search } from 'lucide-react';
import type { NoirStore, NoirStoreState } from '../../state/useNoirStore';
import type { SearchSortBy } from '../../types/source';
import type { SourceId } from '../../types/track';
import { handleStoreAction } from '../../utils/async';
import { Button } from '../common/Button';
import { EmptyState } from '../common/EmptyState';
import { ErrorState } from '../common/ErrorState';
import { IconButton } from '../common/IconButton';
import { Input } from '../common/Input';
import { LoadingState } from '../common/LoadingState';
import { TrackGrid } from '../tracks/TrackGrid';
import { TrackList } from '../tracks/TrackList';

const SOURCE_OPTIONS: Array<{ id: SourceId; label: string }> = [
  { id: 'local', label: 'Local' },
  { id: 'jamendo', label: 'Jamendo' },
  { id: 'archive', label: 'Internet Archive' },
];

export interface DiscoverViewProps {
  state: NoirStoreState;
  store: NoirStore;
}

export function DiscoverView({ state, store }: DiscoverViewProps) {
  const [layout, setLayout] = useState<'list' | 'grid'>('list');

  function toggleSource(sourceId: SourceId) {
    const exists = state.activeSources.includes(sourceId);
    const next = exists
      ? state.activeSources.filter((id) => id !== sourceId)
      : [...state.activeSources, sourceId];
    store.setActiveSources(next);
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    handleStoreAction(store.search(state.searchQuery, { page: 1 }), store, 'Failed to search music sources.');
  }

  return (
    <div className="noir-section">
      <div className="noir-section__header">
        <div>
          <h1 className="noir-view-title">Discover</h1>
          <p className="noir-muted">Search across Local, Jamendo, and Internet Archive sources.</p>
        </div>
        <div className="noir-filter-bar">
          <IconButton
            label="List view"
            active={layout === 'list'}
            onClick={() => setLayout('list')}
          >
            <List size={16} />
          </IconButton>
          <IconButton
            label="Grid view"
            active={layout === 'grid'}
            onClick={() => setLayout('grid')}
          >
            <Grid size={16} />
          </IconButton>
        </div>
      </div>

      <form onSubmit={handleSubmit} className="noir-filter-bar" style={{ flexWrap: 'nowrap' }}>
        <Input
          icon={<Search size={16} />}
          value={state.searchQuery}
          onChange={(event) => store.setSearchQuery(event.target.value)}
          placeholder="Search tracks, artists, or archive recordings..."
          aria-label="Search music"
        />
        <Button type="submit" variant="primary" disabled={state.searchLoading}>
          Search
        </Button>
      </form>

      <div className="noir-filter-bar">
        {SOURCE_OPTIONS.map((src) => {
          const active = state.activeSources.includes(src.id);
          return (
            <button
              key={src.id}
              type="button"
              className={['noir-chip', active ? 'is-active' : ''].filter(Boolean).join(' ')}
              aria-pressed={active}
              onClick={() => toggleSource(src.id)}
            >
              {src.label}
            </button>
          );
        })}

        <button
          type="button"
          className={['noir-chip', state.losslessOnly ? 'is-active' : ''].filter(Boolean).join(' ')}
          aria-pressed={state.losslessOnly}
          onClick={() => handleStoreAction(store.setLosslessOnly(!state.losslessOnly), store, 'Failed to save filter preference.')}
        >
          Lossless only
        </button>

        <select
          className="noir-select"
          aria-label="Sort results"
          value={state.sortBy}
          onChange={(event) => handleStoreAction(store.setSortBy(event.target.value as SearchSortBy), store, 'Failed to save sort preference.')}
        >
          <option value="relevance">Sort: Provider order</option>
          <option value="quality">Sort: Audio quality</option>
          <option value="title">Sort: Title</option>
          <option value="artist">Sort: Artist</option>
          <option value="duration">Sort: Duration</option>
          <option value="source">Sort: Source</option>
        </select>
      </div>

      {state.discoveryErrors.length > 0 ? (
        <div className="noir-section" style={{ gap: 8 }}>
          {state.discoveryErrors.map((err, idx) => (
            <ErrorState key={`${err.sourceId}-${err.code}-${idx}`} message={`${err.sourceId}: ${err.message}`} />
          ))}
        </div>
      ) : null}

      {state.discoveryWarnings.length > 0 ? (
        <div className="noir-warning-banner" role="status">
          <AlertCircle size={15} />
          <span>{state.discoveryWarnings.join(' · ')}</span>
        </div>
      ) : null}

      {state.searchLoading && state.searchResults.length === 0 ? (
        <LoadingState message="Searching enabled sources..." />
      ) : state.searchResults.length === 0 ? (
        <EmptyState
          icon={<Compass size={20} />}
          title="Search the open catalogue"
          description="Enter an artist, track, or keyword to query Local, Jamendo, and Internet Archive. Only verified lossless containers are marked lossless."
        />
      ) : layout === 'list' ? (
        <TrackList
          tracks={state.searchResults}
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
      ) : (
        <TrackGrid
          tracks={state.searchResults}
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

      {state.searchHasMore ? (
        <div style={{ display: 'flex', justifyContent: 'center' }}>
          <Button
            variant="secondary"
            disabled={state.searchLoading}
            onClick={() =>
              handleStoreAction(
                store.search(state.searchQuery, { page: state.searchPage + 1 }),
                store,
                'Failed to load more results.',
              )
            }
          >
            {state.searchLoading ? 'Loading...' : 'Load more'}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
