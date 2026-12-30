import { useMemo, useRef, useState } from 'react';
import { Library, Search, Upload } from 'lucide-react';
import type { NoirStore, NoirStoreState } from '../../state/useNoirStore';
import { handleStoreAction } from '../../utils/async';
import { Button } from '../common/Button';
import { EmptyState } from '../common/EmptyState';
import { Input } from '../common/Input';
import { LoadingState } from '../common/LoadingState';
import { TrackList } from '../tracks/TrackList';

export interface LibraryViewProps {
  state: NoirStoreState;
  store: NoirStore;
}

export function LibraryView({ state, store }: LibraryViewProps) {
  const [filterText, setFilterText] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  const filteredTracks = useMemo(() => {
    const term = filterText.trim().toLowerCase();
    if (!term) return state.libraryTracks;
    return state.libraryTracks.filter(
      (track) =>
        track.title.toLowerCase().includes(term) ||
        track.artist.toLowerCase().includes(term) ||
        track.album.toLowerCase().includes(term),
    );
  }, [filterText, state.libraryTracks]);

  return (
    <div className="noir-section">
      <div className="noir-section__header">
        <div>
          <h1 className="noir-view-title">Your Library</h1>
          <p className="noir-muted">
            {state.libraryTracks.length} track{state.libraryTracks.length === 1 ? '' : 's'} saved in IndexedDB
          </p>
        </div>
        <Button variant="primary" onClick={() => fileInputRef.current?.click()}>
          <Upload size={15} /> Import files
        </Button>
        <input
          ref={fileInputRef}
          type="file"
          accept="audio/*,.flac,.wav,.wave,.aif,.aiff,.alac,.mp3,.aac,.m4a,.ogg,.oga,.opus"
          multiple
          hidden
          onChange={(event) => {
            const files = event.target.files;
            if (files && files.length > 0) {
              handleStoreAction(store.importLocalFiles(files), store, 'Failed to import local audio files.');
            }
            event.target.value = '';
          }}
        />
      </div>

      {state.libraryTracks.length > 0 ? (
        <Input
          icon={<Search size={16} />}
          value={filterText}
          onChange={(event) => setFilterText(event.target.value)}
          placeholder="Filter your library..."
          aria-label="Filter library"
        />
      ) : null}

      {state.libraryLoading ? (
        <LoadingState message="Updating library..." />
      ) : filteredTracks.length === 0 ? (
        <EmptyState
          icon={<Library size={20} />}
          title={state.libraryTracks.length === 0 ? 'Your library is empty' : 'No matching tracks'}
          description={
            state.libraryTracks.length === 0
              ? 'Import local FLAC, WAV, MP3, AAC, M4A, OGG, or Opus files from your device.'
              : 'Try a different filter term.'
          }
          action={
            state.libraryTracks.length === 0 ? (
              <Button variant="primary" onClick={() => fileInputRef.current?.click()}>
                <Upload size={15} /> Import audio files
              </Button>
            ) : undefined
          }
        />
      ) : (
        <TrackList
          tracks={filteredTracks}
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
          onRemove={(id) => handleStoreAction(store.removeLibraryTrack(id), store, 'Failed to remove track.')}
        />
      )}
    </div>
  );
}
