import type { HistoryEntry, LibrarySnapshot, Playlist } from '../types/library';
import type { SourceId, Track } from '../types/track';

export const DB_NAME = 'NOIR';
export const DB_VERSION = 1;

export const STORE_NAMES = [
  'tracks',
  'playlists',
  'favorites',
  'history',
  'settings',
  'handles',
] as const;

export type StoreName = (typeof STORE_NAMES)[number];

export type StorageErrorCode =
  | 'unavailable'
  | 'open_failed'
  | 'duplicate'
  | 'not_found'
  | 'transaction_failed'
  | 'invalid_input'
  | 'unknown';

export class NoirStorageError extends Error {
  readonly code: StorageErrorCode;
  readonly cause?: unknown;

  constructor(code: StorageErrorCode, message: string, cause?: unknown) {
    super(message);
    this.name = 'NoirStorageError';
    this.code = code;
    this.cause = cause;
  }
}

export interface FavoriteRecord {
  trackId: string;
  addedAt: number;
}

export interface SettingRecord<T = unknown> {
  key: string;
  value: T;
  updatedAt: number;
}

export type PermissionMode = 'read' | 'readwrite';
export type HandlePermissionState = 'granted' | 'prompt' | 'denied' | 'unsupported';

export interface FileHandleWithPermissions {
  name?: string;
  kind?: string;
  getFile(): Promise<File>;
  queryPermission?(descriptor?: { mode?: PermissionMode }): Promise<PermissionState>;
  requestPermission?(descriptor?: { mode?: PermissionMode }): Promise<PermissionState>;
}

export interface StoredFileHandleRecord {
  localFileId: string;
  handle: FileHandleWithPermissions;
  savedAt: number;
}

export interface NoirDatabaseOptions {
  name?: string;
  version?: number;
  indexedDB?: IDBFactory;
  onUpgrade?: (db: IDBDatabase, oldVersion: number, newVersion: number | null, tx: IDBTransaction) => void;
}

function isBlobUrl(url?: string): boolean {
  return typeof url === 'string' && url.trim().toLowerCase().startsWith('blob:');
}

/**
 * Strips temporary session object URLs (`blob:`) before persisting track metadata.
 * Local files must be re-resolved from an active File / FileSystemFileHandle.
 */
export function sanitizeTrackForStorage(track: Track): Track {
  const sanitized: Track = {
    ...track,
    quality: { ...track.quality },
    license: { ...track.license },
  };
  if (isBlobUrl(sanitized.streamUrl)) {
    delete sanitized.streamUrl;
  }
  if (isBlobUrl(sanitized.artworkUrl)) {
    delete sanitized.artworkUrl;
  }
  return sanitized;
}

function requestToPromise<T>(request: IDBRequest<T>, context: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => {
      const err = request.error;
      if (err?.name === 'ConstraintError') {
        reject(new NoirStorageError('duplicate', `${context}: record already exists.`, err));
        return;
      }
      reject(new NoirStorageError('transaction_failed', `${context}: ${err?.message ?? 'IndexedDB request failed.'}`, err));
    };
  });
}

function waitForTransaction(tx: IDBTransaction, context: string): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => {
      const err = tx.error;
      if (err?.name === 'ConstraintError') {
        reject(new NoirStorageError('duplicate', `${context}: constraint violation.`, err));
        return;
      }
      reject(new NoirStorageError('transaction_failed', `${context}: ${err?.message ?? 'Transaction failed.'}`, err));
    };
    tx.onabort = () => {
      const err = tx.error;
      if (err?.name === 'ConstraintError') {
        reject(new NoirStorageError('duplicate', `${context}: transaction aborted due to duplicate key.`, err));
        return;
      }
      reject(new NoirStorageError('transaction_failed', `${context}: transaction aborted.`, err));
    };
  });
}

async function runWriteRequest<T>(tx: IDBTransaction, request: IDBRequest<T>, context: string): Promise<T> {
  const done = waitForTransaction(tx, context);
  // Prevent an unhandled rejection if `request` rejects before `done` is awaited;
  // the original error is always rethrown to the caller.
  done.catch(() => undefined);
  const result = await requestToPromise(request, context);
  await done;
  return result;
}

