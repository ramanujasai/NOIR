import type { Track } from './track';

export interface Playlist {
  id: string;
  name: string;
  description?: string;
  trackIds: string[];
  createdAt: number;
  updatedAt: number;
}

export interface HistoryEntry {
  id: string;
  trackId: string;
  playedAt: number;
  track?: Track;
}

export type RepeatMode = 'off' | 'all' | 'one';

export type PlaybackStatus = 'idle' | 'loading' | 'playing' | 'paused' | 'ended' | 'error';

export type PlaybackErrorCode =
  | 'no_source'
  | 'network'
  | 'decode'
  | 'not_supported'
  | 'permission_denied'
  | 'autoplay_blocked'
  | 'unknown';

export interface PlaybackError {
  code: PlaybackErrorCode;
  message: string;
  trackId?: string;
}

export interface BufferedRange {
  start: number;
  end: number;
}

export interface PlaybackState {
  status: PlaybackStatus;
  currentTrack: Track | null;
  queue: Track[];
  originalQueue: Track[];
  currentIndex: number;
  currentTime: number;
  duration: number;
  volume: number;
  muted: boolean;
  shuffle: boolean;
  repeat: RepeatMode;
  error: PlaybackError | null;
  playbackRate?: number;
  buffered?: BufferedRange[];
}

export interface LibrarySnapshot {
  tracks: Track[];
  favorites: string[];
  playlists: Playlist[];
  history: HistoryEntry[];
  version: number;
  updatedAt: number;
}

export type AppView = 'home' | 'discover' | 'search' | 'library' | 'favorites' | 'playlists' | 'sources' | 'settings';
