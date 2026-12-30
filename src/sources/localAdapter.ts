import {
  NoirDatabase,
  checkFileHandlePermission,
  noirDb,
  requestFileHandlePermission,
  type FileHandleWithPermissions,
} from '../storage/db';
import type {
  MusicSourceAdapter,
  SearchQuery,
  SearchResult,
  SourceCapabilities,
  SourceError,
  SourceStatus,
} from '../types/source';
import type { Track } from '../types/track';
import {
  detectAudioQuality,
  isBrowserSupportedAudioExtension,
  isVerifiedLossless,
} from '../utils/audioFormat';
import { createSourceError } from '../utils/http';

export interface ParsedAudioMetadata {
  title?: string;
  artist?: string;
  album?: string;
  year?: number;
  durationSec?: number;
  sampleRateHz?: number;
  bitDepth?: number;
  bitrateKbps?: number;
  channels?: number;
  artworkUrl?: string;
}

export interface LocalImportResult {
  tracks: Track[];
  errors: SourceError[];
  skipped: number;
  skippedFiles: string[];
}

export type LocalTrackAccessState = 'ready' | 'needs_permission' | 'denied' | 'missing';

export function isLocalFilePickerSupported(): boolean {
  return typeof (globalThis as WindowWithFilePickers).showOpenFilePicker === 'function';
}

export function isLocalDirectoryPickerSupported(): boolean {
  return typeof (globalThis as WindowWithFilePickers).showDirectoryPicker === 'function';
}

export interface LocalAdapterOptions {
  db?: NoirDatabase;
  metadataReader?: (file: File) => Promise<ParsedAudioMetadata>;
  createObjectUrl?: (blob: Blob) => string;
  revokeObjectUrl?: (url: string) => void;
}

interface DirectoryHandleLike {
  values(): AsyncIterable<FileHandleLike | DirectoryHandleLike>;
}

interface WindowWithFilePickers {
  showOpenFilePicker?: (options?: {
    multiple?: boolean;
    types?: Array<{ description?: string; accept: Record<string, string[]> }>;
  }) => Promise<FileHandleWithPermissions[]>;
  showDirectoryPicker?: () => Promise<DirectoryHandleLike>;
}

interface FileHandleLike extends FileHandleWithPermissions {
  kind?: 'file' | 'directory';
  name?: string;
}

const DEFAULT_PAGE_SIZE = 50;

function getErrorName(err: unknown): string {
  if (typeof err === 'object' && err !== null && 'name' in err) {
    const name = (err as { name?: unknown }).name;
    return typeof name === 'string' ? name : '';
  }
  return '';
}

/**
 * Reads genuine binary STREAMINFO metadata from FLAC headers without external dependencies.
 * Returns undefined if the file does not start with a valid FLAC header.
 */
function parseFlacHeader(buffer: ArrayBuffer): ParsedAudioMetadata | undefined {
  if (buffer.byteLength < 42) return undefined;
  const view = new DataView(buffer);
  // Magic: "fLaC"
  if (
    view.getUint8(0) !== 0x66 ||
    view.getUint8(1) !== 0x4c ||
    view.getUint8(2) !== 0x61 ||
    view.getUint8(3) !== 0x43
  ) {
    return undefined;
  }
  const blockType = view.getUint8(4) & 0x7f;
  const blockLength = (view.getUint8(5) << 16) | (view.getUint8(6) << 8) | view.getUint8(7);
  if (blockType !== 0 || blockLength < 34) return undefined;

  // Bytes 18..25 of STREAMINFO (offset 8 + 10 = 18)
  const b10 = view.getUint8(18);
  const b11 = view.getUint8(19);
  const b12 = view.getUint8(20);
  const b13 = view.getUint8(21);
  const b14 = view.getUint8(22);
  const b15 = view.getUint8(23);
  const b16 = view.getUint8(24);
  const b17 = view.getUint8(25);

  const sampleRateHz = (b10 << 12) | (b11 << 4) | (b12 >> 4);
  const channels = ((b12 >> 1) & 0x07) + 1;
  const bitDepth = (((b12 & 0x01) << 4) | (b13 >> 4)) + 1;
  const totalSamples =
    (b13 & 0x0f) * 0x100000000 +
    ((b14 << 24) >>> 0) +
    (b15 << 16) +
    (b16 << 8) +
    b17;

  const metadata: ParsedAudioMetadata = {};
  if (sampleRateHz > 0) metadata.sampleRateHz = sampleRateHz;
  if (channels > 0) metadata.channels = channels;
  if (bitDepth > 0) metadata.bitDepth = bitDepth;
  if (sampleRateHz > 0 && totalSamples > 0) {
    metadata.durationSec = totalSamples / sampleRateHz;
  }
  return metadata;
}

