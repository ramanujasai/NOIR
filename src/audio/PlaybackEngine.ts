import type { BufferedRange, PlaybackError, PlaybackState, RepeatMode } from '../types/library';
import type { Track } from '../types/track';
import { isSourceError } from '../utils/http';

export type PlaybackListener = (state: PlaybackState) => void;

export interface LocalTrackUrlProvider {
  resolvePlayableUrl(track: Track): Promise<string>;
  revokeObjectUrl(localFileId: string): void;
}

export interface PlaybackEngineOptions {
  audioElement?: HTMLAudioElement;
  localAdapter?: LocalTrackUrlProvider;
  initialVolume?: number;
  onTrackPlayed?: (track: Track) => void;
  /** Injectable random generator for deterministic shuffle tests. */
  random?: () => number;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function shuffleWithAnchor(tracks: Track[], anchorTrackId: string | undefined, random: () => number): Track[] {
  const pool = tracks.filter((track) => track.id !== anchorTrackId);
  for (let i = pool.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    const current = pool[i];
    const target = pool[j];
    if (current && target) {
      pool[i] = target;
      pool[j] = current;
    }
  }
  const anchor = anchorTrackId ? tracks.find((track) => track.id === anchorTrackId) : undefined;
  return anchor ? [anchor, ...pool] : pool;
}

function readBufferedRanges(audio: HTMLAudioElement): BufferedRange[] {
  const ranges: BufferedRange[] = [];
  const buffered = audio.buffered;
  if (!buffered) return ranges;
  for (let i = 0; i < buffered.length; i += 1) {
    try {
      const start = buffered.start(i);
      const end = buffered.end(i);
      if (Number.isFinite(start) && Number.isFinite(end)) {
        ranges.push({ start, end });
      }
    } catch {
      // Ignore out-of-bounds range access.
    }
  }
  return ranges;
}

function mapMediaError(error: MediaError | null, trackId?: string): PlaybackError {
  if (!error) {
    return { code: 'unknown', message: 'Audio playback failed.', trackId };
  }
  switch (error.code) {
    case 2: // MEDIA_ERR_NETWORK
      return { code: 'network', message: 'Network error interrupted audio playback.', trackId };
    case 3: // MEDIA_ERR_DECODE
      return { code: 'decode', message: 'Audio could not be decoded by this browser.', trackId };
    case 4: // MEDIA_ERR_SRC_NOT_SUPPORTED
      return {
        code: 'not_supported',
        message: 'This audio format or remote stream is not supported by your browser or blocked by CORS.',
        trackId,
      };
    default:
      return { code: 'unknown', message: error.message || 'Audio playback failed.', trackId };
  }
}

export class PlaybackEngine {
  private readonly audio: HTMLAudioElement;
  private readonly localAdapter?: LocalTrackUrlProvider;
  private readonly onTrackPlayed?: (track: Track) => void;
  private readonly random: () => number;
  private readonly listeners = new Set<PlaybackListener>();
  private readonly eventHandlers: Array<[keyof HTMLMediaElementEventMap, EventListener]> = [];

  private state: PlaybackState;
  private activeLocalFileId: string | null = null;
  private loadSequence = 0;
  private disposed = false;

  constructor(options: PlaybackEngineOptions = {}) {
    this.audio = options.audioElement ?? document.createElement('audio');
    this.localAdapter = options.localAdapter;
    this.onTrackPlayed = options.onTrackPlayed;
    this.random = options.random ?? Math.random;

    const initialVolume = clamp(options.initialVolume ?? 0.85, 0, 1);
    this.audio.preload = 'metadata';
    this.audio.volume = initialVolume;
    this.audio.muted = false;
    this.audio.playbackRate = 1;

    this.state = {
      status: 'idle',
      currentTrack: null,
      queue: [],
      originalQueue: [],
      currentIndex: -1,
      currentTime: 0,
      duration: 0,
      volume: initialVolume,
      muted: false,
      shuffle: false,
      repeat: 'off',
      error: null,
      playbackRate: 1,
      buffered: [],
    };

    this.bindAudioEvents();
    this.bindMediaSession();
  }

