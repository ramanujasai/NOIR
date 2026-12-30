import { describe, expect, it, afterEach, vi } from 'vitest';
import { JamendoSourceAdapter } from '../src/sources/jamendoAdapter';

afterEach(() => vi.restoreAllMocks());

describe('JamendoSourceAdapter', () => {
  it('reports unconfigured status and rejects search when client ID is missing', async () => {
    const adapter = new JamendoSourceAdapter({ clientId: '' });
    expect(adapter.getStatus()).toBe('unconfigured');
    await expect(adapter.search({ query: 'ambient' })).rejects.toMatchObject({
      sourceId: 'jamendo',
      code: 'unconfigured',
    });
  });

  it('normalizes tracks, parses CC license, and distinguishes streaming from download permission', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          headers: { status: 'success', results_count: 2 },
          results: [
            {
              id: 101,
              name: 'Glass Harbour',
              artist_name: 'Nora Vale',
              album_name: 'Static',
              duration: 210,
              audio: 'https://cdn.example/101.mp3',
              audiodownload: 'https://cdn.example/101-dl.mp3',
              audiodownload_allowed: true,
              image: 'https://cdn.example/101.jpg',
              shareurl: 'https://www.jamendo.com/track/101',
              license_ccurl: 'https://creativecommons.org/licenses/by-nc-sa/4.0/',
              releasedate: '2024-05-12',
            },
            {
              id: 102,
              name: 'No Download Track',
              artist_name: 'Echoes',
              audio: 'https://cdn.example/102.mp3',
              audiodownload: 'https://cdn.example/102-dl.mp3',
              audiodownload_allowed: false,
            },
          ],
        }),
      ),
    );

    const adapter = new JamendoSourceAdapter({ clientId: 'test-client-id', pageSize: 20 });
    expect(adapter.getStatus()).toBe('ready');

    const result = await adapter.search({ query: 'glass' });
    expect(result.tracks).toHaveLength(2);
    expect(result.hasMore).toBe(false);

    const t1 = result.tracks[0]!;
    expect(t1.quality.losslessStatus).toBe('lossy');
    expect(t1.quality.codec).toBe('MP3');
    expect(t1.license.name).toBe('CC BY-NC-SA 4.0');
    expect(t1.license.allowDownload).toBe(true);
    expect(t1.downloadUrl).toBe('https://cdn.example/101-dl.mp3');
    expect(t1.year).toBe(2024);

    const t2 = result.tracks[1]!;
    expect(t2.streamUrl).toBe('https://cdn.example/102.mp3');
    expect(t2.license.allowDownload).toBe(false);
    expect(t2.downloadUrl).toBeUndefined();
    expect(t2.album).toBe('Single');
  });

  it('returns empty with warning when losslessOnly is requested', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const adapter = new JamendoSourceAdapter({ clientId: 'test-client-id' });
    const result = await adapter.search({ query: 'piano', losslessOnly: true });
    expect(result.tracks).toEqual([]);
    expect(result.warnings?.[0]).toMatch(/lossy MP3/i);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('handles pagination, empty results, rate limits, malformed JSON, and AbortSignal', async () => {
    const adapter = new JamendoSourceAdapter({ clientId: 'test-client-id', pageSize: 1 });

    // Empty result
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ headers: { status: 'success', results_count: 0 }, results: [] })),
    );
    const empty = await adapter.search({ query: 'nonexistent' });
    expect(empty.tracks).toEqual([]);
    expect(empty.hasMore).toBe(false);

    // Pagination hasMore = true
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          headers: { status: 'success', results_count: 3 },
          results: [{ id: 1, name: 'Track 1' }],
        }),
      ),
    );
    const page1 = await adapter.discover(1);
    expect(page1.hasMore).toBe(true);

    // HTTP 429 rate limit
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response('Too Many Requests', { status: 429 }));
    await expect(adapter.search({ query: 'rate' })).rejects.toMatchObject({
      sourceId: 'jamendo',
      code: 'rate_limited',
      retryable: true,
    });

    // Malformed payload
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(JSON.stringify({ broken: true })));
    await expect(adapter.search({ query: 'bad' })).rejects.toMatchObject({
      sourceId: 'jamendo',
      code: 'invalid_response',
    });

    // Network failure
    vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await expect(adapter.search({ query: 'offline' })).rejects.toMatchObject({
      sourceId: 'jamendo',
      code: 'network',
      retryable: true,
    });

    // AbortSignal
    const controller = new AbortController();
    controller.abort();
    await expect(adapter.search({ query: 'cancel', signal: controller.signal })).rejects.toMatchObject({
      sourceId: 'jamendo',
      code: 'aborted',
    });
  });
});
