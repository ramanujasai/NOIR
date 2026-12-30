import { describe, expect, it, afterEach, vi } from 'vitest';
import { InternetArchiveSourceAdapter } from '../src/sources/internetArchiveAdapter';

afterEach(() => vi.restoreAllMocks());

describe('InternetArchiveSourceAdapter', () => {
  it('prefers verified FLAC over MP3, parses mm:ss durations, and gates downloads on open license', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            response: {
              numFound: 1,
              docs: [{ identifier: 'open-concert', title: 'Open Concert', creator: ['Ensemble A'] }],
            },
          }),
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            metadata: {
              title: 'Open Concert',
              creator: ['Ensemble A'],
              licenseurl: 'https://creativecommons.org/licenses/by/4.0/',
              year: '2020',
              subject: ['jazz', 'live'],
            },
            files: [
              { name: 'track.mp3', format: 'VBR MP3', length: '03:05', size: '4000000' },
              { name: 'track.flac', format: 'Flac', length: '03:05', size: '24000000' },
              { name: 'notes.txt', format: 'Text' },
            ],
          }),
        ),
      );

    const adapter = new InternetArchiveSourceAdapter();
    const result = await adapter.search({ query: 'concert' });
    expect(result.tracks).toHaveLength(1);

    const track = result.tracks[0]!;
    expect(track.quality.losslessStatus).toBe('lossless');
    expect(track.quality.codec).toBe('FLAC');
    expect(track.durationSec).toBe(185);
    expect(track.license.allowDownload).toBe(true);
    expect(track.downloadUrl).toContain('track.flac');
    expect(track.sourceUrl).toBe('https://archive.org/details/open-concert');
    expect(track.genres).toEqual(['jazz', 'live']);
  });

  it('does NOT assume unspecified rights allow download or mean public domain', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            response: { numFound: 1, docs: [{ identifier: 'unknown-rights' }] },
          }),
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            metadata: { title: 'Archival Reel' },
            files: [{ name: 'reel.mp3', format: 'MP3', length: '1:02:03' }],
          }),
        ),
      );

    const result = await new InternetArchiveSourceAdapter().search({ query: 'reel' });
    const track = result.tracks[0]!;
    expect(track.durationSec).toBe(3723);
    expect(track.license.name).toBe('Rights not specified');
    expect(track.license.allowDownload).toBe(false);
    expect(track.license.isVerified).toBe(false);
    expect(track.downloadUrl).toBeUndefined();
    expect(track.quality.losslessStatus).toBe('lossy');
  });

  it('filters to verified lossless files when losslessOnly is true', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            response: { numFound: 1, docs: [{ identifier: 'mp3-only-item' }] },
          }),
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            metadata: { title: 'Lossy Item' },
            files: [{ name: 'song.mp3', format: 'MP3' }],
          }),
        ),
      );

    const result = await new InternetArchiveSourceAdapter().search({ query: 'song', losslessOnly: true });
    expect(result.tracks).toEqual([]);
  });

  it('surfaces malformed metadata as warnings instead of silently hiding errors', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            response: { numFound: 1, docs: [{ identifier: 'bad-meta' }] },
          }),
        ),
      )
      .mockResolvedValueOnce(new Response(JSON.stringify({ metadata: {} })));

    const result = await new InternetArchiveSourceAdapter().search({ query: 'bad' });
    expect(result.tracks).toEqual([]);
    expect(result.warnings?.[0]).toContain('bad-meta');
  });

  it('propagates AbortError immediately instead of swallowing it', async () => {
    const abortError = new DOMException('Aborted', 'AbortError');
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            response: { numFound: 1, docs: [{ identifier: 'slow-item' }] },
          }),
        ),
      )
      .mockRejectedValueOnce(abortError);

    await expect(new InternetArchiveSourceAdapter().search({ query: 'slow' })).rejects.toMatchObject({
      name: 'AbortError',
    });
  });

  it('handles HTTP 429 rate limits and malformed search payloads', async () => {
    const adapter = new InternetArchiveSourceAdapter();

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response('Rate limited', { status: 429 }));
    await expect(adapter.search({ query: 'jazz' })).rejects.toMatchObject({
      sourceId: 'archive',
      code: 'rate_limited',
      retryable: true,
    });

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(JSON.stringify({ nope: true })));
    await expect(adapter.search({ query: 'jazz' })).rejects.toMatchObject({
      sourceId: 'archive',
      code: 'invalid_response',
    });
  });
});