/**
 * Reads genuine PCM metadata from RIFF/WAVE headers without external dependencies.
 * Returns undefined if the buffer is not a valid WAV file.
 */
function parseWavHeader(buffer: ArrayBuffer): ParsedAudioMetadata | undefined {
  if (buffer.byteLength < 44) return undefined;
  const view = new DataView(buffer);
  const readTag = (offset: number) =>
    String.fromCharCode(
      view.getUint8(offset),
      view.getUint8(offset + 1),
      view.getUint8(offset + 2),
      view.getUint8(offset + 3),
    );
  if (readTag(0) !== 'RIFF' || readTag(8) !== 'WAVE') return undefined;

  let offset = 12;
  let channels: number | undefined;
  let sampleRateHz: number | undefined;
  let byteRate: number | undefined;
  let bitDepth: number | undefined;
  let dataSize: number | undefined;

  while (offset + 8 <= buffer.byteLength) {
    const chunkId = readTag(offset);
    const chunkSize = view.getUint32(offset + 4, true);
    if (chunkId === 'fmt ' && offset + 24 <= buffer.byteLength) {
      channels = view.getUint16(offset + 10, true);
      sampleRateHz = view.getUint32(offset + 12, true);
      byteRate = view.getUint32(offset + 16, true);
      bitDepth = view.getUint16(offset + 22, true);
    } else if (chunkId === 'data') {
      dataSize = chunkSize;
      break;
    }
    offset += 8 + chunkSize + (chunkSize % 2);
  }

  const metadata: ParsedAudioMetadata = {};
  if (channels && channels > 0) metadata.channels = channels;
  if (sampleRateHz && sampleRateHz > 0) metadata.sampleRateHz = sampleRateHz;
  if (bitDepth && bitDepth > 0) metadata.bitDepth = bitDepth;
  if (byteRate && byteRate > 0) {
    metadata.bitrateKbps = Math.round((byteRate * 8) / 1000);
    if (dataSize && dataSize > 0) {
      metadata.durationSec = dataSize / byteRate;
    }
  }
  return Object.keys(metadata).length > 0 ? metadata : undefined;
}

export async function readBasicFileMetadata(file: File): Promise<ParsedAudioMetadata> {
  try {
    const headerSlice = file.slice(0, Math.min(file.size, 64 * 1024));
    const buffer = await headerSlice.arrayBuffer();
    const flac = parseFlacHeader(buffer);
    if (flac) return flac;
    const wav = parseWavHeader(buffer);
    if (wav) return wav;
  } catch {
    // Header inspection is best-effort; caller still handles format honestly.
  }
  return {};
}

function inferTitleArtistFromFileName(fileName: string): { title: string; artist: string } {
  const withoutExt = fileName.replace(/\.[^.]+$/, '').trim();
  const dashSplit = withoutExt.split(/\s+-\s+/);
  if (dashSplit.length >= 2) {
    const artist = dashSplit[0]?.trim() || 'Unknown artist';
    const title = dashSplit.slice(1).join(' - ').trim() || withoutExt;
    return { artist, title };
  }
  return { artist: 'Local file', title: withoutExt || fileName };
}

function buildLocalFileId(file: File): string {
  const safeName = file.name.toLowerCase().replace(/[^a-z0-9._-]+/g, '-');
  return `lf-${safeName}-${file.size}-${file.lastModified}`;
}

async function collectDirectoryFiles(
  dirHandle: DirectoryHandleLike,
  out: Array<{ file: File; handle: FileHandleWithPermissions }>,
): Promise<void> {
  for await (const entry of dirHandle.values()) {
    const asHandle = entry as FileHandleLike;
    if (asHandle.kind === 'directory' && typeof (entry as DirectoryHandleLike).values === 'function') {
      await collectDirectoryFiles(entry as DirectoryHandleLike, out);
      continue;
    }
    if (typeof asHandle.getFile === 'function') {
      const file = await asHandle.getFile();
      // Unsupported files are passed through so the import summary can report them.
      out.push({ file, handle: asHandle });
    }
  }
}