function applyBaseSchema(db: IDBDatabase): void {
  if (!db.objectStoreNames.contains('tracks')) {
    const tracks = db.createObjectStore('tracks', { keyPath: 'id' });
    tracks.createIndex('by_sourceId', 'sourceId', { unique: false });
    tracks.createIndex('by_title', 'title', { unique: false });
    tracks.createIndex('by_addedAt', 'addedAt', { unique: false });
  }
  if (!db.objectStoreNames.contains('playlists')) {
    const playlists = db.createObjectStore('playlists', { keyPath: 'id' });
    playlists.createIndex('by_name', 'name', { unique: false });
    playlists.createIndex('by_updatedAt', 'updatedAt', { unique: false });
  }
  if (!db.objectStoreNames.contains('favorites')) {
    const favorites = db.createObjectStore('favorites', { keyPath: 'trackId' });
    favorites.createIndex('by_addedAt', 'addedAt', { unique: false });
  }
  if (!db.objectStoreNames.contains('history')) {
    const history = db.createObjectStore('history', { keyPath: 'id' });
    history.createIndex('by_playedAt', 'playedAt', { unique: false });
    history.createIndex('by_trackId', 'trackId', { unique: false });
  }
  if (!db.objectStoreNames.contains('settings')) {
    db.createObjectStore('settings', { keyPath: 'key' });
  }
  if (!db.objectStoreNames.contains('handles')) {
    const handles = db.createObjectStore('handles', { keyPath: 'localFileId' });
    handles.createIndex('by_savedAt', 'savedAt', { unique: false });
  }
}

export function isFileHandlePersistenceSupported(): boolean {
  return (
    typeof globalThis !== 'undefined' &&
    typeof globalThis.indexedDB !== 'undefined' &&
    typeof (globalThis as { showOpenFilePicker?: unknown }).showOpenFilePicker === 'function'
  );
}

export async function checkFileHandlePermission(
  handle: FileHandleWithPermissions,
  mode: PermissionMode = 'read',
): Promise<HandlePermissionState> {
  if (!handle || typeof handle.queryPermission !== 'function') {
    return 'unsupported';
  }
  try {
    return await handle.queryPermission({ mode });
  } catch {
    return 'denied';
  }
}

export async function requestFileHandlePermission(
  handle: FileHandleWithPermissions,
  mode: PermissionMode = 'read',
): Promise<HandlePermissionState> {
  if (!handle || typeof handle.requestPermission !== 'function') {
    return 'unsupported';
  }
  try {
    return await handle.requestPermission({ mode });
  } catch {
    return 'denied';
  }
}

export class NoirDatabase {
  private readonly name: string;
  private readonly version: number;
  private readonly customIndexedDB?: IDBFactory;
  private readonly onUpgrade?: NoirDatabaseOptions['onUpgrade'];
  private dbPromise: Promise<IDBDatabase> | null = null;

  constructor(options: NoirDatabaseOptions = {}) {
    this.name = options.name ?? DB_NAME;
    this.version = options.version ?? DB_VERSION;
    this.customIndexedDB = options.indexedDB;
    this.onUpgrade = options.onUpgrade;
  }

  private getFactory(): IDBFactory {
    const factory = this.customIndexedDB ?? globalThis.indexedDB;
    if (!factory) {
      throw new NoirStorageError('unavailable', 'IndexedDB is not available in this environment.');
    }
    return factory;
  }

  async open(): Promise<IDBDatabase> {
    if (this.dbPromise) return this.dbPromise;

    this.dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      let factory: IDBFactory;
      try {
        factory = this.getFactory();
      } catch (err) {
        this.dbPromise = null;
        reject(err);
        return;
      }

      const request = factory.open(this.name, this.version);

      request.onupgradeneeded = (event) => {
        const db = request.result;
        applyBaseSchema(db);
        if (this.onUpgrade && request.transaction) {
          this.onUpgrade(db, event.oldVersion, event.newVersion, request.transaction);
        }
      };

      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => {
          db.close();
          this.dbPromise = null;
        };
        resolve(db);
      };

