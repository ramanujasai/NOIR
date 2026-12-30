import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { IDBFactory } from 'fake-indexeddb';
import { EmptyState } from '../src/components/common/EmptyState';
import { ErrorState } from '../src/components/common/ErrorState';
import { LoadingState } from '../src/components/common/LoadingState';
import { BottomPlayerBar } from '../src/components/layout/BottomPlayerBar';
import { MobileNav, Sidebar } from '../src/components/layout/Sidebar';
import { TrackRow } from '../src/components/tracks/TrackRow';
import { DiscoverView } from '../src/components/views/DiscoverView';
import { LibraryView } from '../src/components/views/LibraryView';
import { PlaybackEngine } from '../src/audio/PlaybackEngine';
import { SourceManager } from '../src/sources/SourceManager';
import { LocalSourceAdapter } from '../src/sources/localAdapter';
import { NoirStore, useNoirStore } from '../src/state/useNoirStore';
import { NoirDatabase } from '../src/storage/db';
import type { PlaybackState } from '../src/types/library';
import type { Track } from '../src/types/track';
import { detectAudioQuality } from '../src/utils/audioFormat';

function makeTrack(overrides: Partial<Track> = {}): Track {
  return {
    id: 't-1',
    sourceId: 'archive',
    externalId: '1',
    title: 'Silent Room',
    artist: 'Unknown Ensemble',
    album: 'Archive Tape',
    quality: detectAudioQuality({ fileName: 'silent.mp3' }),
    license: {
      name: 'Rights not specified',
      provider: 'archive',
      allowDownload: false,
      isVerified: false,
    },
    ...overrides,
  };
}

function makePlaybackState(overrides: Partial<PlaybackState> = {}): PlaybackState {
  return {
    status: 'idle',
    currentTrack: null,
    queue: [],
    originalQueue: [],
    currentIndex: -1,
    currentTime: 0,
    duration: 0,
    volume: 0.8,
    muted: false,
    shuffle: false,
    repeat: 'off',
    error: null,
    ...overrides,
  };
}

