import type {
  MusicSourceAdapter,
  SearchQuery,
  SearchResult,
  SourceCapabilities,
  SourceStatus,
} from '../types/source';
import type { LicenseInfo, Track } from '../types/track';
import { detectAudioQuality, isVerifiedLossless } from '../utils/audioFormat';
import { parseDurationToSeconds } from '../utils/format';
import { cleanText, createSourceError, fetchJson, isAbortError, toSourceError } from '../utils/http';

interface ArchiveSearchDoc {
  identifier?: string;
  title?: string;
  creator?: string | string[];
  year?: string | number;
}

interface ArchiveSearchResponse {
  response?: {
    numFound?: number;
    docs?: ArchiveSearchDoc[];
  };
}

interface ArchiveFile {
  name?: string;
  format?: string;
  source?: string;
  size?: string | number;
  private?: string;
  length?: string | number;
}

interface ArchiveMetadataResponse {
  metadata?: {
    title?: string;
    creator?: string | string[];
    licenseurl?: string;
    rights?: string;
    year?: string | number;
    date?: string;
    subject?: string | string[];
  };
  files?: ArchiveFile[];
}

export interface InternetArchiveAdapterOptions {
  pageSize?: number;
}

const DEFAULT_PAGE_SIZE = 12;
const ARCHIVE_BASE = 'https://archive.org';
const AUDIO_EXT_REGEX = /\.(flac|wav|wave|aif|aiff|alac|mp3|ogg|oga|opus|m4a|aac)$/i;
const PLAYABLE_FORMAT_REGEX = /\b(flac|alac|wav|wave|aiff|mp3|mpeg|ogg|vorbis|opus|aac|advanced audio coding)\b/i;

function firstText(value: unknown, fallback = 'Unknown'): string {
  if (Array.isArray(value)) {
    return cleanText(value[0], fallback);
  }
  return cleanText(value, fallback);
}

function parsePositiveInt(value: unknown): number | undefined {
  const num = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : Number.NaN;
  return Number.isFinite(num) && num > 0 ? Math.round(num) : undefined;
}

function parseYear(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isInteger(value) && value > 1800 && value < 2100) {
    return value;
  }
  if (typeof value === 'string') {
    const match = value.match(/(\d{4})/);
    if (match) {
      const year = Number(match[1]);
      if (Number.isInteger(year) && year > 1800 && year < 2100) return year;
    }
  }
  return undefined;
}

function parseGenres(subject: unknown): string[] | undefined {
  if (!subject) return undefined;
  const list = Array.isArray(subject) ? subject : [subject];
  const cleaned = list
    .map((item) => (typeof item === 'string' ? item.trim() : ''))
    .filter(Boolean)
    .slice(0, 5);
  return cleaned.length > 0 ? cleaned : undefined;
}

/**
 * Evaluates Internet Archive item license/rights strictly.
 * Never assumes unspecified rights mean public domain or grant download permission.
 */
function buildArchiveLicense(meta: NonNullable<ArchiveMetadataResponse['metadata']>, title: string, artist: string): LicenseInfo {
  const licenseUrl = typeof meta.licenseurl === 'string' && meta.licenseurl.trim()
    ? meta.licenseurl.trim()
    : undefined;
  const rightsText = typeof meta.rights === 'string' && meta.rights.trim()
    ? cleanText(meta.rights)
    : undefined;

  const isExplicitOpenLicenseUrl = Boolean(
    licenseUrl && /(creativecommons\.org\/(licenses|publicdomain)|rightsstatements\.org\/vocab\/NoC)/i.test(licenseUrl),
  );
  const isExplicitPublicDomainText = Boolean(
    rightsText && /\b(public domain|cc0|no known copyright|creative commons)\b/i.test(rightsText),
  );

  const allowDownload = isExplicitOpenLicenseUrl || isExplicitPublicDomainText;
  const isVerified = Boolean(licenseUrl || rightsText);
  const name = rightsText ?? (licenseUrl ? 'See linked licence' : 'Rights not specified');

  return {
    name,
    url: licenseUrl,
    provider: 'archive',
    attributionText: `"${title}" by ${artist} — via Internet Archive`,
    allowDownload,
    downloadNote: allowDownload
      ? 'Licence/rights metadata appears to permit access; confirm item terms before redistribution.'
      : 'Rights not explicitly verified as open. Check the original Internet Archive item page before downloading.',
    isVerified,
  };
}