export class LocalSourceAdapter implements MusicSourceAdapter {
  readonly id = 'local' as const;
  readonly name = 'Local Library';
  readonly description = 'Import and play audio files directly from your device using the Browser File API.';
  readonly capabilities: SourceCapabilities = {
    canSearch: true,
    canDiscover: true,
    canStream: false,
    canDownload: false,
    requiresAuthConfig: false,
    supportsLocalImport: true,
  };

  private readonly db: NoirDatabase;
  private readonly metadataReader: (file: File) => Promise<ParsedAudioMetadata>;
  private readonly createUrl: (blob: Blob) => string;
  private readonly revokeUrl: (url: string) => void;
  private readonly sessionFiles = new Map<string, File>();
  private readonly objectUrls = new Map<string, string>();

  constructor(options: LocalAdapterOptions = {}) {
    this.db = options.db ?? noirDb;
    this.metadataReader = options.metadataReader ?? readBasicFileMetadata;
    this.createUrl = options.createObjectUrl ?? ((blob) => URL.createObjectURL(blob));
    this.revokeUrl = options.revokeObjectUrl ?? ((url) => URL.revokeObjectURL(url));
  }

  getStatus(): SourceStatus {
    return typeof File === 'function' ? 'ready' : 'unavailable';
  }

  async search(query: SearchQuery): Promise<SearchResult> {
    if (query.signal?.aborted) {
      throw createSourceError(this.id, 'aborted', 'Local search was cancelled.', { retryable: false });
    }
    const page = Math.max(1, query.page ?? 1);
    const pageSize = Math.max(1, query.pageSize ?? DEFAULT_PAGE_SIZE);

    let matches = await this.db.searchTracks(query.query, 'local');
    if (query.losslessOnly) {
      matches = matches.filter((track) => isVerifiedLossless(track.quality));
    }

    const total = matches.length;
    const start = (page - 1) * pageSize;
    const tracks = matches.slice(start, start + pageSize);

    return {
      sourceId: this.id,
      tracks,
      total,
      page,
      pageSize,
      hasMore: start + tracks.length < total,
    };
  }

  async discover(page = 1, signal?: AbortSignal): Promise<SearchResult> {
    return this.search({ query: '', page, pageSize: DEFAULT_PAGE_SIZE, signal });
  }

  async getTrack(id: string, signal?: AbortSignal): Promise<Track | null> {
    if (signal?.aborted) {
      throw createSourceError(this.id, 'aborted', 'Local track lookup was cancelled.', { retryable: false });
    }
    const track = await this.db.getTrack(id);
    if (!track || track.sourceId !== 'local') return null;
    return track;
  }

  async importFile(file: File, handle?: FileHandleWithPermissions): Promise<Track> {
    if (!isBrowserSupportedAudioExtension(file.name)) {
      throw createSourceError(
        this.id,
        'unsupported',
        `Unsupported audio file format: "${file.name}".`,
        { retryable: false },
      );
    }

    const meta = await this.metadataReader(file);
    const fallback = inferTitleArtistFromFileName(file.name);
    const localFileId = buildLocalFileId(file);
    const quality = detectAudioQuality({
      fileName: file.name,
      mimeType: file.type || undefined,
      sampleRateHz: meta.sampleRateHz,
      bitDepth: meta.bitDepth,
      bitrateKbps: meta.bitrateKbps,
      channels: meta.channels,
    });

    const track: Track = {
      id: `local-${localFileId}`,
      sourceId: 'local',
      externalId: localFileId,
      title: meta.title?.trim() || fallback.title,
      artist: meta.artist?.trim() || fallback.artist,
      album: meta.album?.trim() || 'Local Library',
      artworkUrl: meta.artworkUrl,
      durationSec: meta.durationSec,
      localFileId,
      fileSizeBytes: file.size,
      year: meta.year,
      quality,
      license: {
        name: 'User-imported local file',
        provider: 'local',
        allowDownload: false,
        downloadNote: 'File already resides on your device.',
        isVerified: true,
      },
      addedAt: Date.now(),
    };

    // Keep File in memory for instant playback this session (object URLs are created lazily).
    this.sessionFiles.set(localFileId, file);
    await this.db.upsertTrack(track);

    if (handle) {
      await this.db.saveFileHandle(localFileId, handle);
    }

    return track;
  }