  // --- Subscriptions & Snapshots ---

  subscribe(listener: PlaybackListener): () => void {
    this.listeners.add(listener);
    listener(this.getPlaybackState());
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    const snapshot = this.getPlaybackState();
    for (const listener of this.listeners) {
      listener(snapshot);
    }
  }

  private patchState(patch: Partial<PlaybackState>): void {
    this.state = { ...this.state, ...patch };
    this.emit();
  }

  getPlaybackState(): PlaybackState {
    return {
      ...this.state,
      queue: [...this.state.queue],
      originalQueue: [...this.state.originalQueue],
      buffered: this.state.buffered ? [...this.state.buffered] : [],
    };
  }

  getCurrentTrack(): Track | null {
    return this.state.currentTrack;
  }

  getQueue(): Track[] {
    return [...this.state.queue];
  }

  getQueueIndex(): number {
    return this.state.currentIndex;
  }

  // --- Audio Events ---

  private bindAudioEvents(): void {
    const register = (event: keyof HTMLMediaElementEventMap, handler: EventListener) => {
      this.audio.addEventListener(event, handler);
      this.eventHandlers.push([event, handler]);
    };

    register('loadedmetadata', () => {
      const duration = Number.isFinite(this.audio.duration) ? this.audio.duration : (this.state.currentTrack?.durationSec ?? 0);
      this.patchState({
        duration,
        buffered: readBufferedRanges(this.audio),
      });
      this.updateMediaSessionPosition();
    });

    register('durationchange', () => {
      if (Number.isFinite(this.audio.duration)) {
        this.patchState({ duration: this.audio.duration });
        this.updateMediaSessionPosition();
      }
    });

    register('timeupdate', () => {
      const currentTime = Number.isFinite(this.audio.currentTime) ? this.audio.currentTime : 0;
      this.patchState({
        currentTime,
        buffered: readBufferedRanges(this.audio),
      });
      this.updateMediaSessionPosition();
    });

    register('waiting', () => {
      if (this.state.currentTrack && this.state.status !== 'idle') {
        this.patchState({ status: 'loading' });
      }
    });

    register('canplay', () => {
      this.patchState({ buffered: readBufferedRanges(this.audio) });
      if (this.state.status === 'loading' && this.audio.paused) {
        this.patchState({ status: 'paused' });
      }
    });

    register('play', () => {
      if (this.state.currentTrack) {
        this.patchState({ status: 'loading', error: null });
      }
    });

    register('playing', () => {
      if (this.state.currentTrack) {
        this.patchState({ status: 'playing', error: null });
        this.updateMediaSessionPlaybackState('playing');
      }
    });

    register('pause', () => {
      if (this.state.status === 'playing' || this.state.status === 'loading') {
        this.patchState({ status: 'paused' });
        this.updateMediaSessionPlaybackState('paused');
      }
    });

    register('ended', () => {
      this.handleTrackEnded();
    });

    register('error', () => {
      if (!this.state.currentTrack) return;
      const mapped = mapMediaError(this.audio.error, this.state.currentTrack.id);
      this.patchState({ status: 'error', error: mapped });
      this.updateMediaSessionPlaybackState('none');
    });

    register('emptied', () => {
      this.patchState({ buffered: [] });
    });
  }

  private handleTrackEnded(): void {
    const current = this.state.currentTrack;
    if (!current) {
      this.patchState({ status: 'idle', currentTime: 0 });
      return;
    }

    if (this.state.repeat === 'one') {
      this.seek(0);
      void this.play();
      return;
    }

    const nextIndex = this.state.currentIndex + 1;
    if (nextIndex < this.state.queue.length) {
      const nextTrack = this.state.queue[nextIndex];
      if (nextTrack) {
        void this.loadTrackAtIndex(nextIndex, true);
        return;
      }
    }

    if (this.state.repeat === 'all' && this.state.queue.length > 0) {
      void this.loadTrackAtIndex(0, true);
      return;
    }

    this.patchState({ status: 'ended', currentTime: this.state.duration });
    this.updateMediaSessionPlaybackState('paused');
  }

