import type {
  AggregatedSearchResult,
  MusicSourceAdapter,
  SearchQuery,
  SearchResult,
  SearchSortBy,
  SourceError,
  SourceStatus,
} from '../types/source';
import type { SourceId, Track } from '../types/track';
import { createSourceError, isAbortError, toSourceError } from '../utils/http';
import { InternetArchiveSourceAdapter } from './internetArchiveAdapter';
import { JamendoSourceAdapter, type JamendoAdapterOptions } from './jamendoAdapter';
import { LocalSourceAdapter, type LocalAdapterOptions } from './localAdapter';

export interface SourceSearchOptions {
  sources?: SourceId[];
  page?: number;
  pageSize?: number;
  losslessOnly?: boolean;
  sortBy?: SearchSortBy;
  signal?: AbortSignal;
  /** When true, cancels any previously active request on this manager. Defaults to true. */
  cancelPrevious?: boolean;
}

export interface DiscoverOptions {
  sources?: SourceId[];
  page?: number;
  losslessOnly?: boolean;
  sortBy?: SearchSortBy;
  signal?: AbortSignal;
  cancelPrevious?: boolean;
}

export interface DefaultSourceManagerOptions {
  local?: LocalAdapterOptions;
  jamendo?: JamendoAdapterOptions;
}

interface SourceEntry {
  adapter: MusicSourceAdapter;
  enabled: boolean;
}

function getTrackStableKey(track: Track): string {
  if (track.sourceId && track.externalId) {
    return `${track.sourceId}:${track.externalId}`;
  }
  return track.id;
}

function deduplicateTracks(tracks: Track[]): Track[] {
  const seen = new Set<string>();
  const unique: Track[] = [];
  for (const track of tracks) {
    const key = getTrackStableKey(track);
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(track);
  }
  return unique;
}

function qualityRank(track: Track): number {
  const status = track.quality.losslessStatus;
  if (status === 'lossless') return 3;
  if (status === 'lossy') return 1;
  // Unknown quality is never ranked above verified lossless (or known lossy).
  return 0;
}

export function sortTracks(tracks: Track[], sortBy: SearchSortBy): Track[] {
  if (sortBy === 'relevance') {
    // Preserve provider order; NOIR never fabricates relevance scores.
    return [...tracks];
  }

  return [...tracks].sort((a, b) => {
    switch (sortBy) {
      case 'title':
        return a.title.localeCompare(b.title);
      case 'artist':
        return a.artist.localeCompare(b.artist) || a.title.localeCompare(b.title);
      case 'duration': {
        const da = a.durationSec ?? Number.POSITIVE_INFINITY;
        const db = b.durationSec ?? Number.POSITIVE_INFINITY;
        return da - db;
      }
      case 'source':
        return a.sourceId.localeCompare(b.sourceId) || a.title.localeCompare(b.title);
      case 'quality': {
        const rankDiff = qualityRank(b) - qualityRank(a);
        if (rankDiff !== 0) return rankDiff;
        const depthDiff = (b.quality.bitDepth ?? 0) - (a.quality.bitDepth ?? 0);
        if (depthDiff !== 0) return depthDiff;
        return (b.quality.sampleRateHz ?? 0) - (a.quality.sampleRateHz ?? 0);
      }
      default:
        return 0;
    }
  });
}

function mergeAbortSignals(
  callerSignal: AbortSignal | undefined,
  internalController: AbortController,
): () => void {
  if (!callerSignal) return () => undefined;

  if (callerSignal.aborted) {
    internalController.abort(callerSignal.reason);
    return () => undefined;
  }

  const onAbort = () => {
    internalController.abort(callerSignal.reason);
  };
  callerSignal.addEventListener('abort', onAbort, { once: true });
  return () => {
    callerSignal.removeEventListener('abort', onAbort);
  };
}

export class SourceManager {
  private readonly registry = new Map<SourceId, SourceEntry>();
  private activeController: AbortController | null = null;
  private latestRequestId = 0;

  // --- Dynamic Source Registry ---

  registerSource(adapter: MusicSourceAdapter, options: { enabled?: boolean } = {}): void {
    if (this.registry.has(adapter.id)) {
      throw createSourceError(
        adapter.id,
        'invalid_response',
        `Source "${adapter.id}" is already registered.`,
        { retryable: false },
      );
    }
    this.registry.set(adapter.id, {
      adapter,
      enabled: options.enabled ?? true,
    });
  }

