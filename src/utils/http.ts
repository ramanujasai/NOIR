import type { SourceError, SourceErrorCode } from '../types/source';
import type { SourceId } from '../types/track';

export class HttpError extends Error {
  readonly statusCode: number;
  readonly url: string;

  constructor(statusCode: number, url: string, message?: string) {
    super(message ?? `Request failed (${statusCode})`);
    this.name = 'HttpError';
    this.statusCode = statusCode;
    this.url = url;
  }
}

export function isAbortError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  return (error as { name?: unknown }).name === 'AbortError';
}

export function createSourceError(
  sourceId: SourceId,
  code: SourceErrorCode,
  message: string,
  options: { statusCode?: number; retryable?: boolean; cause?: unknown } = {},
): SourceError {
  const err: SourceError = {
    sourceId,
    code,
    message,
    retryable: options.retryable ?? (code === 'network' || code === 'rate_limited' || code === 'timeout'),
  };
  if (options.statusCode !== undefined) err.statusCode = options.statusCode;
  if (options.cause !== undefined) err.cause = options.cause;
  return err;
}

export function isSourceError(value: unknown): value is SourceError {
  return (
    typeof value === 'object' &&
    value !== null &&
    'sourceId' in value &&
    'code' in value &&
    'message' in value &&
    'retryable' in value
  );
}

export function toSourceError(sourceId: SourceId, error: unknown, fallbackMessage: string): SourceError {
  if (isSourceError(error)) return error;
  if (isAbortError(error)) {
    return createSourceError(sourceId, 'aborted', 'Request was cancelled.', { retryable: false, cause: error });
  }
  if (error instanceof HttpError) {
    if (error.statusCode === 429) {
      return createSourceError(sourceId, 'rate_limited', 'Provider rate limit reached. Please retry shortly.', {
        statusCode: 429,
        retryable: true,
        cause: error,
      });
    }
    if (error.statusCode === 401 || error.statusCode === 403) {
      return createSourceError(sourceId, 'permission_denied', `Access denied by provider (${error.statusCode}).`, {
        statusCode: error.statusCode,
        retryable: false,
        cause: error,
      });
    }
    if (error.statusCode === 404) {
      return createSourceError(sourceId, 'not_found', 'Requested resource was not found.', {
        statusCode: 404,
        retryable: false,
        cause: error,
      });
    }
    return createSourceError(sourceId, 'network', error.message, {
      statusCode: error.statusCode,
      retryable: error.statusCode >= 500,
      cause: error,
    });
  }
  if (error instanceof SyntaxError) {
    return createSourceError(sourceId, 'invalid_response', 'Provider returned malformed JSON.', {
      retryable: false,
      cause: error,
    });
  }
  if (error instanceof TypeError) {
    return createSourceError(sourceId, 'network', error.message || 'Network request failed.', {
      retryable: true,
      cause: error,
    });
  }
  return createSourceError(
    sourceId,
    'unknown',
    error instanceof Error ? error.message : fallbackMessage,
    { retryable: false, cause: error },
  );
}

export async function fetchJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(url, { signal, headers: { Accept: 'application/json' } });
  if (!response.ok) {
    throw new HttpError(response.status, url, `Request failed (${response.status})`);
  }
  return response.json() as Promise<T>;
}

export function cleanText(value: unknown, fallback = 'Unknown'): string {
  if (typeof value !== 'string') return fallback;
  const cleaned = value.replace(/<[^>]*>/g, '').trim();
  return cleaned || fallback;
}
