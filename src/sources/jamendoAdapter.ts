import type {
  MusicSourceAdapter,
  SearchQuery,
  SearchResult,
  SourceCapabilities,
  SourceStatus,
} from '../types/source';
import type { LicenseInfo, Track } from '../types/track';
import { detectAudioQuality } from '../utils/audioFormat';
import { readJamendoClientId } from '../utils/env';
import { parseDurationToSeconds } from '../utils/format';
import { cleanText, createSourceError, fetchJson, toSourceError } from '../utils/http';

interface JamendoTrackPayload {
  id: string | number;
  name?: string;
  artist_name?: string;
  album_name?: string;
  image?: string;
  duration?: number | string;
  audio?: string;
  audiodownload?: string;
  audiodownload_allowed?: boolean;
  shareurl?: string;
  license_ccurl?: string;
  releasedate?: string;
}

interface JamendoApiResponse {
  headers?: {
    status?: string;
    code?: number;
    error_message?: string;
    results_count?: number;
  };
  results?: JamendoTrackPayload[];
}

export interface JamendoAdapterOptions {
  /**
   * Public Jamendo API v3.0 client_id.
   * NOTE: Any VITE_ variable in a frontend bundle is public configuration, not a private secret.
   */
  clientId?: string;
  pageSize?: number;
}

const DEFAULT_PAGE_SIZE = 20;
const JAMENDO_API_BASE = 'https://api.jamendo.com/v3.0';

function parseCreativeCommonsLabel(url?: string): string | undefined {
  if (!url) return undefined;
  const match = url.match(/creativecommons\.org\/licenses\/([a-z-]+)\/([0-9.]+)/i);
  if (!match) return undefined;
  const code = (match[1] ?? '').toUpperCase();
  const version = match[2] ?? '';
  return `CC ${code} ${version}`.trim();
}

function buildJamendoLicense(track: JamendoTrackPayload): LicenseInfo {
  const ccUrl = typeof track.license_ccurl === 'string' && track.license_ccurl.trim()
    ? track.license_ccurl.trim()
    : undefined;
  const ccLabel = parseCreativeCommonsLabel(ccUrl);
  const allowDownload = Boolean(track.audiodownload_allowed && track.audiodownload);

  const artist = cleanText(track.artist_name);
  const title = cleanText(track.name, 'Untitled track');

  return {
    name: ccLabel ?? (ccUrl ? 'Creative Commons (see licence link)' : 'Jamendo standard terms'),
    url: ccUrl,
    provider: 'jamendo',
    attributionText: ccLabel
      ? `"${title}" by ${artist} — ${ccLabel} via Jamendo`
      : `"${title}" by ${artist} via Jamendo`,
    allowDownload,
    downloadNote: allowDownload
      ? 'Download permitted by Jamendo and track licence.'
      : 'Streaming only. Download is not permitted for this track.',
    isVerified: Boolean(ccUrl),
  };
}

function parseYear(releasedate?: string): number | undefined {
  if (!releasedate) return undefined;
  const match = releasedate.match(/^(\d{4})/);
  if (!match) return undefined;
  const year = Number(match[1]);
  return Number.isInteger(year) && year > 1900 && year < 2100 ? year : undefined;
}

export class JamendoSourceAdapter implements MusicSourceAdapter {
  readonly id = 'jamendo' as const;
  readonly name = 'Jamendo';
  readonly description = 'Independent Creative Commons music via Jamendo API v3.0 (public client_id required).';
  readonly capabilities: SourceCapabilities = {
    canSearch: true,
    canDiscover: true,
    canStream: true,
    canDownload: true,
    requiresAuthConfig: true,
    supportsLocalImport: false,
  };

  private readonly clientIdOverride?: string;
  private readonly defaultPageSize: number;

  constructor(options: JamendoAdapterOptions = {}) {
    this.clientIdOverride = options.clientId;
    this.defaultPageSize = Math.max(1, options.pageSize ?? DEFAULT_PAGE_SIZE);
  }

  private getClientId(): string | undefined {
    return this.clientIdOverride !== undefined
      ? readJamendoClientId(this.clientIdOverride)
      : readJamendoClientId();
  }

  getStatus(): SourceStatus {
    return this.getClientId() ? 'ready' : 'unconfigured';
  }