  unregisterSource(sourceId: SourceId): boolean {
    return this.registry.delete(sourceId);
  }

  getSource(sourceId: SourceId): MusicSourceAdapter | undefined {
    return this.registry.get(sourceId)?.adapter;
  }

  getSources(options: { enabledOnly?: boolean } = {}): MusicSourceAdapter[] {
    const entries = Array.from(this.registry.values());
    const filtered = options.enabledOnly ? entries.filter((entry) => entry.enabled) : entries;
    return filtered.map((entry) => entry.adapter);
  }

  getSourceStatus(sourceId: SourceId): SourceStatus {
    const entry = this.registry.get(sourceId);
    if (!entry) return 'unavailable';
    if (!entry.enabled) return 'unavailable';
    return entry.adapter.getStatus();
  }

  getAllStatuses(): Partial<Record<SourceId, SourceStatus>> {
    const statuses: Partial<Record<SourceId, SourceStatus>> = {};
    for (const [id] of this.registry) {
      statuses[id] = this.getSourceStatus(id);
    }
    return statuses;
  }

  enableSource(sourceId: SourceId): void {
    const entry = this.registry.get(sourceId);
    if (!entry) {
      throw createSourceError(sourceId, 'unavailable', `Source "${sourceId}" is not registered.`, {
        retryable: false,
      });
    }
    entry.enabled = true;
  }

  disableSource(sourceId: SourceId): void {
    const entry = this.registry.get(sourceId);
    if (!entry) {
      throw createSourceError(sourceId, 'unavailable', `Source "${sourceId}" is not registered.`, {
        retryable: false,
      });
    }
    entry.enabled = false;
  }

  isSourceEnabled(sourceId: SourceId): boolean {
    return this.registry.get(sourceId)?.enabled ?? false;
  }

  // --- Cancellation ---

  cancelActiveRequests(): void {
    if (this.activeController) {
      this.activeController.abort();
      this.activeController = null;
    }
  }

  // --- Single-Source Search ---

  async searchSource(
    sourceId: SourceId,
    query: string,
    options: Omit<SourceSearchOptions, 'sources'> = {},
  ): Promise<SearchResult> {
    const entry = this.registry.get(sourceId);
    if (!entry) {
      throw createSourceError(sourceId, 'unavailable', `Source "${sourceId}" is not registered.`, {
        retryable: false,
      });
    }
    if (!entry.enabled) {
      throw createSourceError(sourceId, 'unavailable', `Source "${sourceId}" is currently disabled.`, {
        retryable: false,
      });
    }

    const searchQuery: SearchQuery = {
      query,
      page: Math.max(1, options.page ?? 1),
      pageSize: options.pageSize,
      losslessOnly: options.losslessOnly,
      signal: options.signal,
    };

    try {
      const result = await entry.adapter.search(searchQuery);
      const tracks = options.losslessOnly
        ? result.tracks.filter((track) => track.quality.losslessStatus === 'lossless')
        : result.tracks;
      const deduped = deduplicateTracks(tracks);
      const sorted = options.sortBy ? sortTracks(deduped, options.sortBy) : deduped;
      return {
        ...result,
        tracks: sorted,
      };
    } catch (err) {
      throw toSourceError(sourceId, err, `Search failed for source "${sourceId}".`);
    }
  }

  // --- Multi-Source Unified Search & Discovery ---

  private resolveTargetAdapters(requestedSources?: SourceId[]): {
    adapters: MusicSourceAdapter[];
    preErrors: SourceError[];
  } {
    const preErrors: SourceError[] = [];

    if (!requestedSources || requestedSources.length === 0) {
      return {
        adapters: this.getSources({ enabledOnly: true }),
        preErrors,
      };
    }

    const adapters: MusicSourceAdapter[] = [];
    for (const sourceId of Array.from(new Set(requestedSources))) {
      const entry = this.registry.get(sourceId);
      if (!entry) {
        preErrors.push(
          createSourceError(sourceId, 'unavailable', `Source "${sourceId}" is not registered.`, {
            retryable: false,
          }),
        );
        continue;
      }
      if (!entry.enabled) {
        preErrors.push(
          createSourceError(sourceId, 'unavailable', `Source "${sourceId}" is disabled.`, {
            retryable: false,
          }),
        );
        continue;
      }
      adapters.push(entry.adapter);
    }

    return { adapters, preErrors };
  }

