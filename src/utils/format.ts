import type { AudioQuality } from '../types/track';

/**
 * Formats a duration in seconds as m:ss or h:mm:ss.
 * Returns '--:--' when duration is missing or invalid.
 */
export function formatDuration(seconds?: number): string {
  if (seconds === undefined || !Number.isFinite(seconds) || seconds < 0) {
    return '--:--';
  }
  const totalSeconds = Math.floor(seconds);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const secs = totalSeconds % 60;

  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${minutes}:${String(secs).padStart(2, '0')}`;
}

/**
 * Parses Archive.org / ID3 duration strings such as "185", "185.4", "03:05", or "1:02:03"
 * into seconds. Returns undefined when empty or invalid.
 */
export function parseDurationToSeconds(value: unknown): number | undefined {
  if (typeof value === 'number') {
    return Number.isFinite(value) && value >= 0 ? value : undefined;
  }
  if (typeof value !== 'string') return undefined;

  const trimmed = value.trim();
  if (!trimmed) return undefined;

  if (/^\d+(\.\d+)?$/.test(trimmed)) {
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
  }

  const parts = trimmed.split(':');
  if (parts.length === 2 || parts.length === 3) {
    const nums = parts.map((p) => Number(p));
    if (nums.some((n) => !Number.isFinite(n) || n < 0)) return undefined;
    if (nums.length === 2) {
      const [m, s] = nums;
      return (m ?? 0) * 60 + (s ?? 0);
    }
    const [h, m, s] = nums;
    return (h ?? 0) * 3600 + (m ?? 0) * 60 + (s ?? 0);
  }

  return undefined;
}

export function formatSampleRate(sampleRateHz?: number): string | undefined {
  if (sampleRateHz === undefined || !Number.isFinite(sampleRateHz) || sampleRateHz <= 0) {
    return undefined;
  }
  const khz = sampleRateHz / 1000;
  return `${Number.isInteger(khz) ? khz : khz.toFixed(1)} kHz`;
}

export function formatBitDepth(bitDepth?: number): string | undefined {
  if (bitDepth === undefined || !Number.isFinite(bitDepth) || bitDepth <= 0) {
    return undefined;
  }
  return `${Math.round(bitDepth)}-bit`;
}

export function formatBitrate(bitrateKbps?: number): string | undefined {
  if (bitrateKbps === undefined || !Number.isFinite(bitrateKbps) || bitrateKbps <= 0) {
    return undefined;
  }
  return `${Math.round(bitrateKbps)} kbps`;
}

export function formatFileSize(bytes?: number): string | undefined {
  if (bytes === undefined || !Number.isFinite(bytes) || bytes < 0) {
    return undefined;
  }
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(1)} MB`;
  const gb = mb / 1024;
  return `${gb.toFixed(2)} GB`;
}

/**
 * Formats only genuinely known technical specifications for display.
 * Never fabricates missing sample rate, bit depth, or bitrate.
 */
export function formatQualitySpecs(quality: AudioQuality): string {
  const parts: string[] = [];
  const bitDepth = formatBitDepth(quality.bitDepth);
  const sampleRate = formatSampleRate(quality.sampleRateHz);
  const bitrate = formatBitrate(quality.bitrateKbps);

  if (bitDepth) parts.push(bitDepth);
  if (sampleRate) parts.push(sampleRate);
  if (bitrate) parts.push(bitrate);

  return parts.join(' / ');
}