      request.onerror = () => {
        this.dbPromise = null;
        reject(new NoirStorageError('open_failed', request.error?.message ?? 'Failed to open NOIR database.', request.error));
      };

      request.onblocked = () => {
        this.dbPromise = null;
        reject(new NoirStorageError('open_failed', 'Database upgrade is blocked by another open tab or connection.'));
      };
    });

    return this.dbPromise;
  }

  async close(): Promise<void> {
    if (!this.dbPromise) return;
    const db = await this.dbPromise.catch(() => null);
    this.dbPromise = null;
    db?.close();
  }

  // --- Tracks ---

  async addTrack(track: Track): Promise<Track> {
    if (!track.id?.trim()) {
      throw new NoirStorageError('invalid_input', 'Track must have a non-empty id.');
    }
    const db = await this.open();
    const stored = sanitizeTrackForStorage({
      ...track,
      addedAt: track.addedAt ?? Date.now(),
    });
    const tx = db.transaction('tracks', 'readwrite');
    await runWriteRequest(tx, tx.objectStore('tracks').add(stored), 'addTrack');
    return stored;
  }

  async upsertTrack(track: Track): Promise<Track> {
    if (!track.id?.trim()) {
      throw new NoirStorageError('invalid_input', 'Track must have a non-empty id.');
    }
    const db = await this.open();
    const stored = sanitizeTrackForStorage({
      ...track,
      addedAt: track.addedAt ?? Date.now(),
    });
    const tx = db.transaction('tracks', 'readwrite');
    await runWriteRequest(tx, tx.objectStore('tracks').put(stored), 'upsertTrack');
    return stored;
  }

  async getTrack(id: string): Promise<Track | null> {
    const db = await this.open();
    const tx = db.transaction('tracks', 'readonly');
    const result = await requestToPromise(tx.objectStore('tracks').get(id), 'getTrack');
    return (result as Track | undefined) ?? null;
  }

  async getAllTracks(sourceId?: SourceId): Promise<Track[]> {
    const db = await this.open();
    const tx = db.transaction('tracks', 'readonly');
    const store = tx.objectStore('tracks');
    const request = sourceId ? store.index('by_sourceId').getAll(sourceId) : store.getAll();
    const result = (await requestToPromise(request, 'getAllTracks')) as Track[];
    return result.sort((a, b) => (b.addedAt ?? 0) - (a.addedAt ?? 0));
  }

  async updateTrack(id: string, patch: Partial<Omit<Track, 'id'>>): Promise<Track> {
    const db = await this.open();
    const tx = db.transaction('tracks', 'readwrite');
    const done = waitForTransaction(tx, 'updateTrack');
    done.catch(() => undefined);
    const store = tx.objectStore('tracks');
    const existing = (await requestToPromise(store.get(id), 'updateTrack.get')) as Track | undefined;
    if (!existing) {
      tx.abort();
      await done.catch(() => undefined);
      throw new NoirStorageError('not_found', `Track "${id}" was not found.`);
    }
    const updated = sanitizeTrackForStorage({
      ...existing,
      ...patch,
      id: existing.id,
      quality: patch.quality ? { ...patch.quality } : existing.quality,
      license: patch.license ? { ...patch.license } : existing.license,
    });
    await requestToPromise(store.put(updated), 'updateTrack.put');
    await done;
    return updated;
  }

  /**
   * Atomically removes a track and cleans up its references across
   * favorites, playlists (preserving order), and stored file handles.
   */
  async deleteTrack(id: string): Promise<boolean> {
    const db = await this.open();
    const tx = db.transaction(['tracks', 'favorites', 'playlists', 'handles'], 'readwrite');
    const done = waitForTransaction(tx, 'deleteTrack');

    const trackStore = tx.objectStore('tracks');
    const existing = (await requestToPromise(trackStore.get(id), 'deleteTrack.get')) as Track | undefined;
    if (!existing) {
      await done;
      return false;
    }

    await requestToPromise(trackStore.delete(id), 'deleteTrack.tracks');
    await requestToPromise(tx.objectStore('favorites').delete(id), 'deleteTrack.favorites');

    if (existing.localFileId) {
      await requestToPromise(tx.objectStore('handles').delete(existing.localFileId), 'deleteTrack.handles');
    }

    const playlistStore = tx.objectStore('playlists');
    const playlists = (await requestToPromise(playlistStore.getAll(), 'deleteTrack.playlists.getAll')) as Playlist[];
    for (const playlist of playlists) {
      if (playlist.trackIds.includes(id)) {
        const next: Playlist = {
          ...playlist,
          trackIds: playlist.trackIds.filter((tid) => tid !== id),
          updatedAt: Date.now(),
        };
        await requestToPromise(playlistStore.put(next), 'deleteTrack.playlists.put');
      }
    }

    await done;
    return true;
  }

  async searchTracks(query: string, sourceId?: SourceId): Promise<Track[]> {
    const all = await this.getAllTracks(sourceId);
    const term = query.trim().toLowerCase();
    if (!term) return all;
    return all.filter((track) => {
      const genres = (track.genres ?? []).join(' ').toLowerCase();
      return (
        track.title.toLowerCase().includes(term) ||
        track.artist.toLowerCase().includes(term) ||
        track.album.toLowerCase().includes(term) ||
        genres.includes(term)
      );
    });
  }

  // --- Playlists ---

  async createPlaylist(input: { id?: string; name: string; description?: string; trackIds?: string[] }): Promise<Playlist> {
    const trimmedName = input.name.trim();
    if (!trimmedName) {
      throw new NoirStorageError('invalid_input', 'Playlist name cannot be empty.');
    }
    const now = Date.now();
    const uniqueTrackIds = Array.from(new Set(input.trackIds ?? []));
    const playlist: Playlist = {
      id: input.id?.trim() || `pl-${now}-${Math.random().toString(36).slice(2, 8)}`,
      name: trimmedName,
      description: input.description?.trim() || undefined,
      trackIds: uniqueTrackIds,
      createdAt: now,
      updatedAt: now,
    };
    const db = await this.open();
    const tx = db.transaction('playlists', 'readwrite');
    await runWriteRequest(tx, tx.objectStore('playlists').add(playlist), 'createPlaylist');
    return playlist;
  }

  async getPlaylist(id: string): Promise<Playlist | null> {
    const db = await this.open();
    const tx = db.transaction('playlists', 'readonly');
    const result = await requestToPromise(tx.objectStore('playlists').get(id), 'getPlaylist');
    return (result as Playlist | undefined) ?? null;
  }

  async getAllPlaylists(): Promise<Playlist[]> {
    const db = await this.open();
    const tx = db.transaction('playlists', 'readonly');
    const result = (await requestToPromise(tx.objectStore('playlists').getAll(), 'getAllPlaylists')) as Playlist[];
    return result.sort((a, b) => b.updatedAt - a.updatedAt);
  }

  async updatePlaylist(
    id: string,
    patch: Partial<Pick<Playlist, 'name' | 'description' | 'trackIds'>>,
  ): Promise<Playlist> {
    const db = await this.open();
    const tx = db.transaction('playlists', 'readwrite');
    const done = waitForTransaction(tx, 'updatePlaylist');
    done.catch(() => undefined);
    const store = tx.objectStore('playlists');
    const existing = (await requestToPromise(store.get(id), 'updatePlaylist.get')) as Playlist | undefined;
    if (!existing) {
      tx.abort();
      await done.catch(() => undefined);
      throw new NoirStorageError('not_found', `Playlist "${id}" was not found.`);
    }
    const nextName = patch.name !== undefined ? patch.name.trim() : existing.name;
    if (!nextName) {
      tx.abort();
      await done.catch(() => undefined);
      throw new NoirStorageError('invalid_input', 'Playlist name cannot be empty.');
    }
    const updated: Playlist = {
      ...existing,
      name: nextName,
      description: patch.description !== undefined ? patch.description.trim() || undefined : existing.description,
      trackIds: patch.trackIds !== undefined ? Array.from(new Set(patch.trackIds)) : [...existing.trackIds],
      updatedAt: Date.now(),
    };
    await requestToPromise(store.put(updated), 'updatePlaylist.put');
    await done;
    return updated;
  }

  async deletePlaylist(id: string): Promise<boolean> {
    const db = await this.open();
    const tx = db.transaction('playlists', 'readwrite');
    const done = waitForTransaction(tx, 'deletePlaylist');
    const store = tx.objectStore('playlists');
    const existing = await requestToPromise(store.get(id), 'deletePlaylist.get');
    if (!existing) {
      await done;
      return false;
    }
    await requestToPromise(store.delete(id), 'deletePlaylist.delete');
    await done;
    return true;
  }

  async addTrackToPlaylist(playlistId: string, trackId: string): Promise<Playlist> {
    const playlist = await this.getPlaylist(playlistId);
    if (!playlist) {
      throw new NoirStorageError('not_found', `Playlist "${playlistId}" was not found.`);
    }
    if (playlist.trackIds.includes(trackId)) {
      return playlist;
    }
    return this.updatePlaylist(playlistId, { trackIds: [...playlist.trackIds, trackId] });
  }

  async removeTrackFromPlaylist(playlistId: string, trackId: string): Promise<Playlist> {
    const playlist = await this.getPlaylist(playlistId);
    if (!playlist) {
      throw new NoirStorageError('not_found', `Playlist "${playlistId}" was not found.`);
    }
    return this.updatePlaylist(playlistId, {
      trackIds: playlist.trackIds.filter((id) => id !== trackId),
    });
  }

  async reorderPlaylistTracks(playlistId: string, orderedTrackIds: string[]): Promise<Playlist> {
    const playlist = await this.getPlaylist(playlistId);
    if (!playlist) {
      throw new NoirStorageError('not_found', `Playlist "${playlistId}" was not found.`);
    }
    const existingSet = new Set(playlist.trackIds);
    const reordered = Array.from(new Set(orderedTrackIds.filter((id) => existingSet.has(id))));
    for (const id of playlist.trackIds) {
      if (!reordered.includes(id)) reordered.push(id);
    }
    return this.updatePlaylist(playlistId, { trackIds: reordered });
  }

  // --- Favorites ---

  async addFavorite(trackId: string, addedAt = Date.now()): Promise<FavoriteRecord> {
    const record: FavoriteRecord = { trackId, addedAt };
    const db = await this.open();
    const tx = db.transaction('favorites', 'readwrite');
    await runWriteRequest(tx, tx.objectStore('favorites').put(record), 'addFavorite');
    return record;
  }

  async removeFavorite(trackId: string): Promise<void> {
    const db = await this.open();
    const tx = db.transaction('favorites', 'readwrite');
    await runWriteRequest(tx, tx.objectStore('favorites').delete(trackId), 'removeFavorite');
  }

  async isFavorite(trackId: string): Promise<boolean> {
    const db = await this.open();
    const tx = db.transaction('favorites', 'readonly');
    const record = await requestToPromise(tx.objectStore('favorites').get(trackId), 'isFavorite');
    return record !== undefined;
  }

  async getFavorites(): Promise<string[]> {
    const db = await this.open();
    const tx = db.transaction('favorites', 'readonly');
    const records = (await requestToPromise(tx.objectStore('favorites').getAll(), 'getFavorites')) as FavoriteRecord[];
    return records.sort((a, b) => b.addedAt - a.addedAt).map((r) => r.trackId);
  }

  // --- Listening History ---

  async recordHistory(track: Track, playedAt = Date.now()): Promise<HistoryEntry> {
    const entry: HistoryEntry = {
      id: `hist-${playedAt}-${Math.random().toString(36).slice(2, 8)}`,
      trackId: track.id,
      playedAt,
      track: sanitizeTrackForStorage(track),
    };
    const db = await this.open();
    const tx = db.transaction('history', 'readwrite');
    await runWriteRequest(tx, tx.objectStore('history').add(entry), 'recordHistory');
    return entry;
  }

  async getHistory(limit = 50): Promise<HistoryEntry[]> {
    const db = await this.open();
    const tx = db.transaction('history', 'readonly');
    const entries = (await requestToPromise(tx.objectStore('history').getAll(), 'getHistory')) as HistoryEntry[];
    const sorted = entries.sort((a, b) => b.playedAt - a.playedAt);
    return limit > 0 ? sorted.slice(0, limit) : sorted;
  }

  // --- Settings ---

  async saveSetting<T>(key: string, value: T): Promise<SettingRecord<T>> {
    if (!key.trim()) {
      throw new NoirStorageError('invalid_input', 'Setting key cannot be empty.');
    }
    const record: SettingRecord<T> = { key, value, updatedAt: Date.now() };
    const db = await this.open();
    const tx = db.transaction('settings', 'readwrite');
    await runWriteRequest(tx, tx.objectStore('settings').put(record), 'saveSetting');
    return record;
  }

  async getSetting<T>(key: string): Promise<T | undefined> {
    const db = await this.open();
    const tx = db.transaction('settings', 'readonly');
    const record = (await requestToPromise(tx.objectStore('settings').get(key), 'getSetting')) as SettingRecord<T> | undefined;
    return record?.value;
  }

  async getAllSettings(): Promise<Record<string, unknown>> {
    const db = await this.open();
    const tx = db.transaction('settings', 'readonly');
    const records = (await requestToPromise(tx.objectStore('settings').getAll(), 'getAllSettings')) as SettingRecord[];
    const map: Record<string, unknown> = {};
    for (const record of records) {
      map[record.key] = record.value;
    }
    return map;
  }

  async deleteSetting(key: string): Promise<void> {
    const db = await this.open();
    const tx = db.transaction('settings', 'readwrite');
    await runWriteRequest(tx, tx.objectStore('settings').delete(key), 'deleteSetting');
  }

  // --- FileSystemFileHandle Persistence ---

  async saveFileHandle(localFileId: string, handle: FileHandleWithPermissions): Promise<StoredFileHandleRecord> {
    if (!localFileId.trim()) {
      throw new NoirStorageError('invalid_input', 'localFileId cannot be empty.');
    }
    const record: StoredFileHandleRecord = {
      localFileId,
      handle,
      savedAt: Date.now(),
    };
    const db = await this.open();
    const tx = db.transaction('handles', 'readwrite');
    await runWriteRequest(tx, tx.objectStore('handles').put(record), 'saveFileHandle');
    return record;
  }

  async getFileHandle(localFileId: string): Promise<FileHandleWithPermissions | null> {
    const db = await this.open();
    const tx = db.transaction('handles', 'readonly');
    const record = (await requestToPromise(tx.objectStore('handles').get(localFileId), 'getFileHandle')) as
      | StoredFileHandleRecord
      | undefined;
    return record?.handle ?? null;
  }

  async deleteFileHandle(localFileId: string): Promise<void> {
    const db = await this.open();
    const tx = db.transaction('handles', 'readwrite');
    await runWriteRequest(tx, tx.objectStore('handles').delete(localFileId), 'deleteFileHandle');
  }

  // --- Maintenance & Snapshot ---

  async clearStores(stores: readonly StoreName[]): Promise<void> {
    if (stores.length === 0) return;
    const db = await this.open();
    const tx = db.transaction([...stores], 'readwrite');
    const done = waitForTransaction(tx, 'clearStores');
    for (const storeName of stores) {
      await requestToPromise(tx.objectStore(storeName).clear(), `clearStores.${storeName}`);
    }
    await done;
  }

  async getLibrarySnapshot(historyLimit = 50): Promise<LibrarySnapshot> {
    const [tracks, favorites, playlists, history] = await Promise.all([
      this.getAllTracks(),
      this.getFavorites(),
      this.getAllPlaylists(),
      this.getHistory(historyLimit),
    ]);
    return {
      tracks,
      favorites,
      playlists,
      history,
      version: this.version,
      updatedAt: Date.now(),
    };
  }
}

export const noirDb = new NoirDatabase();