  // --- Media Session (strictly feature-detected) ---

  private getMediaSession(): MediaSession | null {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) {
      return null;
    }
    return navigator.mediaSession ?? null;
  }

  private bindMediaSession(): void {
    const mediaSession = this.getMediaSession();
    if (!mediaSession || typeof mediaSession.setActionHandler !== 'function') return;

    const trySet = (action: MediaSessionAction, handler: MediaSessionActionHandler | null) => {
      try {
        mediaSession.setActionHandler(action, handler);
      } catch {
        // Ignore actions unsupported by the current browser.
      }
    };

    trySet('play', () => void this.play());
    trySet('pause', () => this.pause());
    trySet('previoustrack', () => void this.playPrevious());
    trySet('nexttrack', () => void this.playNext());
    trySet('seekbackward', (details) => this.seek(this.state.currentTime - (details.seekOffset ?? 10)));
    trySet('seekforward', (details) => this.seek(this.state.currentTime + (details.seekOffset ?? 10)));
    trySet('seekto', (details) => {
      if (typeof details.seekTime === 'number') this.seek(details.seekTime);
    });
  }

  private clearMediaSession(): void {
    const mediaSession = this.getMediaSession();
    if (!mediaSession) return;
    if (typeof mediaSession.setActionHandler === 'function') {
      const actions: MediaSessionAction[] = [
        'play',
        'pause',
        'previoustrack',
        'nexttrack',
        'seekbackward',
        'seekforward',
        'seekto',
      ];
      for (const action of actions) {
        try {
          mediaSession.setActionHandler(action, null);
        } catch {
          // Ignore unsupported actions.
        }
      }
    }
    mediaSession.metadata = null;
  }

  private updateMediaSessionMetadata(track: Track | null): void {
    const mediaSession = this.getMediaSession();
    if (!mediaSession || typeof MediaMetadata !== 'function') return;

    if (!track) {
      mediaSession.metadata = null;
      return;
    }

    const artwork: MediaImage[] = track.artworkUrl ? [{ src: track.artworkUrl }] : [];
    mediaSession.metadata = new MediaMetadata({
      title: track.title,
      artist: track.artist,
      album: track.album,
      artwork,
    });
  }

  private updateMediaSessionPlaybackState(state: MediaSessionPlaybackState): void {
    const mediaSession = this.getMediaSession();
    if (!mediaSession) return;
    mediaSession.playbackState = state;
  }

  private updateMediaSessionPosition(): void {
    const mediaSession = this.getMediaSession();
    if (!mediaSession || typeof mediaSession.setPositionState !== 'function') return;
    if (!Number.isFinite(this.state.duration) || this.state.duration <= 0) return;

    try {
      mediaSession.setPositionState({
        duration: this.state.duration,
        playbackRate: this.audio.playbackRate || 1,
        position: clamp(this.state.currentTime, 0, this.state.duration),
      });
    } catch {
      // Ignore transient invalid position states across browsers.
    }
  }

  // --- Object URL Lifecycle ---

  private releasePreviousLocalUrl(previousLocalFileId: string | null): void {
    if (!previousLocalFileId) return;
    // Never revoke the currently active track's object URL.
    if (previousLocalFileId === this.activeLocalFileId) return;
    this.localAdapter?.revokeObjectUrl(previousLocalFileId);
  }

  private async resolveTrackUrl(track: Track): Promise<{ url: string; localFileId: string | null }> {
    if (track.sourceId === 'local' && track.localFileId) {
      if (!this.localAdapter) {
        if (track.streamUrl) return { url: track.streamUrl, localFileId: null };
        throw {
          code: 'no_source',
          message: 'Local audio adapter is not connected.',
          trackId: track.id,
        } satisfies PlaybackError;
      }
      const url = await this.localAdapter.resolvePlayableUrl(track);
      return { url, localFileId: track.localFileId };
    }

    if (!track.streamUrl) {
      throw {
        code: 'no_source',
        message: 'This track does not provide a playable audio stream URL.',
        trackId: track.id,
      } satisfies PlaybackError;
    }

    return { url: track.streamUrl, localFileId: null };
  }

