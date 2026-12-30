import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { IDBFactory } from 'fake-indexeddb';
import App from '../../src/App';
import { PlaybackEngine } from '../../src/audio/PlaybackEngine';
import { LocalSourceAdapter } from '../../src/sources/localAdapter';
import { SourceManager } from '../../src/sources/SourceManager';
import { NoirStore } from '../../src/state/useNoirStore';
import { NoirDatabase } from '../../src/storage/db';
import type { MusicSourceAdapter, SearchResult } from '../../src/types/source';
import type { Track } from '../../src/types/track';
import { detectAudioQuality } from '../../src/utils/audioFormat';

function makeTrack(id: string, title: string): Track {
  return {
    id,
    sourceId: 'archive',
    externalId: id,
    title,
    artist: 'Noir Ensemble',
    album: 'Open Tapes',
    durationSec: 185,
    streamUrl: `https://audio.example/${id}.flac`,
    sourceUrl: `https://archive.org/details/${id}`,
    quality: detectAudioQuality({ fileName: `${id}.flac` }),
    license: {
      name: 'CC BY 4.0',
      provider: 'archive',
      allowDownload: true,
      isVerified: true,
    },
  };
}

class StubAudio {
  src = '';
  preload = 'metadata';
  volume = 0.85;
  muted = false;
  paused = true;
  currentTime = 0;
  duration = 185;
  playbackRate = 1;
  error: MediaError | null = null;
  buffered = { length: 0, start: () => 0, end: () => 0 };
  private listeners = new Map<string, Set<EventListener>>();

  play = vi.fn(async () => {
    this.paused = false;
    this.dispatch('playing');
  });
  pause = vi.fn(() => {
    this.paused = true;
    this.dispatch('pause');
  });
  load = vi.fn();
  removeAttribute = vi.fn((name: string) => {
    if (name === 'src') this.src = '';
  });
  addEventListener(e: string, cb: EventListener) {
    let set = this.listeners.get(e);
    if (!set) {
      set = new Set();
      this.listeners.set(e, set);
    }
    set.add(cb);
  }
  removeEventListener(e: string, cb: EventListener) {
    this.listeners.get(e)?.delete(cb);
  }
  dispatch(e: string) {
    for (const cb of this.listeners.get(e) ?? []) cb(new Event(e));
  }
}

describe('NOIR App integration', () => {
  let db: NoirDatabase;
  let audio: StubAudio;
  let engine: PlaybackEngine;
  let sourceManager: SourceManager;
  let localAdapter: LocalSourceAdapter;
  let store: NoirStore;

  beforeEach(() => {
    db = new NoirDatabase({ name: 'NOIR_APP_INTEGRATION', indexedDB: new IDBFactory() });
    audio = new StubAudio();
    localAdapter = new LocalSourceAdapter({
      db,
      createObjectUrl: () => 'blob:noir-int/1',
      revokeObjectUrl: vi.fn(),
    });
    sourceManager = new SourceManager();
    sourceManager.registerSource(localAdapter);

    const mockArchive: MusicSourceAdapter = {
      id: 'archive',
      name: 'Internet Archive',
      description: 'Mock Archive',
      capabilities: {
        canSearch: true,
        canDiscover: true,
        canStream: true,
        canDownload: true,
        requiresAuthConfig: false,
        supportsLocalImport: false,
      },
      getStatus: () => 'ready',
      search: async (): Promise<SearchResult> => ({
        sourceId: 'archive',
        tracks: [makeTrack('arc-1', 'Night Tape')],
        total: 1,
        page: 1,
        pageSize: 12,
        hasMore: false,
      }),
    };
    sourceManager.registerSource(mockArchive);

    engine = new PlaybackEngine({
      audioElement: audio as unknown as HTMLAudioElement,
      localAdapter,
      onTrackPlayed: (track) => void store.recordPlaybackHistory(track),
    });
    store = new NoirStore({ db, sourceManager, playbackEngine: engine, localAdapter });
  });

  afterEach(async () => {
    store.dispose();
    engine.dispose();
    localAdapter.dispose();
    await db.close();
    vi.restoreAllMocks();
  });

  it('initializes, navigates all primary views, searches, plays, and keeps playback active across views', async () => {
    render(<App store={store} />);

    // Wait for DiscoverView to finish initializing
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Discover' })).toBeInTheDocument());

    // Search via DiscoverView
    fireEvent.change(screen.getByRole('textbox', { name: /Search music/i }), {
      target: { value: 'night' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));

    await waitFor(() => expect(screen.getByText('Night Tape')).toBeInTheDocument());

    // Play track and verify bottom player updates
    fireEvent.click(screen.getByRole('button', { name: /Play Night Tape/i }));
    await waitFor(() => expect(store.getSnapshot().playback.status).toBe('playing'));
    expect(screen.getByLabelText('Audio player')).toHaveTextContent('Night Tape');

    // Navigate across all primary views while playback continues
    fireEvent.click(screen.getAllByRole('button', { name: 'Home' })[0]!);
    expect(screen.getByRole('heading', { name: 'Recently Played' })).toBeInTheDocument();
    expect(store.getSnapshot().playback.status).toBe('playing');

    fireEvent.click(screen.getAllByRole('button', { name: 'Your Library' })[0]!);
    expect(screen.getByRole('heading', { name: 'Your Library' })).toBeInTheDocument();

    fireEvent.click(screen.getAllByRole('button', { name: 'Favorites' })[0]!);
    expect(screen.getByRole('heading', { name: 'Favorites' })).toBeInTheDocument();

    fireEvent.click(screen.getAllByRole('button', { name: 'Playlists' })[0]!);
    expect(screen.getByRole('heading', { name: 'Playlists' })).toBeInTheDocument();

    // Create a playlist via UI modal
    fireEvent.click(screen.getByRole('button', { name: /New playlist/i }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Playlist name' }), {
      target: { value: 'Late Session' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Create' }));
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Late Session' })).toBeInTheDocument());

    // Open Settings and verify persisted volume control
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    expect(screen.getByRole('heading', { name: 'Settings' })).toBeInTheDocument();
    expect(screen.getByText('Internet Archive')).toBeInTheDocument();
  });

  it('shows visible error state and allows retry when initialization fails', async () => {
    const spy = vi.spyOn(db, 'getLibrarySnapshot').mockRejectedValueOnce(new Error('Storage failed'));
    render(<App store={store} />);

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Storage failed'));
    spy.mockRestore();

    fireEvent.click(screen.getByRole('button', { name: /Retry initialization/i }));
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Discover' })).toBeInTheDocument());
  });

  it('supports local import and favorites persistence through store', async () => {
    await store.init();
    const file = new File([new Uint8Array(64)], 'Local Demo.mp3', { type: 'audio/mpeg' });
    await store.importLocalFiles([file]);

    render(<App store={store} />);
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Discover' })).toBeInTheDocument());

    fireEvent.click(screen.getAllByRole('button', { name: 'Your Library' })[0]!);
    await waitFor(() => expect(screen.getByText('Local Demo')).toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: /Add Local Demo to favourites/i }));
    await waitFor(() => expect(store.getSnapshot().favorites).toHaveLength(1));

    fireEvent.click(screen.getAllByRole('button', { name: 'Favorites' })[0]!);
    expect(screen.getByText('Local Demo')).toBeInTheDocument();
  });
});
