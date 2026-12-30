import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import {
  DB_NAME,
  DB_VERSION,
  NoirDatabase,
  NoirStorageError,
  STORE_NAMES,
  checkFileHandlePermission,
  requestFileHandlePermission,
  sanitizeTrackForStorage,
  type FileHandleWithPermissions,
} from '../src/storage/db';
import { detectAudioQuality } from '../src/utils/audioFormat';
import type { Track } from '../src/types/track';

function makeTrack(overrides: Partial<Track> = {}): Track {
  return {
    id: 'local-1',
    sourceId: 'local',
    externalId: '1',
    title: 'Midnight Signal',
    artist: 'Noir Collective',
    album: 'Sessions I',
    durationSec: 215,
    genres: ['ambient', 'electronic'],
    quality: detectAudioQuality({ fileName: 'midnight.flac', sampleRateHz: 44100, bitDepth: 16 }),
    license: {
      name: 'User-imported local file',
      provider: 'local',
      allowDownload: false,
      isVerified: true,
    },
    ...overrides,
  };
}

describe('NoirDatabase (IndexedDB)', () => {
  let idbFactory: IDBFactory;
  let db: NoirDatabase;

  beforeEach(() => {
    idbFactory = new IDBFactory();
    db = new NoirDatabase({ name: DB_NAME, version: DB_VERSION, indexedDB: idbFactory });
  });

  afterEach(async () => {
    await db.close();
    vi.restoreAllMocks();
  });

  it('initializes NOIR database v1 with all required object stores and indexes', async () => {
    const conn = await db.open();
    expect(conn.name).toBe('NOIR');
    expect(conn.version).toBe(1);
    for (const storeName of STORE_NAMES) {
      expect(conn.objectStoreNames.contains(storeName)).toBe(true);
    }

    const tx = conn.transaction(['tracks', 'playlists', 'history', 'handles'], 'readonly');
    expect(tx.objectStore('tracks').indexNames.contains('by_sourceId')).toBe(true);
    expect(tx.objectStore('tracks').indexNames.contains('by_title')).toBe(true);
    expect(tx.objectStore('playlists').indexNames.contains('by_name')).toBe(true);
    expect(tx.objectStore('history').indexNames.contains('by_playedAt')).toBe(true);
    expect(tx.objectStore('handles').indexNames.contains('by_savedAt')).toBe(true);
  });

  it('supports schema upgrades while preserving existing data', async () => {
    await db.addTrack(makeTrack({ id: 't-upgrade', title: 'Persisted Across Upgrade' }));
    await db.close();

    const onUpgrade = vi.fn((upgradedDb: IDBDatabase, oldVersion: number, newVersion: number | null) => {
      if (oldVersion < 2 && !upgradedDb.objectStoreNames.contains('custom_meta')) {
        upgradedDb.createObjectStore('custom_meta', { keyPath: 'id' });
      }
      expect(newVersion).toBe(2);
    });

    const upgraded = new NoirDatabase({
      name: DB_NAME,
      version: 2,
      indexedDB: idbFactory,
      onUpgrade,
    });
    const conn = await upgraded.open();
    expect(onUpgrade).toHaveBeenCalledTimes(1);
    expect(conn.version).toBe(2);
    expect(conn.objectStoreNames.contains('custom_meta')).toBe(true);

    const track = await upgraded.getTrack('t-upgrade');
    expect(track?.title).toBe('Persisted Across Upgrade');
    await upgraded.close();
  });

  it('strips temporary blob: URLs before persisting tracks', async () => {
    const track = makeTrack({
      id: 'local-blob',
      streamUrl: 'blob:http://localhost:5173/abc-123',
      artworkUrl: 'blob:http://localhost:5173/img-456',
      localFileId: 'file-123',
    });
    const sanitized = sanitizeTrackForStorage(track);
    expect(sanitized.streamUrl).toBeUndefined();
    expect(sanitized.artworkUrl).toBeUndefined();

    await db.addTrack(track);
    const loaded = await db.getTrack('local-blob');
    expect(loaded?.streamUrl).toBeUndefined();
    expect(loaded?.artworkUrl).toBeUndefined();
    expect(loaded?.localFileId).toBe('file-123');
  });

  it('performs track CRUD and rejects duplicate ids on addTrack', async () => {
    const t1 = makeTrack({ id: 't-1', title: 'Alpha', sourceId: 'local', addedAt: 100 });
    const t2 = makeTrack({ id: 't-2', title: 'Beta', sourceId: 'archive', addedAt: 200 });

    await db.addTrack(t1);
    await db.addTrack(t2);

    await expect(db.addTrack(t1)).rejects.toMatchObject({
      name: 'NoirStorageError',
      code: 'duplicate',
    });

    expect(await db.getTrack('missing')).toBeNull();
    expect((await db.getAllTracks()).map((t) => t.id)).toEqual(['t-2', 't-1']);
    expect((await db.getAllTracks('archive')).map((t) => t.id)).toEqual(['t-2']);

    const updated = await db.updateTrack('t-1', { title: 'Alpha (Remastered)' });
    expect(updated.title).toBe('Alpha (Remastered)');

    await expect(db.updateTrack('missing', { title: 'Nope' })).rejects.toMatchObject({
      code: 'not_found',
    });

    const upserted = await db.upsertTrack({ ...t1, title: 'Alpha Upserted' });
    expect(upserted.title).toBe('Alpha Upserted');

    const matches = await db.searchTracks('beta');
    expect(matches.map((t) => t.id)).toEqual(['t-2']);

    expect(await db.deleteTrack('missing')).toBe(false);
    expect(await db.deleteTrack('t-2')).toBe(true);
    expect(await db.getTrack('t-2')).toBeNull();
  });

  it('atomically removes track references from favorites, playlists, and handles on deleteTrack', async () => {
    await db.addTrack(makeTrack({ id: 't-a', localFileId: 'fh-a' }));
    await db.addTrack(makeTrack({ id: 't-b', localFileId: 'fh-b' }));
    await db.addTrack(makeTrack({ id: 't-c', localFileId: 'fh-c' }));
    await db.addFavorite('t-b');
    // fake-indexeddb uses structuredClone and cannot clone plain JS functions;
    // real browser FileSystemFileHandle instances are host-serializable.
    const serializableHandle = { name: 'b.flac', kind: 'file' } as unknown as FileHandleWithPermissions;
    await db.saveFileHandle('fh-b', serializableHandle);
    const pl = await db.createPlaylist({ name: 'Late Night', trackIds: ['t-a', 't-b', 't-c'] });

    await db.deleteTrack('t-b');

    expect(await db.getTrack('t-b')).toBeNull();
    expect(await db.isFavorite('t-b')).toBe(false);
    expect(await db.getFileHandle('fh-b')).toBeNull();
    expect((await db.getPlaylist(pl.id))?.trackIds).toEqual(['t-a', 't-c']);
  });

  it('manages playlist CRUD, deduplication, and track ordering', async () => {
    await expect(db.createPlaylist({ name: '   ' })).rejects.toMatchObject({ code: 'invalid_input' });

    const pl = await db.createPlaylist({ name: 'Focus', description: 'Deep listening', trackIds: ['1', '2', '2'] });
    expect(pl.trackIds).toEqual(['1', '2']);

    const afterAdd = await db.addTrackToPlaylist(pl.id, '3');
    expect(afterAdd.trackIds).toEqual(['1', '2', '3']);

    // Duplicate add is a no-op preserving order
    const afterDup = await db.addTrackToPlaylist(pl.id, '1');
    expect(afterDup.trackIds).toEqual(['1', '2', '3']);

    const reordered = await db.reorderPlaylistTracks(pl.id, ['3', '1']);
    expect(reordered.trackIds).toEqual(['3', '1', '2']);

    const removed = await db.removeTrackFromPlaylist(pl.id, '1');
    expect(removed.trackIds).toEqual(['3', '2']);

    const renamed = await db.updatePlaylist(pl.id, { name: 'Focus II' });
    expect(renamed.name).toBe('Focus II');

    await expect(db.updatePlaylist(pl.id, { name: '' })).rejects.toMatchObject({ code: 'invalid_input' });
    expect(await db.deletePlaylist(pl.id)).toBe(true);
    expect(await db.deletePlaylist(pl.id)).toBe(false);
  });

  it('persists favorites and ordered listening history', async () => {
    await db.addFavorite('t-1', 100);
    await db.addFavorite('t-2', 200);
    expect(await db.isFavorite('t-1')).toBe(true);
    expect(await db.isFavorite('t-3')).toBe(false);
    expect(await db.getFavorites()).toEqual(['t-2', 't-1']);

    await db.removeFavorite('t-2');
    expect(await db.getFavorites()).toEqual(['t-1']);

    await db.recordHistory(makeTrack({ id: 't-1', title: 'First' }), 1000);
    await db.recordHistory(makeTrack({ id: 't-2', title: 'Second' }), 2000);
    await db.recordHistory(makeTrack({ id: 't-3', title: 'Third' }), 3000);

    const limited = await db.getHistory(2);
    expect(limited.map((h) => h.trackId)).toEqual(['t-3', 't-2']);
  });

  it('persists settings and clears selected stores without affecting others', async () => {
    await db.saveSetting('volume', 0.65);
    await db.saveSetting('losslessOnly', true);
    expect(await db.getSetting<number>('volume')).toBe(0.65);
    expect(await db.getAllSettings()).toEqual({ volume: 0.65, losslessOnly: true });

    await db.addFavorite('t-1');
    await db.clearStores(['favorites']);
    expect(await db.getFavorites()).toEqual([]);
    expect(await db.getSetting<number>('volume')).toBe(0.65);

    await db.deleteSetting('volume');
    expect(await db.getSetting('volume')).toBeUndefined();
  });

  it('stores file handles and checks/requests permissions safely', async () => {
    // Store a structured-cloneable handle placeholder in IndexedDB (fake-indexeddb cannot clone JS functions).
    const serializableHandle = { name: 'track.flac', kind: 'file' } as unknown as FileHandleWithPermissions;
    await db.saveFileHandle('fh-1', serializableHandle);
    const loaded = await db.getFileHandle('fh-1');
    expect(loaded?.name).toBe('track.flac');

    const mockHandle: FileHandleWithPermissions = {
      name: 'track.flac',
      kind: 'file',
      getFile: async () => new File([], 'track.flac'),
      queryPermission: vi.fn().mockResolvedValue('prompt' as PermissionState),
      requestPermission: vi.fn().mockResolvedValue('granted' as PermissionState),
    };
    expect(await checkFileHandlePermission(mockHandle, 'read')).toBe('prompt');
    expect(await requestFileHandlePermission(mockHandle, 'read')).toBe('granted');

    // Unsupported browser handle without permission methods
    const legacyHandle: FileHandleWithPermissions = {
      getFile: async () => new File([], 'legacy.mp3'),
    };
    expect(await checkFileHandlePermission(legacyHandle, 'read')).toBe('unsupported');
    expect(await requestFileHandlePermission(legacyHandle, 'read')).toBe('unsupported');

    // Denied/throwing permission API fails safely to 'denied'
    const failingHandle: FileHandleWithPermissions = {
      getFile: async () => new File([], 'locked.flac'),
      queryPermission: vi.fn().mockRejectedValue(new Error('Permission error')),
      requestPermission: vi.fn().mockRejectedValue(new Error('User dismissed')),
    };
    expect(await checkFileHandlePermission(failingHandle, 'read')).toBe('denied');
    expect(await requestFileHandlePermission(failingHandle, 'read')).toBe('denied');
  });

  it('retains data across database close and reopen and builds LibrarySnapshot', async () => {
    await db.addTrack(makeTrack({ id: 'persist-1' }));
    await db.addFavorite('persist-1');
    await db.createPlaylist({ name: 'Persistent', trackIds: ['persist-1'] });
    await db.recordHistory(makeTrack({ id: 'persist-1' }), 5000);
    await db.close();

    const reopened = new NoirDatabase({ name: DB_NAME, version: DB_VERSION, indexedDB: idbFactory });
    const snapshot = await reopened.getLibrarySnapshot();
    expect(snapshot.tracks).toHaveLength(1);
    expect(snapshot.favorites).toEqual(['persist-1']);
    expect(snapshot.playlists).toHaveLength(1);
    expect(snapshot.history).toHaveLength(1);
    expect(snapshot.version).toBe(DB_VERSION);
    await reopened.close();
  });

  it('reports NoirStorageError when IndexedDB is unavailable', async () => {
    const unavailableDb = new NoirDatabase({
      name: 'UNAVAILABLE',
      indexedDB: undefined as unknown as IDBFactory,
    });
    const original = globalThis.indexedDB;
    Object.defineProperty(globalThis, 'indexedDB', { value: undefined, configurable: true });
    try {
      await expect(unavailableDb.open()).rejects.toBeInstanceOf(NoirStorageError);
      await expect(unavailableDb.open()).rejects.toMatchObject({ code: 'unavailable' });
    } finally {
      Object.defineProperty(globalThis, 'indexedDB', { value: original, configurable: true });
    }
  });
});
