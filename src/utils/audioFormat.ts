import type { AudioCodec, AudioLosslessStatus, AudioQuality } from '../types/track';

export interface AudioFormatInput {
  fileName?: string;
  mimeType?: string;
  providerFormat?: string;
  sampleRateHz?: number;
  bitDepth?: number;
  bitrateKbps?: number;
  channels?: number;
  /** Optional explicit override note from the source adapter. */
  customNote?: string;
}

interface FormatSpec {
  codec: AudioCodec;
  container: string;
  losslessStatus: AudioLosslessStatus;
  displayName: string;
}

const LOSSLESS_EXTENSIONS: Record<string, FormatSpec> = {
  flac: { codec: 'FLAC', container: 'flac', losslessStatus: 'lossless', displayName: 'FLAC' },
  alac: { codec: 'ALAC', container: 'mp4', losslessStatus: 'lossless', displayName: 'ALAC' },
  wav: { codec: 'WAV', container: 'wav', losslessStatus: 'lossless', displayName: 'WAV' },
  wave: { codec: 'WAV', container: 'wav', losslessStatus: 'lossless', displayName: 'WAV' },
  aif: { codec: 'AIFF', container: 'aiff', losslessStatus: 'lossless', displayName: 'AIFF' },
  aiff: { codec: 'AIFF', container: 'aiff', losslessStatus: 'lossless', displayName: 'AIFF' },
};

const LOSSY_EXTENSIONS: Record<string, FormatSpec> = {
  mp3: { codec: 'MP3', container: 'mp3', losslessStatus: 'lossy', displayName: 'MP3' },
  mpeg: { codec: 'MP3', container: 'mp3', losslessStatus: 'lossy', displayName: 'MP3' },
  aac: { codec: 'AAC', container: 'aac', losslessStatus: 'lossy', displayName: 'AAC' },
  // M4A can hold either AAC (lossy) or ALAC (lossless); without inspecting codec atom, never assume lossless.
  m4a: { codec: 'AAC', container: 'm4a', losslessStatus: 'lossy', displayName: 'M4A (AAC/Lossy assumed)' },
  ogg: { codec: 'OGG_VORBIS', container: 'ogg', losslessStatus: 'lossy', displayName: 'Ogg Vorbis' },
  oga: { codec: 'OGG_VORBIS', container: 'ogg', losslessStatus: 'lossy', displayName: 'Ogg Vorbis' },
  opus: { codec: 'OPUS', container: 'ogg', losslessStatus: 'lossy', displayName: 'Opus' },
  wma: { codec: 'WMA', container: 'asf', losslessStatus: 'lossy', displayName: 'WMA' },
};

const MIME_MAP: Record<string, FormatSpec> = {
  'audio/flac': LOSSLESS_EXTENSIONS.flac,
  'audio/x-flac': LOSSLESS_EXTENSIONS.flac,
  'audio/alac': LOSSLESS_EXTENSIONS.alac,
  'audio/wav': LOSSLESS_EXTENSIONS.wav,
  'audio/x-wav': LOSSLESS_EXTENSIONS.wav,
  'audio/wave': LOSSLESS_EXTENSIONS.wav,
  'audio/vnd.wave': LOSSLESS_EXTENSIONS.wav,
  'audio/aiff': LOSSLESS_EXTENSIONS.aiff,
  'audio/x-aiff': LOSSLESS_EXTENSIONS.aiff,
  'audio/mpeg': LOSSY_EXTENSIONS.mp3,
  'audio/mp3': LOSSY_EXTENSIONS.mp3,
  'audio/aac': LOSSY_EXTENSIONS.aac,
  'audio/x-aac': LOSSY_EXTENSIONS.aac,
  'audio/ogg': LOSSY_EXTENSIONS.ogg,
  'audio/vorbis': LOSSY_EXTENSIONS.ogg,
  'audio/opus': LOSSY_EXTENSIONS.opus,
  'audio/x-ms-wma': LOSSY_EXTENSIONS.wma,
};

function sanitizePositiveNumber(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return undefined;
  }
  return value;
}

function getExtension(fileName?: string): string | undefined {
  if (!fileName) return undefined;
  const clean = fileName.split('?')[0]?.split('#')[0] ?? '';
  const dotIndex = clean.lastIndexOf('.');
  if (dotIndex < 0 || dotIndex === clean.length - 1) return undefined;
  return clean.slice(dotIndex + 1).toLowerCase();
}

function matchProviderFormat(raw?: string): FormatSpec | undefined {
  if (!raw) return undefined;
  const value = raw.trim().toLowerCase();
  if (!value) return undefined;

  if (/\bflac\b/.test(value)) return LOSSLESS_EXTENSIONS.flac;
  if (/\balac\b/.test(value)) return LOSSLESS_EXTENSIONS.alac;
  if (/\b(wav|wave|pcm)\b/.test(value)) return LOSSLESS_EXTENSIONS.wav;
  if (/\baiff?\b/.test(value)) return LOSSLESS_EXTENSIONS.aiff;

  if (/\bopus\b/.test(value)) return LOSSY_EXTENSIONS.opus;
  if (/\b(vorbis|ogg)\b/.test(value)) return LOSSY_EXTENSIONS.ogg;
  if (/\b(mp3|mpeg\s*layer\s*3|vbr\s*mp3|128kbps\s*mp3|64kbps\s*mp3)\b/.test(value)) {
    return LOSSY_EXTENSIONS.mp3;
  }
  if (/\b(aac|advanced audio coding)\b/.test(value)) return LOSSY_EXTENSIONS.aac;
  if (/\bwma\b/.test(value)) return LOSSY_EXTENSIONS.wma;

  // Ambiguous mp4/m4a without codec proof must NOT be claimed lossless.
  if (/\b(m4a|mp4)\b/.test(value)) {
    return {
      codec: 'UNKNOWN',
      container: value.includes('m4a') ? 'm4a' : 'mp4',
      losslessStatus: 'unknown',
      displayName: 'M4A/MP4',
    };
  }

  return undefined;
}

