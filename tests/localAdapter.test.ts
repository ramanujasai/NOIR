import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { NoirDatabase, type FileHandleWithPermissions } from '../src/storage/db';
import { LocalSourceAdapter } from '../src/sources/localAdapter';

function buildMinimalWavFile(name = 'Artist - Signal.wav', sampleRate = 44100, channels = 2, bitDepth = 16): File {
  const dataSize = sampleRate * channels * (bitDepth / 8) * 2; // 2 seconds worth of PCM header
  const byteRate = sampleRate * channels * (bitDepth / 8);
  const blockAlign = channels * (bitDepth / 8);
  const buf = new ArrayBuffer(44);
  const view = new DataView(buf);
  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i += 1) view.setUint8(offset + i, s.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitDepth, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);
  return new File([buf], name, { type: 'audio/wav' });
}

function buildMinimalFlacFile(name = 'Quiet Room.flac', sampleRate = 96000, channels = 2, bitDepth = 24, totalSamples = 96000 * 3): File {
  const buf = new ArrayBuffer(42);
  const view = new DataView(buf);
  view.setUint8(0, 0x66); // f
  view.setUint8(1, 0x4c); // L
  view.setUint8(2, 0x61); // a
  view.setUint8(3, 0x43); // C
  view.setUint8(4, 0x80); // last block + STREAMINFO (0)
  view.setUint8(5, 0x00);
  view.setUint8(6, 0x00);
  view.setUint8(7, 34); // length = 34

  // sampleRate (20 bits) | channels-1 (3 bits) | bitDepth-1 (5 bits) | totalSamples (36 bits)
  const sr = sampleRate;
  const ch = channels - 1;
  const bps = bitDepth - 1;
  view.setUint8(18, (sr >> 12) & 0xff);
  view.setUint8(19, (sr >> 4) & 0xff);
  view.setUint8(20, ((sr & 0x0f) << 4) | ((ch & 0x07) << 1) | ((bps >> 4) & 0x01));
  view.setUint8(21, ((bps & 0x0f) << 4) | Math.floor(totalSamples / 0x100000000));
  view.setUint32(22, totalSamples >>> 0, false);

  return new File([buf], name, { type: 'audio/flac' });
}

