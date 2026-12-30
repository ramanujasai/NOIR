import { useMemo, useRef, useState } from 'react';
import { AlertTriangle, FolderOpen, Library, RefreshCw, Search, Upload } from 'lucide-react';
import type { NoirStore, NoirStoreState } from '../../state/useNoirStore';
import {
  isLocalDirectoryPickerSupported,
  isLocalFilePickerSupported,
  type LocalTrackAccessState,
} from '../../sources/localAdapter';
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

const ACCESS_MESSAGES: Record<Exclude<LocalTrackAccessState, 'ready'>, string> = {
  needs_permission: 'Read permission is needed after a reload. Restore access to play this file.',
  denied: 'Read permission was denied. Restore access or re-import the file.',
  missing: 'This file is not connected in this browser. Re-import it from your device.',
};

export function LibraryView({ state, store }: LibraryViewProps) {
  const [filterText, setFilterText] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);
  const pickerSupported = isLocalFilePickerSupported();
  const directorySupported = isLocalDirectoryPickerSupported();
  const importSummary = state.libraryImport;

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

  const accessIssues = useMemo(
    () =>
      state.libraryTracks
        .map((track) => ({ track, access: state.localTrackAccess[track.id] }))
        .filter(
          (item): item is { track: (typeof state.libraryTracks)[number]; access: Exclude<LocalTrackAccessState, 'ready'> } =>
            item.access !== undefined && item.access !== 'ready',
        ),
    [state.libraryTracks, state.localTrackAccess],
  );

  function openFilePicker() {
    if (pickerSupported) {
      handleStoreAction(store.pickLocalFiles(), store, 'Failed to import local audio files.');
    } else {
      fileInputRef.current?.click();
    }
  }

  function openDirectoryPicker() {
    handleStoreAction(store.pickLocalDirectory(), store, 'Failed to import local audio folder.');
  }

  return (
    <div className="noir-section">
      <div className="noir-section__header" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
        <div>
          <h1 className="noir-view-title">Your Library</h1>
          <p className="noir-muted">
            {state.libraryTracks.length} track{state.libraryTracks.length === 1 ? '' : 's'} saved in IndexedDB
          </p>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
          <Button variant="primary" onClick={openFilePicker}>
            <Upload size={15} /> Import files
          </Button>
          {directorySupported ? (
            <Button variant="secondary" onClick={openDirectoryPicker}>
              <FolderOpen size={15} /> Import folder
            </Button>
          ) : null}
        </div>
        <input
          ref={fileInputRef}
          type="file"
          accept="audio/*,.flac,.wav,.wave,.aif,.aiff,.alac,.mp3,.aac,.m4a,.ogg,.oga,.opus,.wma"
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

      {importSummary.status !== 'idle' ? (
        <div
          className={['noir-import-summary', importSummary.status === 'error' ? 'is-error' : ''].filter(Boolean).join(' ')}
          role={importSummary.status === 'error' ? 'alert' : 'status'}
        >
          {importSummary.status === 'importing' ? (
            <span>Importing files...</span>
          ) : (
            <span>
              Imported {importSummary.imported} · Skipped {importSummary.skipped} · Failed {importSummary.failed}
            </span>
          )}
          {importSummary.errors.length > 0 ? (
            <ul className="noir-import-summary__errors">
              {importSummary.errors.map((error, index) => (
                <li key={`${error.code}-${index}`}>{error.message}</li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      {accessIssues.length > 0 ? (
        <div className="noir-access-panel">
          <div className="noir-access-panel__header">
            <AlertTriangle size={16} />
            <span>
              {`${accessIssues.length} local file${accessIssues.length === 1 ? '' : 's'} ${accessIssues.length === 1 ? 'needs' : 'need'} attention`}
            </span>
          </div>
          <p className="noir-muted">
            Browsers may ask for file permission again after a reload. File handles are not available in every browser.
          </p>
          <ul className="noir-access-panel__list">
            {accessIssues.map(({ track, access }) => (
              <li key={track.id} className="noir-access-row">
                <div className="noir-access-row__meta">
                  <span className="noir-access-row__title">{track.title}</span>
                  <span className="noir-access-row__message">{ACCESS_MESSAGES[access]}</span>
                </div>
                {access === 'missing' ? (
                  <Button size="sm" variant="secondary" onClick={openFilePicker}>
                    <Upload size={14} /> Re-import files
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() =>
                      handleStoreAction(
                        store.restoreLocalTrackAccess(track.id),
                        store,
                        'Failed to restore file access.',
                      )
                    }
                  >
                    <RefreshCw size={14} /> Restore access
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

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
              <Button variant="primary" onClick={openFilePicker}>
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