  async importFiles(files: Iterable<File>, handles?: ReadonlyArray<FileHandleWithPermissions>): Promise<LocalImportResult> {
    const fileArray = Array.from(files);
    const tracks: Track[] = [];
    const errors: SourceError[] = [];
    const skippedFiles: string[] = [];
    const seen = new Set<string>();

    for (let i = 0; i < fileArray.length; i += 1) {
      const file = fileArray[i];
      if (!file) continue;
      const localFileId = buildLocalFileId(file);
      const handle = handles?.[i];

      if (seen.has(localFileId)) {
        skippedFiles.push(file.name);
        continue;
      }

      try {
        const existing = await this.db.getTrack(`local-${localFileId}`);
        if (existing) {
          // Duplicate import: keep the existing record. Refresh session access and handle when available.
          seen.add(localFileId);
          this.sessionFiles.set(localFileId, file);
          if (handle) {
            try {
              await this.db.saveFileHandle(localFileId, handle);
            } catch {
              // Keep the existing stored handle if the new one cannot be saved.
            }
          }
          skippedFiles.push(file.name);
          continue;
        }

        const track = await this.importFile(file, handle);
        seen.add(localFileId);
        tracks.push(track);
      } catch (err) {
        if (typeof err === 'object' && err !== null && 'code' in err && 'sourceId' in err) {
          errors.push(err as SourceError);
        } else {
          errors.push(
            createSourceError(
              this.id,
              'unknown',
              err instanceof Error ? err.message : `Failed to import "${file.name}".`,
              { retryable: false, cause: err },
            ),
          );
        }
      }
    }

    return { tracks, errors, skipped: skippedFiles.length, skippedFiles };
  }

