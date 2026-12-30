import type { SourceId, Track } from './track';

export type SourceStatus = 'ready' | 'unconfigured' | 'error' | 'unavailable';

export type SourceErrorCode =
  | 'unconfigured'
  | 'network'
  | 'rate_limited'
  | 'timeout'
  | 'aborted'
  | 'invalid_response'
  | 'not_found'
  | 'unsupported'
  | 'unsupported_format'
  | 'unavailable'
  | 'permission_denied'
  | 'unknown';

export interface SourceError {
  sourceId: SourceId;
  code: SourceErrorCode;
  message: string;
  statusCode?: number;
  retryable: boolean;
  cause?: unknown;
}

export interface SourceCapabilities {
  canSearch: boolean;
  canDiscover: boolean;
  canStream: boolean;
  canDownload: boolean;
  requiresAuthConfig: boolean;
  supportsLocalImport: boolean;
}

export interface SearchQuery {
  query: string;
  page?: number;
  pageSize?: number;
  sources?: SourceId[];
  losslessOnly?: boolean;
  signal?: AbortSignal;
}

export interface SearchResult {
  sourceId: SourceId;
  tracks: Track[];
  total: number;
  page: number;
  pageSize: number;
  hasMore: boolean;
  warnings?: string[];
}

export type SearchSortBy = 'relevance' | 'title' | 'artist' | 'duration' | 'source' | 'quality';

export interface AggregatedSearchResult {
  tracks: Track[];
  bySource: Partial<Record<SourceId, SearchResult>>;
  errors: SourceError[];
  total: number;
  hasMore: boolean;
  statuses?: Partial<Record<SourceId, SourceStatus>>;
  warnings?: string[];
  page?: number;
  durationMs?: number;
  sortBy?: SearchSortBy;
}

export interface MusicSourceAdapter {
  readonly id: SourceId;
  readonly name: string;
  readonly description: string;
  readonly capabilities: SourceCapabilities;
  getStatus(): SourceStatus;
  search(query: SearchQuery): Promise<SearchResult>;
  discover?(page?: number, signal?: AbortSignal): Promise<SearchResult>;
  getTrack?(id: string, signal?: AbortSignal): Promise<Track | null>;
}