function scoreAudioCandidate(file: ArchiveFile, losslessOnly: boolean): number {
  const quality = detectAudioQuality({
    fileName: file.name,
    providerFormat: file.format,
  });

  if (losslessOnly && !isVerifiedLossless(quality)) {
    return -1;
  }

  // Prefer verified lossless first, then browser-friendly lossy codecs, avoiding unverified formats.
  if (quality.codec === 'FLAC') return 100;
  if (quality.codec === 'WAV') return 90;
  if (quality.codec === 'AIFF') return 85;
  if (quality.codec === 'ALAC') return 80;
  if (quality.codec === 'OGG_VORBIS') return 60;
  if (quality.codec === 'OPUS') return 58;
  if (quality.codec === 'MP3') return 55;
  if (quality.codec === 'AAC') return 50;
  if (quality.losslessStatus === 'unknown') return 20;
  return 10;
}

function selectBestAudioFile(files: ArchiveFile[] | undefined, losslessOnly: boolean): ArchiveFile | null {
  if (!Array.isArray(files) || files.length === 0) return null;

  const candidates = files.filter((file): file is ArchiveFile & { name: string } => {
    if (!file || typeof file.name !== 'string' || !file.name.trim()) return false;
    if (file.private === 'true') return false;
    return AUDIO_EXT_REGEX.test(file.name) || PLAYABLE_FORMAT_REGEX.test(file.format ?? '');
  });

  if (candidates.length === 0) return null;

  let best: (ArchiveFile & { name: string }) | null = null;
  let bestScore = -1;

  for (const file of candidates) {
    const score = scoreAudioCandidate(file, losslessOnly);
    if (score > bestScore) {
      bestScore = score;
      best = file;
    }
  }

  return bestScore >= 0 ? best : null;
}

export class InternetArchiveSourceAdapter implements MusicSourceAdapter {
  readonly id = 'archive' as const;
  readonly name = 'Internet Archive';
  readonly description = 'Public audio recordings and archival collections via Archive.org APIs (no key required).';
  readonly capabilities: SourceCapabilities = {
    canSearch: true,
    canDiscover: true,
    canStream: true,
    canDownload: true,
    requiresAuthConfig: false,
    supportsLocalImport: false,
  };

  private readonly defaultPageSize: number;

  constructor(options: InternetArchiveAdapterOptions = {}) {
    this.defaultPageSize = Math.max(1, options.pageSize ?? DEFAULT_PAGE_SIZE);
  }

  getStatus(): SourceStatus {
    return 'ready';
  }