describe('LocalSourceAdapter', () => {
  let db: NoirDatabase;
  let createObjectUrl: ReturnType<typeof vi.fn<(blob: Blob) => string>>;
  let revokeObjectUrl: ReturnType<typeof vi.fn<(url: string) => void>>;
  let adapter: LocalSourceAdapter;

  beforeEach(() => {
    db = new NoirDatabase({ name: 'NOIR_LOCAL_TEST', indexedDB: new IDBFactory() });
    let counter = 0;
    createObjectUrl = vi.fn(() => `blob:noir-test/${++counter}`);
    revokeObjectUrl = vi.fn();
    adapter = new LocalSourceAdapter({ db, createObjectUrl, revokeObjectUrl });
  });

  afterEach(async () => {
    adapter.dispose();
    await db.close();
    vi.restoreAllMocks();
  });

  it('imports WAV and FLAC files with genuine header metadata and lossless classification', async () => {
    const wavTrack = await adapter.importFile(buildMinimalWavFile());
    expect(wavTrack.sourceId).toBe('local');
    expect(wavTrack.artist).toBe('Artist');
    expect(wavTrack.title).toBe('Signal');
    expect(wavTrack.quality.losslessStatus).toBe('lossless');
    expect(wavTrack.quality.codec).toBe('WAV');
    expect(wavTrack.quality.sampleRateHz).toBe(44100);
    expect(wavTrack.quality.bitDepth).toBe(16);
    expect(wavTrack.quality.channels).toBe(2);
    expect(wavTrack.durationSec).toBeCloseTo(2, 1);

    const flacTrack = await adapter.importFile(buildMinimalFlacFile());
    expect(flacTrack.quality.losslessStatus).toBe('lossless');
    expect(flacTrack.quality.codec).toBe('FLAC');
    expect(flacTrack.quality.sampleRateHz).toBe(96000);
    expect(flacTrack.quality.bitDepth).toBe(24);
    expect(flacTrack.durationSec).toBeCloseTo(3, 1);
    expect(flacTrack.quality.qualityNote).toMatch(/does not guarantee a high-resolution master/i);
  });

  it('imports MP3 as lossy without fabricating sample rate or bit depth', async () => {
    const mp3 = new File([new Uint8Array(128)], 'Demo Track.mp3', { type: 'audio/mpeg' });
    const track = await adapter.importFile(mp3);
    expect(track.quality.losslessStatus).toBe('lossy');
    expect(track.quality.codec).toBe('MP3');
    expect(track.quality.sampleRateHz).toBeUndefined();
    expect(track.quality.bitDepth).toBeUndefined();
    expect(track.license.allowDownload).toBe(false);
  });

  it('rejects unsupported file formats with structured SourceError', async () => {
    const txt = new File(['hello'], 'notes.txt', { type: 'text/plain' });
    await expect(adapter.importFile(txt)).rejects.toMatchObject({
      sourceId: 'local',
      code: 'unsupported',
    });

    const batch = await adapter.importFiles([txt, buildMinimalWavFile('Good.wav')]);
    expect(batch.tracks).toHaveLength(1);
    expect(batch.errors).toHaveLength(1);
    expect(batch.errors[0]?.code).toBe('unsupported');
  });

  it('supports search, losslessOnly filter, pagination, and AbortSignal cancellation', async () => {
    await adapter.importFile(buildMinimalFlacFile('Ambient One.flac'));
    await adapter.importFile(new File([new Uint8Array(64)], 'Ambient Two.mp3', { type: 'audio/mpeg' }));

    const all = await adapter.search({ query: 'ambient' });
    expect(all.total).toBe(2);

    const lossless = await adapter.search({ query: 'ambient', losslessOnly: true });
    expect(lossless.total).toBe(1);
    expect(lossless.tracks[0]?.quality.codec).toBe('FLAC');

    const page1 = await adapter.search({ query: '', page: 1, pageSize: 1 });
    expect(page1.tracks).toHaveLength(1);
    expect(page1.hasMore).toBe(true);

    const controller = new AbortController();
    controller.abort();
    await expect(adapter.search({ query: 'ambient', signal: controller.signal })).rejects.toMatchObject({
      sourceId: 'local',
      code: 'aborted',
    });
  });

  it('manages object URL creation, reuse, and revocation', async () => {
    const track = await adapter.importFile(buildMinimalWavFile('Loop.wav'));
    const url1 = await adapter.resolvePlayableUrl(track);
    const url2 = await adapter.resolvePlayableUrl(track);
    expect(url1).toBe(url2);
    expect(createObjectUrl).toHaveBeenCalledTimes(1);

    adapter.revokeObjectUrl(track.localFileId!);
    expect(revokeObjectUrl).toHaveBeenCalledWith(url1);

    const url3 = await adapter.resolvePlayableUrl(track);
    expect(url3).not.toBe(url1);

    adapter.dispose();
    expect(revokeObjectUrl).toHaveBeenCalledWith(url3);
  });

  it('handles denied or missing persisted file handle permissions gracefully', async () => {
    const track = await adapter.importFile(buildMinimalWavFile('Protected.wav'));
    // Simulate new session where in-memory sessionFiles map is empty
    const newAdapter = new LocalSourceAdapter({ db, createObjectUrl, revokeObjectUrl });
    await expect(newAdapter.resolvePlayableUrl(track)).rejects.toMatchObject({
      sourceId: 'local',
      code: 'unavailable',
    });

    const deniedHandle: FileHandleWithPermissions = {
      getFile: vi.fn(),
      queryPermission: vi.fn().mockResolvedValue('prompt' as PermissionState),
      requestPermission: vi.fn().mockResolvedValue('denied' as PermissionState),
    };
    vi.spyOn(db, 'getFileHandle').mockResolvedValue(deniedHandle);

    await expect(newAdapter.resolvePlayableUrl(track)).rejects.toMatchObject({
      sourceId: 'local',
      code: 'permission_denied',
    });
  });

  it('reports unsupported when File System Access API pickers are absent', async () => {
    await expect(adapter.pickFiles()).rejects.toMatchObject({
      sourceId: 'local',
      code: 'unsupported',
    });
    await expect(adapter.pickDirectory()).rejects.toMatchObject({
      sourceId: 'local',
      code: 'unsupported',
    });
  });
});