describe('NOIR UI components', () => {
  it('renders Sidebar and MobileNav with active navigation state', () => {
    const onSelect = vi.fn();
    render(
      <>
        <Sidebar activeView="discover" onSelectView={onSelect} />
        <MobileNav activeView="discover" onSelectView={onSelect} />
      </>,
    );

    const discoverButtons = screen.getAllByRole('button', { name: /Discover/i });
    expect(discoverButtons[0]).toHaveAttribute('aria-current', 'page');

    fireEvent.click(screen.getAllByRole('button', { name: /Your Library/i })[0]!);
    expect(onSelect).toHaveBeenCalledWith('library');
  });

  it('renders TrackRow honestly without fabricating missing metadata', () => {
    const onPlay = vi.fn();
    const onFav = vi.fn();
    const track = makeTrack();

    render(
      <TrackRow
        track={track}
        active={false}
        playing={false}
        isFavorite={false}
        onPlay={onPlay}
        onToggleFavorite={onFav}
      />,
    );

    expect(screen.getByText('Silent Room')).toBeInTheDocument();
    expect(screen.getByText('MP3 · Lossy')).toBeInTheDocument();
    expect(screen.getByText('--:--')).toBeInTheDocument();
    expect(screen.queryByText(/kbps/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/kHz/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Play Silent Room/i }));
    expect(onPlay).toHaveBeenCalledWith(track);

    fireEvent.click(screen.getByRole('button', { name: /Add Silent Room to favourites/i }));
    expect(onFav).toHaveBeenCalledWith('t-1');
  });

  it('renders EmptyState, LoadingState, and ErrorState with accessible roles', () => {
    const onDismiss = vi.fn();
    render(
      <>
        <EmptyState title="Nothing here" description="Add music to begin." />
        <LoadingState message="Fetching..." />
        <ErrorState message="Network error" onDismiss={onDismiss} />
      </>,
    );

    expect(screen.getByText('Nothing here')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Fetching...');
    expect(screen.getByRole('alert')).toHaveTextContent('Network error');

    fireEvent.click(screen.getByRole('button', { name: /Dismiss error/i }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('reflects PlaybackState in BottomPlayerBar and triggers controls', () => {
    const onTogglePlay = vi.fn();
    const onToggleQueue = vi.fn();
    const onCycleRepeat = vi.fn();

    render(
      <BottomPlayerBar
        playback={makePlaybackState({
          status: 'playing',
          currentTrack: makeTrack({ title: 'Active Track', durationSec: 120 }),
          currentTime: 30,
          duration: 120,
          shuffle: true,
          repeat: 'all',
        })}
        queueOpen={false}
        onTogglePlayPause={onTogglePlay}
        onPrevious={vi.fn()}
        onNext={vi.fn()}
        onSeek={vi.fn()}
        onVolumeChange={vi.fn()}
        onToggleMute={vi.fn()}
        onToggleShuffle={vi.fn()}
        onCycleRepeat={onCycleRepeat}
        onToggleQueue={onToggleQueue}
      />,
    );

    expect(screen.getByText('Active Track')).toBeInTheDocument();
    expect(screen.getByText('0:30')).toBeInTheDocument();
    expect(screen.getByText('2:00')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Disable shuffle/i })).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
    expect(onTogglePlay).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: /Repeat mode: all/i }));
    expect(onCycleRepeat).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: /Open queue/i }));
    expect(onToggleQueue).toHaveBeenCalledTimes(1);
  });

  it('updates DiscoverView search and filter UI state via store', () => {
    const db = new NoirDatabase({ name: 'NOIR_UI_TEST', indexedDB: new IDBFactory() });
    const sourceManager = new SourceManager();
    const audio = document.createElement('audio');
    const engine = new PlaybackEngine({ audioElement: audio });
    const store = new NoirStore({ db, sourceManager, playbackEngine: engine });

    render(<DiscoverView state={store.getSnapshot()} store={store} />);

    const input = screen.getByRole('textbox', { name: /Search music/i });
    fireEvent.change(input, { target: { value: 'ambient' } });
    expect(store.getSnapshot().searchQuery).toBe('ambient');

    const jamendoChip = screen.getByRole('button', { name: 'Jamendo' });
    expect(jamendoChip).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(jamendoChip);
    expect(store.getSnapshot().activeSources).not.toContain('jamendo');

    store.dispose();
    engine.dispose();
  });

  it('renders LibraryView empty state with import action', () => {
    const db = new NoirDatabase({ name: 'NOIR_UI_LIB_TEST', indexedDB: new IDBFactory() });
    const store = new NoirStore({
      db,
      sourceManager: new SourceManager(),
      playbackEngine: new PlaybackEngine({ audioElement: document.createElement('audio') }),
    });

    render(<LibraryView state={store.getSnapshot()} store={store} />);
    expect(screen.getByText('Your library is empty')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Import audio files/i })).toBeInTheDocument();

    // Without the File System Access API, the import button opens the standard file input.
    const clickSpy = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => undefined);
    fireEvent.click(screen.getByRole('button', { name: /Import audio files/i }));
    expect(clickSpy).toHaveBeenCalledTimes(1);
    clickSpy.mockRestore();

    store.dispose();
  });

  it('shows import counts and errors in LibraryView', async () => {
    const db = new NoirDatabase({ name: 'NOIR_UI_IMPORT_TEST', indexedDB: new IDBFactory() });
    const adapter = new LocalSourceAdapter({ db, createObjectUrl: () => 'blob:ui/1', revokeObjectUrl: vi.fn() });
    const sourceManager = new SourceManager();
    sourceManager.registerSource(adapter);
    const store = new NoirStore({
      db,
      sourceManager,
      localAdapter: adapter,
      playbackEngine: new PlaybackEngine({ audioElement: document.createElement('audio'), localAdapter: adapter }),
    });
    await store.init();
    const good = new File([new Uint8Array(64)], 'Good.mp3', { type: 'audio/mpeg' });
    const bad = new File(['text'], 'Notes.txt', { type: 'text/plain' });
    await store.importLocalFiles([good, bad, good]);

    render(<LibraryView state={store.getSnapshot()} store={store} />);
    expect(screen.getByText(/Imported 1.*Skipped 1.*Failed 1/)).toBeInTheDocument();
    expect(screen.getByText(/Unsupported audio file format/i)).toBeInTheDocument();

    adapter.dispose();
    store.dispose();
  });

  it('shows a recovery action for local files that need permission', async () => {
    const db = new NoirDatabase({ name: 'NOIR_UI_ACCESS_TEST', indexedDB: new IDBFactory() });
    const adapter = new LocalSourceAdapter({ db, createObjectUrl: () => 'blob:ui/1', revokeObjectUrl: vi.fn() });
    const sourceManager = new SourceManager();
    sourceManager.registerSource(adapter);
    const store = new NoirStore({
      db,
      sourceManager,
      localAdapter: adapter,
      playbackEngine: new PlaybackEngine({ audioElement: document.createElement('audio'), localAdapter: adapter }),
    });
    const track = makeTrack({
      id: 'local-access',
      sourceId: 'local',
      externalId: 'lf-access',
      localFileId: 'lf-access',
      streamUrl: undefined,
    });
    await db.addTrack(track);
    const accessSpy = vi.spyOn(adapter, 'getTrackAccess').mockResolvedValue('needs_permission');
    await store.init();

    function Harness() {
      const { state } = useNoirStore(store);
      return <LibraryView state={state} store={store} />;
    }
    render(<Harness />);
    expect(screen.getByText(/1 local file needs attention/i)).toBeInTheDocument();
    const restoreSpy = vi.spyOn(adapter, 'restoreTrackAccess').mockResolvedValue('ready');
    fireEvent.click(screen.getByRole('button', { name: /Restore access/i }));

    await waitFor(() => {
      expect(store.getSnapshot().localTrackAccess[track.id]).toBe('ready');
    });
    expect(restoreSpy).toHaveBeenCalledWith(expect.objectContaining({ id: track.id }));
    expect(accessSpy).toHaveBeenCalled();
    await waitFor(() => {
      expect(screen.queryByText(/needs attention/i)).not.toBeInTheDocument();
    });

    adapter.dispose();
    store.dispose();
  });
});