  private async runSearch(
    rawQuery: string,
    page: number,
    pageSize: number,
    losslessOnly: boolean,
    sort: string | undefined,
    signal?: AbortSignal,
  ): Promise<SearchResult> {
    if (signal?.aborted) {
      throw createSourceError(this.id, 'aborted', 'Internet Archive search was cancelled.', { retryable: false });
    }

    const sanitizedTerm = rawQuery.trim();
    const params = new URLSearchParams({
      q: sanitizedTerm ? `(${sanitizedTerm}) AND mediatype:audio` : 'mediatype:audio AND format:FLAC',
      fl: 'identifier,title,creator,year',
      rows: String(pageSize),
      page: String(page),
      output: 'json',
    });
    if (sort) {
      params.set('sort[]', sort);
    }

    let searchResponse: ArchiveSearchResponse;
    try {
      searchResponse = await fetchJson<ArchiveSearchResponse>(
        `${ARCHIVE_BASE}/advancedsearch.php?${params.toString()}`,
        signal,
      );
    } catch (err) {
      throw toSourceError(this.id, err, 'Failed to query Internet Archive search API.');
    }

    if (!searchResponse || typeof searchResponse !== 'object' || !Array.isArray(searchResponse.response?.docs)) {
      throw createSourceError(this.id, 'invalid_response', 'Internet Archive returned malformed search results.', {
        retryable: false,
      });
    }

    const docs = searchResponse.response.docs;
    const warnings: string[] = [];

    const settled = await Promise.all(
      docs.map(async (doc): Promise<Track | null> => {
        if (!doc.identifier || typeof doc.identifier !== 'string') {
          warnings.push('Skipped an archive entry missing a valid identifier.');
          return null;
        }
        const identifier = doc.identifier.trim();
        let metadata: ArchiveMetadataResponse;
        try {
          metadata = await fetchJson<ArchiveMetadataResponse>(
            `${ARCHIVE_BASE}/metadata/${encodeURIComponent(identifier)}`,
            signal,
          );
        } catch (err) {
          // Always propagate cancellation immediately.
          if (isAbortError(err)) throw err;
          const mapped = toSourceError(this.id, err, `Metadata lookup failed for ${identifier}.`);
          warnings.push(`${identifier}: ${mapped.message}`);
          return null;
        }

        if (!metadata || typeof metadata !== 'object' || !Array.isArray(metadata.files)) {
          warnings.push(`${identifier}: Malformed metadata payload.`);
          return null;
        }

        const chosen = selectBestAudioFile(metadata.files, losslessOnly);
        if (!chosen || !chosen.name) {
          return null;
        }

        const itemMeta = metadata.metadata ?? {};
        const title = cleanText(itemMeta.title ?? doc.title, identifier);
        const artist = firstText(itemMeta.creator ?? doc.creator);
        const license = buildArchiveLicense(itemMeta, title, artist);
        const quality = detectAudioQuality({
          fileName: chosen.name,
          providerFormat: chosen.format,
        });

        const encodedPath = chosen.name.split('/').map(encodeURIComponent).join('/');
        const mediaUrl = `${ARCHIVE_BASE}/download/${encodeURIComponent(identifier)}/${encodedPath}`;

        const track: Track = {
          id: `archive-${identifier}-${chosen.name}`,
          sourceId: 'archive',
          externalId: identifier,
          title,
          artist,
          album: cleanText(
            itemMeta.year !== undefined ? String(itemMeta.year) : doc.year !== undefined ? String(doc.year) : undefined,
            'Archive recording',
          ),
          artworkUrl: `${ARCHIVE_BASE}/services/img/${encodeURIComponent(identifier)}`,
          durationSec: parseDurationToSeconds(chosen.length),
          streamUrl: mediaUrl,
          sourceUrl: `${ARCHIVE_BASE}/details/${encodeURIComponent(identifier)}`,
          fileSizeBytes: parsePositiveInt(chosen.size),
          year: parseYear(itemMeta.year ?? itemMeta.date ?? doc.year),
          genres: parseGenres(itemMeta.subject),
          quality,
          license,
        };

        if (license.allowDownload) {
          track.downloadUrl = mediaUrl;
        }

        return track;
      }),
    );

    const tracks = settled.filter((track): track is Track => track !== null);
    const total = typeof searchResponse.response?.numFound === 'number'
      ? searchResponse.response.numFound
      : tracks.length;

    const result: SearchResult = {
      sourceId: this.id,
      tracks,
      total,
      page,
      pageSize,
      hasMore: page * pageSize < total,
    };
    if (warnings.length > 0) {
      result.warnings = warnings;
    }
    return result;
  }

  async search(query: SearchQuery): Promise<SearchResult> {
    const page = Math.max(1, query.page ?? 1);
    const pageSize = Math.max(1, query.pageSize ?? this.defaultPageSize);
    return this.runSearch(query.query, page, pageSize, Boolean(query.losslessOnly), undefined, query.signal);
  }

  async discover(page = 1, signal?: AbortSignal): Promise<SearchResult> {
    return this.runSearch('', Math.max(1, page), this.defaultPageSize, false, 'downloads desc', signal);
  }
}
