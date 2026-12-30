import { describe, expect, it, vi } from 'vitest';
import { SourceManager, sortTracks } from '../src/sources/SourceManager';
import type { MusicSourceAdapter, SearchQuery, SearchResult, SourceStatus } from '../src/types/source';
import type { SourceId, Track } from '../src/types/track';
import { detectAudioQuality } from '../src/utils/audioFormat';
import { createSourceError } from '../src/utils/http';

function makeTrack(
  sourceId: SourceId,
  externalId: string,
  overrides: Partial<Track> = {},
): Track {
  return {
    id: `${sourceId}-${externalId}`,
    sourceId,
    externalId,
    title: `Track ${externalId}`,
    artist: `Artist ${sourceId}`,
    album: 'Album',
    durationSec: 180,
    quality: detectAudioQuality({ fileName: 'track.mp3' }),
    license: {
      name: 'Test license',
      provider: sourceId,
      allowDownload: false,
      isVerified: true,
    },
    ...overrides,
  };
}

function makeMockAdapter(
  id: SourceId,
  overrides: Partial<MusicSourceAdapter> & { status?: SourceStatus } = {},
): MusicSourceAdapter {
  const status = overrides.status ?? 'ready';
  return {
    id,
    name: id.toUpperCase(),
    description: `${id} mock`,
    capabilities: {
      canSearch: true,
      canDiscover: true,
      canStream: id !== 'local',
      canDownload: false,
      requiresAuthConfig: id === 'jamendo',
      supportsLocalImport: id === 'local',
    },
    getStatus: () => status,
    search: async (query: SearchQuery): Promise<SearchResult> => ({
      sourceId: id,
      tracks: [makeTrack(id, '1')],
      total: 1,
      page: query.page ?? 1,
      pageSize: query.pageSize ?? 20,
      hasMore: false,
    }),
    ...overrides,
  };
}

