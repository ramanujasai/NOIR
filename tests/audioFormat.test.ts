import { describe, expect, it } from 'vitest';
import {
  detectAudioQuality,
  isBrowserSupportedAudioExtension,
  isVerifiedLossless,
} from '../src/utils/audioFormat';

describe('detectAudioQuality', () => {
  it('detects verified lossless formats from file extension', () => {
    for (const fileName of ['track.flac', 'master.WAV', 'session.aiff', 'archive.alac']) {
      const quality = detectAudioQuality({ fileName });
      expect(quality.losslessStatus).toBe('lossless');
      expect(isVerifiedLossless(quality)).toBe(true);
      expect(quality.label).toContain('Lossless');
    }
  });

  it('detects known lossy formats and never labels them lossless', () => {
    const cases = [
      { fileName: 'song.mp3', expectedCodec: 'MP3' },
      { fileName: 'song.aac', expectedCodec: 'AAC' },
      { fileName: 'song.ogg', expectedCodec: 'OGG_VORBIS' },
      { fileName: 'song.opus', expectedCodec: 'OPUS' },
      { fileName: 'song.wma', expectedCodec: 'WMA' },
    ];
    for (const { fileName, expectedCodec } of cases) {
      const quality = detectAudioQuality({ fileName });
      expect(quality.losslessStatus).toBe('lossy');
      expect(quality.codec).toBe(expectedCodec);
      expect(isVerifiedLossless(quality)).toBe(false);
      expect(quality.qualityNote).toMatch(/Not lossless/i);
    }
  });

  it('treats ambiguous M4A without codec proof as unknown rather than lossless', () => {
    const byExt = detectAudioQuality({ fileName: 'track.m4a' });
    expect(byExt.losslessStatus).toBe('unknown');
    expect(byExt.codec).toBe('UNKNOWN');
    expect(isVerifiedLossless(byExt)).toBe(false);

    const byMime = detectAudioQuality({ mimeType: 'audio/mp4' });
    expect(byMime.losslessStatus).toBe('unknown');

    const withAlacCodec = detectAudioQuality({ mimeType: 'audio/mp4; codecs="alac"' });
    expect(withAlacCodec.losslessStatus).toBe('lossless');
    expect(withAlacCodec.codec).toBe('ALAC');

    const withAacCodec = detectAudioQuality({ mimeType: 'audio/mp4; codecs="mp4a.40.2"' });
    expect(withAacCodec.losslessStatus).toBe('lossy');
    expect(withAacCodec.codec).toBe('AAC');
  });

  it('never trusts a lossless extension when MIME type reports lossy audio', () => {
    const quality = detectAudioQuality({
      fileName: 'fake-lossless.flac',
      mimeType: 'audio/mpeg',
    });
    expect(quality.losslessStatus).toBe('lossy');
    expect(quality.codec).toBe('MP3');
    expect(isVerifiedLossless(quality)).toBe(false);
  });

  it('maps provider format strings accurately', () => {
    expect(detectAudioQuality({ providerFormat: 'VBR MP3' }).losslessStatus).toBe('lossy');
    expect(detectAudioQuality({ providerFormat: 'Ogg Vorbis' }).losslessStatus).toBe('lossy');
    expect(detectAudioQuality({ providerFormat: 'Flac' }).losslessStatus).toBe('lossless');
    expect(detectAudioQuality({ providerFormat: '24bit Flac' }).losslessStatus).toBe('lossless');
    expect(detectAudioQuality({ providerFormat: 'Mystery Audio' }).losslessStatus).toBe('unknown');
  });

  it('does not infer sample rate, bit depth, bitrate, or channels when omitted or invalid', () => {
    const quality = detectAudioQuality({
      fileName: 'track.flac',
      sampleRateHz: Number.NaN,
      bitDepth: 0,
      bitrateKbps: -128,
      channels: Number.POSITIVE_INFINITY,
    });
    expect(quality.sampleRateHz).toBeUndefined();
    expect(quality.bitDepth).toBeUndefined();
    expect(quality.bitrateKbps).toBeUndefined();
    expect(quality.channels).toBeUndefined();
  });

  it('preserves valid specs and notes that high sample rate does not prove a hi-res master', () => {
    const quality = detectAudioQuality({
      fileName: 'track.flac',
      sampleRateHz: 96000,
      bitDepth: 24,
      channels: 2,
    });
    expect(quality.sampleRateHz).toBe(96000);
    expect(quality.bitDepth).toBe(24);
    expect(quality.channels).toBe(2);
    expect(quality.qualityNote).toMatch(/does not guarantee a high-resolution master/i);
  });

  it('handles filenames with query strings and unknown extensions', () => {
    expect(detectAudioQuality({ fileName: 'stream.flac?token=abc#part' }).losslessStatus).toBe('lossless');
    expect(detectAudioQuality({ fileName: 'notes.txt' }).losslessStatus).toBe('unknown');
    expect(detectAudioQuality({}).losslessStatus).toBe('unknown');
  });

  it('checks browser-supported audio extensions', () => {
    expect(isBrowserSupportedAudioExtension('song.flac')).toBe(true);
    expect(isBrowserSupportedAudioExtension('song.mp3')).toBe(true);
    expect(isBrowserSupportedAudioExtension('song.txt')).toBe(false);
    expect(isBrowserSupportedAudioExtension('no-extension')).toBe(false);
  });
});