  private async executeAggregated(
    mode: 'search' | 'discover',
    query: string,
    options: SourceSearchOptions,
  ): Promise<AggregatedSearchResult> {
    const startedAt = Date.now();
    const page = Math.max(1, options.page ?? 1);
    const sortBy: SearchSortBy = options.sortBy ?? 'relevance';
    const cancelPrevious = options.cancelPrevious ?? true;

    if (options.signal?.aborted) {
      throw createSourceError('local', 'aborted', 'Request was cancelled.', { retryable: false });
    }

    if (cancelPrevious) {
      this.cancelActiveRequests();
    }

    const controller = new AbortController();
    const requestId = ++this.latestRequestId;
    if (cancelPrevious) {
      this.activeController = controller;
    }

    const detachCallerSignal = mergeAbortSignals(options.signal, controller);

    try {
      const { adapters, preErrors } = this.resolveTargetAdapters(options.sources);
      const errors: SourceError[] = [...preErrors];
      const warnings: string[] = [];
      const bySource: Partial<Record<SourceId, SearchResult>> = {};
      const combinedTracks: Track[] = [];
      let total = 0;
      let hasMore = false;

      const tasks = adapters.map(async (adapter): Promise<SearchResult> => {
        if (controller.signal.aborted) {
          throw createSourceError(adapter.id, 'aborted', 'Request was cancelled.', { retryable: false });
        }

        const status = adapter.getStatus();
        if (status === 'unconfigured') {
          throw createSourceError(
            adapter.id,
            'unconfigured',
            `${adapter.name} is not configured.`,
            { retryable: false },
          );
        }

        if (mode === 'discover' && typeof adapter.discover === 'function') {
          return adapter.discover(page, controller.signal);
        }

        return adapter.search({
          query,
          page,
          pageSize: options.pageSize,
          losslessOnly: options.losslessOnly,
          signal: controller.signal,
        });
      });

      const settled = await Promise.allSettled(tasks);

      if (controller.signal.aborted || (cancelPrevious && requestId !== this.latestRequestId)) {
        const abortSource = adapters[0]?.id ?? 'local';
        throw createSourceError(abortSource, 'aborted', 'Request was cancelled.', { retryable: false });
      }

      settled.forEach((outcome, index) => {
        const adapter = adapters[index];
        if (!adapter) return;

        if (outcome.status === 'fulfilled') {
          const res = outcome.value;
          const filteredTracks = options.losslessOnly
            ? res.tracks.filter((track) => track.quality.losslessStatus === 'lossless')
            : res.tracks;

          const normalizedResult: SearchResult = {
            ...res,
            tracks: filteredTracks,
          };
          bySource[adapter.id] = normalizedResult;
          combinedTracks.push(...filteredTracks);
          total += res.total;
          hasMore ||= res.hasMore;
          if (res.warnings?.length) {
            warnings.push(...res.warnings);
          }
        } else {
          const reason = outcome.reason;
          if (isAbortError(reason)) {
            errors.push(
              createSourceError(adapter.id, 'aborted', 'Request was cancelled.', {
                retryable: false,
                cause: reason,
              }),
            );
          } else {
            errors.push(toSourceError(adapter.id, reason, `${adapter.name} request failed.`));
          }
        }
      });

      const uniqueTracks = deduplicateTracks(combinedTracks);
      const sortedTracks = sortTracks(uniqueTracks, sortBy);

      const aggregated: AggregatedSearchResult = {
        tracks: sortedTracks,
        bySource,
        errors,
        total,
        hasMore,
        statuses: this.getAllStatuses(),
        page,
        durationMs: Date.now() - startedAt,
        sortBy,
      };
      if (warnings.length > 0) {
        aggregated.warnings = warnings;
      }
      return aggregated;
    } finally {
      detachCallerSignal();
      if (this.activeController === controller) {
        this.activeController = null;
      }
    }
  }

  async search(query: string, options: SourceSearchOptions = {}): Promise<AggregatedSearchResult> {
    return this.executeAggregated('search', query, options);
  }

  async discover(options: DiscoverOptions = {}): Promise<AggregatedSearchResult> {
    return this.executeAggregated('discover', '', options);
  }
}

export function createDefaultSourceManager(options: DefaultSourceManagerOptions = {}): SourceManager {
  const manager = new SourceManager();
  manager.registerSource(new LocalSourceAdapter(options.local));
  manager.registerSource(new JamendoSourceAdapter(options.jamendo));
  manager.registerSource(new InternetArchiveSourceAdapter());
  return manager;
}
