import type { NoirStore } from '../state/useNoirStore';

function extractErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message.trim()) return error.message;
  return fallback;
}

/**
 * Handles intentionally unawaited store action promises so rejections never become
 * unhandled promise rejections. Errors are surfaced via the store's error state
 * without duplicating messages that the store already recorded.
 */
export function handleStoreAction(
  promise: Promise<unknown>,
  store: NoirStore,
  fallbackMessage: string,
): void {
  promise.catch((error: unknown) => {
    const message = extractErrorMessage(error, fallbackMessage);
    if (!store.getSnapshot().storageError) {
      store.reportStorageError(message);
    }
  });
}