  // --- Playback Controls ---

  async loadTrack(track: Track, options: { autoplay?: boolean } = {}): Promise<void> {
    if (this.disposed) return;

    // Ensure track is present in queue without duplicating it.
    let index = this.state.queue.findIndex((t) => t.id === track.id);
    if (index === -1) {
      this.state = {
        ...this.state,
        queue: [...this.state.queue, track],
        originalQueue: [...this.state.originalQueue, track],
      };
      index = this.state.queue.length - 1;
    }

    await this.loadTrackAtIndex(index, Boolean(options.autoplay));
  }

  private async loadTrackAtIndex(index: number, autoplay: boolean): Promise<void> {
    if (this.disposed) return;
    const track = this.state.queue[index];
    if (!track) return;

    const seq = ++this.loadSequence;
    const previousLocalFileId = this.activeLocalFileId;

    this.patchState({
      currentTrack: track,
      currentIndex: index,
      status: 'loading',
      currentTime: 0,
      duration: track.durationSec ?? 0,
      error: null,
      buffered: [],
    });
    this.updateMediaSessionMetadata(track);

    let resolved: { url: string; localFileId: string | null };
    try {
      resolved = await this.resolveTrackUrl(track);
    } catch (err) {
      if (seq !== this.loadSequence || this.disposed) return;
      let playbackError: PlaybackError;
      if (isSourceError(err)) {
        playbackError = {
          code: err.code === 'permission_denied' ? 'permission_denied' : 'no_source',
          message: err.message,
          trackId: track.id,
        };
      } else if (typeof err === 'object' && err !== null && 'code' in err && 'message' in err) {
        playbackError = err as PlaybackError;
      } else {
        playbackError = {
          code: 'unknown',
          message: err instanceof Error ? err.message : 'Unable to resolve audio source.',
          trackId: track.id,
        };
      }
      this.patchState({ status: 'error', error: playbackError });
      return;
    }

    // Stale async resolution — another track was requested in the meantime.
    if (seq !== this.loadSequence || this.disposed) {
      if (resolved.localFileId && resolved.localFileId !== this.activeLocalFileId) {
        this.localAdapter?.revokeObjectUrl(resolved.localFileId);
      }
      return;
    }

    this.audio.src = resolved.url;
    this.activeLocalFileId = resolved.localFileId;
    this.releasePreviousLocalUrl(previousLocalFileId);
    this.audio.load();

    if (autoplay) {
      await this.play(seq);
    } else {
      this.patchState({ status: 'paused' });
    }
  }

  async play(expectedSeq?: number): Promise<void> {
    if (this.disposed) return;
    if (!this.state.currentTrack) return;

    const seq = expectedSeq ?? this.loadSequence;

    try {
      await this.audio.play();
      if (seq !== this.loadSequence || this.disposed) return;
      const wasPlaying = this.state.status === 'playing';
      this.patchState({ status: 'playing', error: null });
      this.updateMediaSessionPlaybackState('playing');
      if (!wasPlaying && this.state.currentTrack) {
        this.onTrackPlayed?.(this.state.currentTrack);
      }
    } catch (err) {
      if (seq !== this.loadSequence || this.disposed) return;
      const name = (err as { name?: string })?.name;
      const playbackError: PlaybackError =
        name === 'NotAllowedError'
          ? {
              code: 'autoplay_blocked',
              message: 'Playback was blocked by browser autoplay policy. Press play again to start.',
              trackId: this.state.currentTrack?.id,
            }
          : name === 'NotSupportedError'
            ? {
                code: 'not_supported',
                message: 'This audio format is not supported by your browser.',
                trackId: this.state.currentTrack?.id,
              }
            : {
                code: 'unknown',
                message: err instanceof Error ? err.message : 'Unable to start audio playback.',
                trackId: this.state.currentTrack?.id,
              };
      this.patchState({ status: 'error', error: playbackError });
      this.updateMediaSessionPlaybackState('paused');
    }
  }

