export type SourceId = 'local' | 'jamendo' | 'archive';

export type AudioLosslessStatus = 'lossless' | 'lossy' | 'unknown';

export type AudioCodec =
  | 'FLAC'
  | 'ALAC'
  | 'WAV'
  | 'AIFF'
  | 'MP3'
  | 'AAC'
  | 'OGG_VORBIS'
  | 'OPUS'
  | 'WMA'
  | 'UNKNOWN';

export interface AudioQuality {
  /** Honest classification: only verified lossless containers/codecs use 'lossless'. */
  losslessStatus: AudioLosslessStatus;
  codec: AudioCodec;
  container?: string;
  label: string;
  mimeType?: string;
  /** Only populated when genuinely provided by the file metadata or provider API. */
  sampleRateHz?: number;
  /** Only populated when genuinely provided by the file metadata or provider API. */
  bitDepth?: number;
  /** Only populated when genuinely provided by the file metadata or provider API. */
  bitrateKbps?: number;
  /** Only populated when genuinely provided by the file metadata or provider API. */
  channels?: number;
  qualityNote: string;
}

export interface LicenseInfo {
  name: string;
  url?: string;
  provider: SourceId;
  attributionText?: string;
  /** Download buttons must only be enabled when both source and item license permit it. */
  allowDownload: boolean;
  downloadNote?: string;
  /** True only when license metadata was explicitly provided by the source or user. */
  isVerified: boolean;
}

export interface Track {
  id: string;
  sourceId: SourceId;
  externalId: string;
  title: string;
  artist: string;
  album: string;
  artworkUrl?: string;
  durationSec?: number;
  streamUrl?: string;
  sourceUrl?: string;
  downloadUrl?: string;
  /** Identifier for local tracks backed by IndexedDB / FileSystemFileHandle or session File map. */
  localFileId?: string;
  fileSizeBytes?: number;
  year?: number;
  genres?: string[];
  quality: AudioQuality;
  license: LicenseInfo;
  addedAt?: number;
}
