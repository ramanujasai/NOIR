import { useEffect, useState } from 'react';
import { Button } from './components/common/Button';
import { ErrorBoundary } from './components/common/ErrorBoundary';
import { ErrorState } from './components/common/ErrorState';
import { LoadingState } from './components/common/LoadingState';
import { AppLayout } from './components/layout/AppLayout';
import { QueuePanel } from './components/player/QueuePanel';
import { DiscoverView } from './components/views/DiscoverView';
import { FavoritesView } from './components/views/FavoritesView';
import { HomeView } from './components/views/HomeView';
import { LibraryView } from './components/views/LibraryView';
import { PlaylistsView } from './components/views/PlaylistsView';
import { SettingsView } from './components/views/SettingsView';
import { noirStore, useNoirStore, type NoirStore } from './state/useNoirStore';
import { handleStoreAction } from './utils/async';

export interface AppProps {
  store?: NoirStore;
}

function NoirAppShell({ store = noirStore }: AppProps) {
  const { state } = useNoirStore(store);
  const [queueOpen, setQueueOpen] = useState(false);

  useEffect(() => {
    handleStoreAction(store.init(), store, 'Failed to initialize NOIR.');
  }, [store]);

  function renderView() {
    switch (state.activeView) {
      case 'home':
        return <HomeView state={state} store={store} />;
      case 'discover':
      case 'search':
      case 'sources':
        return <DiscoverView state={state} store={store} />;
      case 'library':
        return <LibraryView state={state} store={store} />;
      case 'favorites':
        return <FavoritesView state={state} store={store} />;
      case 'playlists':
        return <PlaylistsView state={state} store={store} />;
      case 'settings':
        return <SettingsView state={state} store={store} />;
      default:
        return <HomeView state={state} store={store} />;
    }
  }

  return (
    <>
      <AppLayout
        activeView={state.activeView}
        onSelectView={store.setActiveView}
        playback={state.playback}
        queueOpen={queueOpen}
        onToggleQueue={() => setQueueOpen((prev) => !prev)}
        onTogglePlayPause={() => handleStoreAction(store.togglePlayPause(), store, 'Failed to toggle playback.')}
        onPrevious={() => handleStoreAction(store.playPrevious(), store, 'Failed to play previous track.')}
        onNext={() => handleStoreAction(store.playNext(), store, 'Failed to play next track.')}
        onSeek={(positionSec) => store.seek(positionSec)}
        onVolumeChange={(volume) => handleStoreAction(store.setVolume(volume), store, 'Failed to update volume.')}
        onToggleMute={() => store.toggleMute()}
        onToggleShuffle={() => handleStoreAction(store.setShuffle(!state.playback.shuffle), store, 'Failed to update shuffle mode.')}
        onCycleRepeat={() => {
          const next =
            state.playback.repeat === 'off'
              ? 'all'
              : state.playback.repeat === 'all'
                ? 'one'
                : 'off';
          handleStoreAction(store.setRepeatMode(next), store, 'Failed to update repeat mode.');
        }}
      >
        {state.initStatus === 'error' ? (
          <div className="noir-section">
            <ErrorState message={state.storageError ?? 'Failed to initialize NOIR storage.'} />
            <div>
              <Button
                variant="primary"
                onClick={() => handleStoreAction(store.init(), store, 'Failed to initialize NOIR.')}
              >
                Retry initialization
              </Button>
            </div>
          </div>
        ) : state.initStatus === 'idle' || state.initStatus === 'loading' ? (
          <LoadingState message="Initializing NOIR..." />
        ) : (
          <>
            {state.storageError ? (
              <ErrorState message={state.storageError} onDismiss={() => store.clearStorageError()} />
            ) : null}
            {state.playback.error ? (
              <ErrorState message={`Playback error: ${state.playback.error.message}`} />
            ) : null}
            {renderView()}
          </>
        )}
      </AppLayout>

      <QueuePanel
        open={queueOpen}
        queue={state.playback.queue}
        currentIndex={state.playback.currentIndex}
        onClose={() => setQueueOpen(false)}
        onPlayTrack={(track) => handleStoreAction(store.playTrack(track), store, 'Failed to play track.')}
        onRemoveTrack={(trackId) => store.removeFromQueue(trackId)}
        onClearQueue={() => store.clearQueue()}
      />
    </>
  );
}

export default function App({ store = noirStore }: AppProps) {
  return (
    <ErrorBoundary>
      <NoirAppShell store={store} />
    </ErrorBoundary>
  );
}