describe('SourceManager', () => {
  it('registers, unregisters, prevents duplicates, and manages enable/disable status', () => {
    const manager = new SourceManager();
    const local = makeMockAdapter('local');
    manager.registerSource(local);

    expect(manager.getSource('local')).toBe(local);
    expect(manager.getSources()).toHaveLength(1);
    expect(manager.getSourceStatus('local')).toBe('ready');
    expect(manager.getSourceStatus('jamendo')).toBe('unavailable');

    expect(() => manager.registerSource(local)).toThrow(/already registered/i);

    manager.disableSource('local');
    expect(manager.isSourceEnabled('local')).toBe(false);
    expect(manager.getSourceStatus('local')).toBe('unavailable');

    manager.enableSource('local');
    expect(manager.isSourceEnabled('local')).toBe(true);
    expect(manager.getSourceStatus('local')).toBe('ready');

    expect(manager.unregisterSource('local')).toBe(true);
    expect(manager.unregisterSource('local')).toBe(false);
  });

  it('performs single-source search and rejects unregistered or disabled sources', async () => {
    const manager = new SourceManager();
    manager.registerSource(makeMockAdapter('archive'));

    const res = await manager.searchSource('archive', 'jazz');
    expect(res.sourceId).toBe('archive');
    expect(res.tracks).toHaveLength(1);

    await expect(manager.searchSource('jamendo', 'jazz')).rejects.toMatchObject({
      sourceId: 'jamendo',
      code: 'unavailable',
    });

    manager.disableSource('archive');
    await expect(manager.searchSource('archive', 'jazz')).rejects.toMatchObject({
      sourceId: 'archive',
      code: 'unavailable',
    });
  });

  it('searches multiple sources concurrently and isolates partial provider failures', async () => {
    const manager = new SourceManager();
    manager.registerSource(
      makeMockAdapter('archive', {
        search: async () => ({
          sourceId: 'archive',
          tracks: [makeTrack('archive', 'a1', { title: 'Archive Piece' })],
          total: 1,
          page: 1,
          pageSize: 12,
          hasMore: true,
          warnings: ['One item skipped'],
        }),
      }),
    );
    manager.registerSource(
      makeMockAdapter('jamendo', {
        search: async () => {
          throw createSourceError('jamendo', 'rate_limited', 'Rate limit hit', { retryable: true });
        },
      }),
    );

    const result = await manager.search('ambient');
    expect(result.tracks).toHaveLength(1);
    expect(result.bySource.archive?.tracks).toHaveLength(1);
    expect(result.bySource.jamendo).toBeUndefined();
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toMatchObject({ sourceId: 'jamendo', code: 'rate_limited' });
    expect(result.warnings).toEqual(['One item skipped']);
    expect(result.hasMore).toBe(true);
  });

  it('handles unconfigured Jamendo cleanly without breaking other sources', async () => {
    const manager = new SourceManager();
    const jamendoSearch = vi.fn();
    manager.registerSource(makeMockAdapter('jamendo', { status: 'unconfigured', search: jamendoSearch }));
    manager.registerSource(makeMockAdapter('local'));

    const result = await manager.search('focus');
    expect(jamendoSearch).not.toHaveBeenCalled();
    expect(result.tracks).toHaveLength(1);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toMatchObject({ sourceId: 'jamendo', code: 'unconfigured' });
  });

  it('returns all errors cleanly when every provider fails', async () => {
    const manager = new SourceManager();
    manager.registerSource(
      makeMockAdapter('jamendo', {
        search: async () => {
          throw createSourceError('jamendo', 'network', 'Offline');
        },
      }),
    );
    manager.registerSource(
      makeMockAdapter('archive', {
        search: async () => {
          throw createSourceError('archive', 'invalid_response', 'Bad JSON');
        },
      }),
    );

    const result = await manager.search('test');
    expect(result.tracks).toEqual([]);
    expect(result.errors).toHaveLength(2);
    expect(result.errors.map((e) => e.code)).toEqual(['network', 'invalid_response']);
  });

  it('deduplicates tracks using stable source-specific identifiers and supports losslessOnly', async () => {
    const manager = new SourceManager();
    const flac = makeTrack('archive', 'same-id', {
      title: 'Lossless Master',
      quality: detectAudioQuality({ fileName: 'master.flac', bitDepth: 24, sampleRateHz: 96000 }),
    });
    const dup = makeTrack('archive', 'same-id', {
      title: 'Duplicate Copy',
      quality: detectAudioQuality({ fileName: 'master.flac' }),
    });
    const mp3 = makeTrack('archive', 'lossy-id', {
      title: 'MP3 Copy',
      quality: detectAudioQuality({ fileName: 'copy.mp3' }),
    });

    manager.registerSource(
      makeMockAdapter('archive', {
        search: async () => ({
          sourceId: 'archive',
          tracks: [flac, dup, mp3],
          total: 3,
          page: 1,
          pageSize: 12,
          hasMore: false,
        }),
      }),
    );

    const all = await manager.search('master');
    expect(all.tracks).toHaveLength(2);

    const lossless = await manager.search('master', { losslessOnly: true });
    expect(lossless.tracks).toHaveLength(1);
    expect(lossless.tracks[0]?.externalId).toBe('same-id');
  });

  it('sorts tracks accurately and never ranks unknown quality above verified lossless', () => {
    const lossless = makeTrack('local', '1', {
      title: 'Zulu',
      artist: 'B',
      durationSec: 300,
      quality: detectAudioQuality({ fileName: 'a.flac', bitDepth: 16, sampleRateHz: 44100 }),
    });
    const lossy = makeTrack('jamendo', '2', {
      title: 'Alpha',
      artist: 'A',
      durationSec: 120,
      quality: detectAudioQuality({ fileName: 'b.mp3' }),
    });
    const unknown = makeTrack('archive', '3', {
      title: 'Middle',
      artist: 'C',
      durationSec: undefined,
      quality: detectAudioQuality({ fileName: 'c.m4a' }),
    });

    expect(sortTracks([unknown, lossy, lossless], 'quality').map((t) => t.externalId)).toEqual(['1', '2', '3']);
    expect(sortTracks([lossless, lossy, unknown], 'title').map((t) => t.title)).toEqual(['Alpha', 'Middle', 'Zulu']);
    expect(sortTracks([lossless, lossy, unknown], 'artist').map((t) => t.artist)).toEqual(['A', 'B', 'C']);
    expect(sortTracks([lossless, unknown, lossy], 'duration').map((t) => t.externalId)).toEqual(['2', '1', '3']);
    expect(sortTracks([lossless, lossy, unknown], 'source').map((t) => t.sourceId)).toEqual(['archive', 'jamendo', 'local']);
  });

  it('cancels active requests on AbortSignal and prevents stale searches from resolving', async () => {
    const manager = new SourceManager();
    manager.registerSource(
      makeMockAdapter('archive', {
        search: ({ query, signal }) =>
          new Promise((resolve, reject) => {
            if (signal?.aborted) {
              reject(new DOMException('Aborted', 'AbortError'));
              return;
            }
            const timer = setTimeout(() => {
              resolve({
                sourceId: 'archive',
                tracks: [makeTrack('archive', query)],
                total: 1,
                page: 1,
                pageSize: 10,
                hasMore: false,
              });
            }, query === 'old' ? 50 : 5);
            signal?.addEventListener('abort', () => {
              clearTimeout(timer);
              reject(new DOMException('Aborted', 'AbortError'));
            }, { once: true });
          }),
      }),
    );

    const oldPromise = manager.search('old');
    const newPromise = manager.search('new');

    await expect(oldPromise).rejects.toMatchObject({ code: 'aborted' });
    const latest = await newPromise;
    expect(latest.tracks[0]?.externalId).toBe('new');

    // Caller AbortSignal
    const controller = new AbortController();
    controller.abort();
    await expect(manager.search('cancelled', { signal: controller.signal })).rejects.toMatchObject({
      code: 'aborted',
    });
  });

  it('supports discover() across registered adapters including local', async () => {
    const manager = new SourceManager();
    manager.registerSource(
      makeMockAdapter('local', {
        discover: async (page = 1) => ({
          sourceId: 'local',
          tracks: [makeTrack('local', 'local-1')],
          total: 1,
          page,
          pageSize: 20,
          hasMore: false,
        }),
      }),
    );

    const result = await manager.discover();
    expect(result.tracks).toHaveLength(1);
    expect(result.tracks[0]?.sourceId).toBe('local');
    expect(result.statuses?.local).toBe('ready');
  });
});