function resolveMimeType(mimeType?: string): FormatSpec | undefined {
  if (!mimeType) return undefined;
  const normalized = mimeType.split(';')[0]?.trim().toLowerCase() ?? '';
  if (!normalized) return undefined;

  const direct = MIME_MAP[normalized];
  if (direct) return direct;

  // audio/mp4 or audio/x-m4a could be ALAC or AAC; treat as unknown unless codec parameter proves otherwise.
  if (normalized === 'audio/mp4' || normalized === 'audio/x-m4a') {
    if (/codecs?\s*=\s*"?alac/i.test(mimeType)) {
      return LOSSLESS_EXTENSIONS.alac;
    }
    if (/codecs?\s*=\s*"?mp4a/i.test(mimeType)) {
      return LOSSY_EXTENSIONS.aac;
    }
    return {
      codec: 'UNKNOWN',
      container: 'mp4',
      losslessStatus: 'unknown',
      displayName: 'M4A/MP4',
    };
  }

  if (normalized === 'audio/ogg' && /codecs?\s*=\s*"?opus/i.test(mimeType)) {
    return LOSSY_EXTENSIONS.opus;
  }

  return undefined;
}

function buildQualityNote(spec: FormatSpec, sampleRateHz?: number, customNote?: string): string {
  if (customNote) return customNote;

  if (spec.losslessStatus === 'lossless') {
    const base = `Lossless ${spec.displayName} container/codec detected.`;
    if (sampleRateHz && sampleRateHz > 48000) {
      return `${base} Sample rate alone does not guarantee a high-resolution master.`;
    }
    return `${base} Source provenance determines original master quality.`;
  }

  if (spec.losslessStatus === 'lossy') {
    return `Lossy ${spec.displayName} audio. Not lossless.`;
  }

  return 'Audio format or codec could not be verified as lossless.';
}

function buildLabel(spec: FormatSpec): string {
  if (spec.losslessStatus === 'lossless') return `${spec.displayName} · Lossless`;
  if (spec.losslessStatus === 'lossy') return `${spec.displayName} · Lossy`;
  return `${spec.displayName} · Unverified`;
}

export function detectAudioQuality(input: AudioFormatInput): AudioQuality {
  const ext = getExtension(input.fileName);
  const fromProvider = matchProviderFormat(input.providerFormat);
  const fromMime = resolveMimeType(input.mimeType);
  const fromExt = ext ? (LOSSLESS_EXTENSIONS[ext] ?? LOSSY_EXTENSIONS[ext]) : undefined;

  // Prefer explicit provider/codec metadata, then MIME type, then file extension.
  // Special case: .m4a without explicit ALAC codec metadata stays unverified rather than falsely lossless.
  let spec: FormatSpec | undefined = fromProvider ?? fromMime ?? fromExt;

  if (!fromProvider && !fromMime && ext === 'm4a') {
    spec = {
      codec: 'UNKNOWN',
      container: 'm4a',
      losslessStatus: 'unknown',
      displayName: 'M4A',
    };
  }

  // If MIME/provider reports lossy while extension says flac/wav, trust the lossy signal (never falsely claim lossless).
  if (spec?.losslessStatus === 'lossless') {
    if (fromMime?.losslessStatus === 'lossy') {
      spec = fromMime;
    } else if (fromProvider?.losslessStatus === 'lossy') {
      spec = fromProvider;
    }
  }

  const resolved: FormatSpec = spec ?? {
    codec: 'UNKNOWN',
    container: ext ?? 'unknown',
    losslessStatus: 'unknown',
    displayName: ext ? ext.toUpperCase() : 'Audio',
  };

  const sampleRateHz = sanitizePositiveNumber(input.sampleRateHz);
  const bitDepth = sanitizePositiveNumber(input.bitDepth);
  const bitrateKbps = sanitizePositiveNumber(input.bitrateKbps);
  const channels = sanitizePositiveNumber(input.channels);

  const quality: AudioQuality = {
    losslessStatus: resolved.losslessStatus,
    codec: resolved.codec,
    container: resolved.container,
    label: buildLabel(resolved),
    qualityNote: buildQualityNote(resolved, sampleRateHz, input.customNote),
  };

  if (input.mimeType?.trim()) quality.mimeType = input.mimeType.trim();
  if (sampleRateHz !== undefined) quality.sampleRateHz = sampleRateHz;
  if (bitDepth !== undefined) quality.bitDepth = bitDepth;
  if (bitrateKbps !== undefined) quality.bitrateKbps = bitrateKbps;
  if (channels !== undefined) quality.channels = channels;

  return quality;
}

export function isVerifiedLossless(quality: AudioQuality): boolean {
  return quality.losslessStatus === 'lossless';
}

export function isBrowserSupportedAudioExtension(fileName: string): boolean {
  const ext = getExtension(fileName);
  if (!ext) return false;
  return ext in LOSSLESS_EXTENSIONS || ext in LOSSY_EXTENSIONS;
}