  async pickFiles(): Promise<LocalImportResult> {
    const picker = (globalThis as WindowWithFilePickers).showOpenFilePicker;
    if (typeof picker !== 'function') {
      throw createSourceError(
        this.id,
        'unsupported',
        'File System Access API is not supported in this browser. Use the standard file input instead.',
        { retryable: false },
      );
    }

    try {
      const handles = await picker({
        multiple: true,
        types: [
          {
            description: 'Audio files',
            accept: {
              'audio/*': ['.flac', '.wav', '.wave', '.aif', '.aiff', '.alac', '.mp3', '.aac', '.m4a', '.ogg', '.oga', '.opus'],
            },
          },
        ],
      });
      const files = await Promise.all(handles.map((handle) => handle.getFile()));
      return this.importFiles(files, handles);
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') {
        throw createSourceError(this.id, 'aborted', 'File selection was cancelled.', { retryable: false, cause: err });
      }
      throw createSourceError(this.id, 'permission_denied', 'Unable to access selected files.', {
        retryable: false,
        cause: err,
      });
    }
  }

  async pickDirectory(): Promise<LocalImportResult> {
    const picker = (globalThis as WindowWithFilePickers).showDirectoryPicker;
    if (typeof picker !== 'function') {
      throw createSourceError(
        this.id,
        'unsupported',
        'Folder import is not supported in this browser.',
        { retryable: false },
      );
    }

    try {
      const dirHandle = await picker();
      const collected: Array<{ file: File; handle: FileHandleWithPermissions }> = [];
      await collectDirectoryFiles(dirHandle, collected);
      return this.importFiles(
        collected.map((item) => item.file),
        collected.map((item) => item.handle),
      );
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') {
        throw createSourceError(this.id, 'aborted', 'Folder selection was cancelled.', { retryable: false, cause: err });
      }
      throw createSourceError(this.id, 'permission_denied', 'Unable to access selected folder.', {
        retryable: false,
        cause: err,
      });
    }
  }

  registerSessionFile(localFileId: string, file: File): void {
    this.sessionFiles.set(localFileId, file);
  }

  /**
   * Checks whether a local track can be played now without a new user action.
   * Returns 'needs_permission' when the browser must ask the user again after a reload.
   */
  async getTrackAccess(track: Track): Promise<LocalTrackAccessState> {
    if (!track.localFileId) return 'missing';
    if (this.sessionFiles.has(track.localFileId)) return 'ready';

    let handle: FileHandleWithPermissions | null;
    try {
      handle = await this.db.getFileHandle(track.localFileId);
    } catch {
      return 'missing';
    }
    if (!handle) return 'missing';

    const permission = await checkFileHandlePermission(handle, 'read');
    if (permission === 'prompt') return 'needs_permission';
    if (permission === 'denied') return 'denied';

    try {
      const file = await handle.getFile();
      this.sessionFiles.set(track.localFileId, file);
      return 'ready';
    } catch (err) {
      const name = getErrorName(err);
      if (name === 'NotAllowedError' || name === 'SecurityError') return 'denied';
      return 'missing';
    }
  }

  /**
   * Requests read permission from a user action and reconnects the file.
   */
  async restoreTrackAccess(track: Track): Promise<LocalTrackAccessState> {
    if (!track.localFileId) return 'missing';
    if (this.sessionFiles.has(track.localFileId)) return 'ready';

    let handle: FileHandleWithPermissions | null;
    try {
      handle = await this.db.getFileHandle(track.localFileId);
    } catch {
      return 'missing';
    }
    if (!handle) return 'missing';

    let permission = await checkFileHandlePermission(handle, 'read');
    if (permission === 'prompt') {
      permission = await requestFileHandlePermission(handle, 'read');
    }
    if (permission === 'denied') return 'denied';

    try {
      const file = await handle.getFile();
      this.sessionFiles.set(track.localFileId, file);
      // Drop any old URL so playback resolves to the freshly restored file.
      this.revokeObjectUrl(track.localFileId);
      return 'ready';
    } catch (err) {
      const name = getErrorName(err);
      if (name === 'NotAllowedError' || name === 'SecurityError') return 'denied';
      return 'missing';
    }
  }

  /** Clears in-memory session data and object URLs for a removed track. */
  forgetTrack(localFileId: string): void {
    this.revokeObjectUrl(localFileId);
    this.sessionFiles.delete(localFileId);
  }

  async resolvePlayableUrl(track: Track): Promise<string> {
    if (!track.localFileId) {
      if (track.streamUrl) return track.streamUrl;
      throw createSourceError(this.id, 'unavailable', 'Local track has no associated file reference.', {
        retryable: false,
      });
    }

    const existingUrl = this.objectUrls.get(track.localFileId);
    if (existingUrl) return existingUrl;

    let file = this.sessionFiles.get(track.localFileId);
    if (!file) {
      const handle = await this.db.getFileHandle(track.localFileId);
      if (!handle) {
        throw createSourceError(
          this.id,
          'unavailable',
          'Local file is unavailable in this session. Please re-import the file.',
          { retryable: false },
        );
      }

      let permission = await checkFileHandlePermission(handle, 'read');
      if (permission === 'prompt') {
        permission = await requestFileHandlePermission(handle, 'read');
      }
      if (permission === 'denied') {
        throw createSourceError(
          this.id,
          'permission_denied',
          'Read permission for this local file was denied. Re-grant access or re-import the file.',
          { retryable: false },
        );
      }

      try {
        file = await handle.getFile();
        this.sessionFiles.set(track.localFileId, file);
      } catch (err) {
        const name = getErrorName(err);
        if (name === 'NotAllowedError' || name === 'SecurityError') {
          throw createSourceError(
            this.id,
            'permission_denied',
            'Read permission for this local file was denied. Restore access or re-import the file.',
            { retryable: false, cause: err },
          );
        }
        throw createSourceError(
          this.id,
          'unavailable',
          'Stored local file could not be read. It may have been moved or deleted. Re-import the file.',
          { retryable: false, cause: err },
        );
      }
    }

    const url = this.createUrl(file);
    this.objectUrls.set(track.localFileId, url);
    return url;
  }

  revokeObjectUrl(localFileId: string): void {
    const url = this.objectUrls.get(localFileId);
    if (url) {
      this.revokeUrl(url);
      this.objectUrls.delete(localFileId);
    }
  }

  revokeAllObjectUrls(): void {
    for (const url of this.objectUrls.values()) {
      this.revokeUrl(url);
    }
    this.objectUrls.clear();
  }

  dispose(): void {
    this.revokeAllObjectUrls();
    this.sessionFiles.clear();
  }
}