  private async fetchTracks(
    params: URLSearchParams,
    page: number,
    pageSize: number,
    signal?: AbortSignal,
  ): Promise<SearchResult> {
    if (signal?.aborted) {
      throw createSourceError(this.id, 'aborted', 'Jamendo request was cancelled.', { retryable: false });
    }

    const clientId = this.getClientId();
    if (!clientId) {
      throw createSourceError(
        this.id,
        'unconfigured',
        'Jamendo is not configured. Set VITE_JAMENDO_CLIENT_ID in your .env file (note: VITE_ values are public browser config).',
        { retryable: false },
      );
    }

    params.set('client_id', clientId);
    params.set('format', 'json');
    params.set('limit', String(pageSize));
    params.set('offset', String((page - 1) * pageSize));
    params.set('type', 'single albumtrack');
    params.set('audioformat', 'mp32');
    params.set('imagesize', '300');

    let data: JamendoApiResponse;
    try {
      data = await fetchJson<JamendoApiResponse>(`${JAMENDO_API_BASE}/tracks/?${params.toString()}`, signal);
    } catch (err) {
      throw toSourceError(this.id, err, 'Failed to query Jamendo API.');
    }

    if (!data || typeof data !== 'object' || !data.headers || !Array.isArray(data.results)) {
      throw createSourceError(this.id, 'invalid_response', 'Jamendo returned an unexpected response payload.', {
        retryable: false,
      });
    }

    if (data.headers.status !== 'success') {
      const code = data.headers.code;
      const message = data.headers.error_message || 'Jamendo returned an unsuccessful response.';
      if (code === 11 || code === 12 || /rate|limit|quota/i.test(message)) {
        throw createSourceError(this.id, 'rate_limited', message, { retryable: true });
      }
      throw createSourceError(this.id, 'invalid_response', message, { retryable: false });
    }

    const tracks: Track[] = data.results.map((item) => {
      const license = buildJamendoLicense(item);
      const track: Track = {
        id: `jamendo-${item.id}`,
        sourceId: 'jamendo',
        externalId: String(item.id),
        title: cleanText(item.name, 'Untitled track'),
        artist: cleanText(item.artist_name),
        album: cleanText(item.album_name, 'Single'),
        artworkUrl: item.image?.trim() || undefined,
        durationSec: parseDurationToSeconds(item.duration),
        streamUrl: item.audio?.trim() || undefined,
        sourceUrl: item.shareurl?.trim() || `https://www.jamendo.com/track/${encodeURIComponent(String(item.id))}`,
        year: parseYear(item.releasedate),
        quality: detectAudioQuality({
          providerFormat: 'MP3',
          mimeType: 'audio/mpeg',
          customNote: 'Jamendo API v3.0 MP3 stream (lossy). Not lossless.',
        }),
        license,
      };
      if (license.allowDownload && item.audiodownload?.trim()) {
        track.downloadUrl = item.audiodownload.trim();
      }
      return track;
    });

    const reportedTotal = typeof data.headers.results_count === 'number' ? data.headers.results_count : undefined;
    const offset = (page - 1) * pageSize;
    const hasMore =
      reportedTotal !== undefined
        ? offset + tracks.length < reportedTotal
        : tracks.length === pageSize;

    return {
      sourceId: this.id,
      tracks,
      total: reportedTotal ?? offset + tracks.length,
      page,
      pageSize,
      hasMore,
    };
  }

  async search(query: SearchQuery): Promise<SearchResult> {
    const page = Math.max(1, query.page ?? 1);
    const pageSize = Math.max(1, query.pageSize ?? this.defaultPageSize);

    if (query.losslessOnly) {
      return {
        sourceId: this.id,
        tracks: [],
        total: 0,
        page,
        pageSize,
        hasMore: false,
        warnings: ['Jamendo API v3.0 streams are served as lossy MP3 and excluded by the lossless-only filter.'],
      };
    }

    const params = new URLSearchParams({ namesearch: query.query.trim() });
    return this.fetchTracks(params, page, pageSize, query.signal);
  }

  async discover(page = 1, signal?: AbortSignal): Promise<SearchResult> {
    const params = new URLSearchParams({ order: 'popularity_week' });
    return this.fetchTracks(params, Math.max(1, page), this.defaultPageSize, signal);
  }
}