  pause(): void {
    if (this.disposed) return;
    this.audio.pause();
    if (this.state.currentTrack && this.state.status !== 'error') {
      this.patchState({ status: 'paused' });
      this.updateMediaSessionPlaybackState('paused');
    }
  }

  async togglePlayPause(): Promise<void> {
    if (!this.state.currentTrack) return;
    if (this.state.status === 'playing') {
      this.pause();
    } else {
      await this.play();
    }
  }

  seek(positionSec: number): void {
    if (this.disposed || !this.state.currentTrack) return;
    const max = Number.isFinite(this.state.duration) && this.state.duration > 0
      ? this.state.duration
      : Math.max(positionSec, 0);
    const clamped = clamp(positionSec, 0, max);
    this.audio.currentTime = clamped;
    this.patchState({ currentTime: clamped });
    this.updateMediaSessionPosition();
  }

  setVolume(volume: number): void {
    const clamped = clamp(volume, 0, 1);
    this.audio.volume = clamped;
    this.patchState({ volume: clamped });
  }

  mute(): void {
    this.audio.muted = true;
    this.patchState({ muted: true });
  }

  unmute(): void {
    this.audio.muted = false;
    this.patchState({ muted: false });
  }

  toggleMute(): void {
    if (this.state.muted) this.unmute();
    else this.mute();
  }

  setPlaybackRate(rate: number): void {
    if (!Number.isFinite(rate) || rate <= 0) {
      throw new RangeError('Playback rate must be a positive finite number.');
    }
    const clamped = clamp(rate, 0.25, 4);
    this.audio.playbackRate = clamped;
    this.patchState({ playbackRate: clamped });
    this.updateMediaSessionPosition();
  }

  // --- Repeat & Shuffle ---

  setRepeatMode(mode: RepeatMode): void {
    this.patchState({ repeat: mode });
  }

  cycleRepeatMode(): RepeatMode {
    const next: RepeatMode =
      this.state.repeat === 'off' ? 'all' : this.state.repeat === 'all' ? 'one' : 'off';
    this.setRepeatMode(next);
    return next;
  }

  setShuffle(enabled: boolean): void {
    if (enabled === this.state.shuffle) return;
    const currentId = this.state.currentTrack?.id;
    const nextQueue = enabled
      ? shuffleWithAnchor(this.state.originalQueue, currentId, this.random)
      : [...this.state.originalQueue];
    const nextIndex = currentId ? nextQueue.findIndex((t) => t.id === currentId) : -1;

    this.patchState({
      shuffle: enabled,
      queue: nextQueue,
      currentIndex: nextIndex,
    });
  }

  toggleShuffle(): boolean {
    const next = !this.state.shuffle;
    this.setShuffle(next);
    return next;
  }

  // --- Queue Management ---

  async setQueue(tracks: Track[], startIndex = 0, autoplay = false): Promise<void> {
    const seen = new Set<string>();
    const unique: Track[] = [];
    for (const track of tracks) {
      if (seen.has(track.id)) continue;
      seen.add(track.id);
      unique.push(track);
    }

    if (unique.length === 0) {
      this.clearQueue();
      return;
    }

    const safeStart = clamp(startIndex, 0, unique.length - 1);
    const startTrack = unique[safeStart];
    const queue = this.state.shuffle
      ? shuffleWithAnchor(unique, startTrack?.id, this.random)
      : [...unique];
    const activeIndex = startTrack ? queue.findIndex((t) => t.id === startTrack.id) : 0;

    this.patchState({
      originalQueue: unique,
      queue,
      currentIndex: activeIndex,
    });

    await this.loadTrackAtIndex(activeIndex, autoplay);
  }

