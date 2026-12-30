import { describe, expect, it } from 'vitest';
import {
  formatBitDepth,
  formatBitrate,
  formatDuration,
  formatFileSize,
  formatQualitySpecs,
  formatSampleRate,
  parseDurationToSeconds,
} from '../src/utils/format';
import { detectAudioQuality } from '../src/utils/audioFormat';

describe('format utilities', () => {
  it('formats durations in m:ss and h:mm:ss', () => {
    expect(formatDuration(undefined)).toBe('--:--');
    expect(formatDuration(-5)).toBe('--:--');
    expect(formatDuration(Number.NaN)).toBe('--:--');
    expect(formatDuration(0)).toBe('0:00');
    expect(formatDuration(65.9)).toBe('1:05');
    expect(formatDuration(3661)).toBe('1:01:01');
  });

  it('parses numeric and colon-delimited duration strings', () => {
    expect(parseDurationToSeconds(120)).toBe(120);
    expect(parseDurationToSeconds('185.4')).toBeCloseTo(185.4);
    expect(parseDurationToSeconds('03:05')).toBe(185);
    expect(parseDurationToSeconds('1:02:03')).toBe(3723);
    expect(parseDurationToSeconds('')).toBeUndefined();
    expect(parseDurationToSeconds('invalid')).toBeUndefined();
    expect(parseDurationToSeconds(-10)).toBeUndefined();
    expect(parseDurationToSeconds(null)).toBeUndefined();
  });

  it('formats sample rate, bit depth, bitrate, and file size only when valid', () => {
    expect(formatSampleRate(44100)).toBe('44.1 kHz');
    expect(formatSampleRate(48000)).toBe('48 kHz');
    expect(formatSampleRate(undefined)).toBeUndefined();
    expect(formatSampleRate(0)).toBeUndefined();

    expect(formatBitDepth(16)).toBe('16-bit');
    expect(formatBitDepth(24)).toBe('24-bit');
    expect(formatBitDepth(undefined)).toBeUndefined();

    expect(formatBitrate(320)).toBe('320 kbps');
    expect(formatBitrate(-1)).toBeUndefined();

    expect(formatFileSize(512)).toBe('512 B');
    expect(formatFileSize(2048)).toBe('2.0 KB');
    expect(formatFileSize(5 * 1024 * 1024)).toBe('5.0 MB');
    expect(formatFileSize(2 * 1024 * 1024 * 1024)).toBe('2.00 GB');
    expect(formatFileSize(undefined)).toBeUndefined();
  });

  it('formats only known quality specs without fabricating missing values', () => {
    const unknownSpecs = detectAudioQuality({ fileName: 'track.mp3' });
    expect(formatQualitySpecs(unknownSpecs)).toBe('');

    const partialSpecs = detectAudioQuality({ fileName: 'track.flac', sampleRateHz: 44100 });
    expect(formatQualitySpecs(partialSpecs)).toBe('44.1 kHz');

    const fullSpecs = detectAudioQuality({
      fileName: 'track.flac',
      bitDepth: 24,
      sampleRateHz: 96000,
      bitrateKbps: 2800,
    });
    expect(formatQualitySpecs(fullSpecs)).toBe('24-bit / 96 kHz / 2800 kbps');
  });
});