  addToQueue(track: Track): void {
    if (this.state.queue.some((t) => t.id === track.id)) return;
    this.patchState({
      queue: [...this.state.queue, track],
      originalQueue: [...this.state.originalQueue, track],
    });
  }

  addNext(track: Track): void {
    const filteredQueue = this.state.queue.filter((t) => t.id !== track.id);
    const filteredOriginal = this.state.originalQueue.filter((t) => t.id !== track.id);

    const currentId = this.state.currentTrack?.id;
    const currentIdx = currentId ? filteredQueue.findIndex((t) => t.id === currentId) : -1;
    const insertIdx = currentIdx >= 0 ? currentIdx + 1 : 0;

    filteredQueue.splice(insertIdx, 0, track);
    const origIdx = currentId ? filteredOriginal.findIndex((t) => t.id === currentId) : -1;
    filteredOriginal.splice(origIdx >= 0 ? origIdx + 1 : 0, 0, track);

    this.patchState({
      queue: filteredQueue,
      originalQueue: filteredOriginal,
      currentIndex: currentIdx >= 0 ? currentIdx : this.state.currentIndex,
    });
  }

  removeFromQueue(trackId: string): void {
    const removeIdx = this.state.queue.findIndex((t) => t.id === trackId);
    if (removeIdx === -1) return;

    const nextQueue = this.state.queue.filter((t) => t.id !== trackId);
    const nextOriginal = this.state.originalQueue.filter((t) => t.id !== trackId);

    if (nextQueue.length === 0) {
      this.clearQueue();
      return;
    }

    const removedCurrent = removeIdx === this.state.currentIndex;
    let nextIndex = this.state.currentIndex;

    if (removeIdx < this.state.currentIndex) {
      nextIndex -= 1;
    } else if (removedCurrent) {
      nextIndex = Math.min(removeIdx, nextQueue.length - 1);
    }

    this.patchState({
      queue: nextQueue,
      originalQueue: nextOriginal,
      currentIndex: nextIndex,
    });

    if (removedCurrent) {
      void this.loadTrackAtIndex(nextIndex, this.state.status === 'playing');
    }
  }

  clearQueue(): void {
    this.loadSequence += 1;
    this.audio.pause();
    this.audio.removeAttribute('src');
    this.audio.load();

    const prevLocalId = this.activeLocalFileId;
    this.activeLocalFileId = null;
    this.releasePreviousLocalUrl(prevLocalId);

    this.patchState({
      status: 'idle',
      currentTrack: null,
      queue: [],
      originalQueue: [],
      currentIndex: -1,
      currentTime: 0,
      duration: 0,
      error: null,
      buffered: [],
    });
    this.updateMediaSessionMetadata(null);
    this.updateMediaSessionPlaybackState('none');
  }

  async playNext(): Promise<void> {
    if (this.state.queue.length === 0) return;
    const nextIndex = this.state.currentIndex + 1;
    if (nextIndex < this.state.queue.length) {
      await this.loadTrackAtIndex(nextIndex, true);
      return;
    }
    if (this.state.repeat === 'all') {
      await this.loadTrackAtIndex(0, true);
    }
  }

  async playPrevious(): Promise<void> {
    if (this.state.queue.length === 0) return;
    if (this.state.currentTime > 3) {
      this.seek(0);
      return;
    }
    const prevIndex = this.state.currentIndex - 1;
    if (prevIndex >= 0) {
      await this.loadTrackAtIndex(prevIndex, true);
      return;
    }
    if (this.state.repeat === 'all') {
      await this.loadTrackAtIndex(this.state.queue.length - 1, true);
    } else {
      this.seek(0);
    }
  }

  // --- Cleanup ---

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.loadSequence += 1;

    this.audio.pause();
    for (const [event, handler] of this.eventHandlers) {
      this.audio.removeEventListener(event, handler);
    }
    this.eventHandlers.length = 0;

    const prevLocalId = this.activeLocalFileId;
    this.activeLocalFileId = null;
    this.releasePreviousLocalUrl(prevLocalId);

    this.clearMediaSession();
    this.listeners.clear();
  }
}
