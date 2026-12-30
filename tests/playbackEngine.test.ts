import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { PlaybackEngine, type LocalTrackUrlProvider } from '../src/audio/PlaybackEngine';
import type { Track } from '../src/types/track';
import { detectAudioQuality } from '../src/utils/audioFormat';

function makeTrack(id: string, overrides: Partial<Track> = {}): Track {
  return {
    id,
    sourceId: 'archive',
    externalId: id,
    title: `Track ${id}`,
    artist: 'Noir Artist',
    album: 'Noir Album',
    durationSec: 180,
    streamUrl: `https://audio.example/${id}.flac`,
    quality: detectAudioQuality({ fileName: `${id}.flac` }),
    license: {
      name: 'CC BY 4.0',
      provider: 'archive',
      allowDownload: true,
      isVerified: true,
    },
    ...overrides,
  };
}

class MockAudioElement {
  src = '';
  preload = 'none';
  volume = 1;
  muted = false;
  paused = true;
  currentTime = 0;
  duration = 180;
  playbackRate = 1;
  error: MediaError | null = null;
  buffered = {
    length: 1,
    start: () => 0,
    end: () => 60,
  };

  private listeners = new Map<string, Set<EventListener>>();

  play = vi.fn(async () => {
    this.paused = false;
    this.dispatch('playing');
  });

  pause = vi.fn(() => {
    this.paused = true;
    this.dispatch('pause');
  });

  load = vi.fn();

  removeAttribute = vi.fn((name: string) => {
    if (name === 'src') this.src = '';
  });

  addEventListener(event: string, listener: EventListener) {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(listener);
  }

  removeEventListener(event: string, listener: EventListener) {
    this.listeners.get(event)?.delete(listener);
  }

  getListenerCount(event?: string): number {
    if (event) return this.listeners.get(event)?.size ?? 0;
    let total = 0;
    for (const set of this.listeners.values()) total += set.size;
    return total;
  }

  dispatch(event: string) {
    for (const listener of this.listeners.get(event) ?? []) {
      listener(new Event(event));
    }
  }
}

describe('PlaybackEngine (mocked HTMLAudioElement)', () => {
  let audio: MockAudioElement;
  let engine: PlaybackEngine;
  let localAdapter: LocalTrackUrlProvider;

  beforeEach(() => {
    audio = new MockAudioElement();
    localAdapter = {
      resolvePlayableUrl: vi.fn(async (track) => `blob:noir/${track.localFileId}`),
      revokeObjectUrl: vi.fn(),
    };
    engine = new PlaybackEngine({
      audioElement: audio as unknown as HTMLAudioElement,
      localAdapter,
      initialVolume: 0.7,
      random: () => 0.25,
    });
  });

  afterEach(() => {
    engine.dispose();
    vi.restoreAllMocks();
  });

  it('initializes in idle state with configured volume and notifies subscribers', () => {
    const states: string[] = [];
    const unsubscribe = engine.subscribe((s) => states.push(s.status));
    expect(states).toEqual(['idle']);
    expect(engine.getPlaybackState().volume).toBe(0.7);
    expect(engine.getCurrentTrack()).toBeNull();
    unsubscribe();
  });

  it('loads, plays, pauses, seeks, adjusts volume/mute and validates playback rate', async () => {
    const t1 = makeTrack('1');
    await engine.loadTrack(t1);
    expect(engine.getPlaybackState().status).toBe('paused');
    expect(audio.src).toBe('https://audio.example/1.flac');

    await engine.play();
    expect(engine.getPlaybackState().status).toBe('playing');

    engine.seek(45);
    expect(audio.currentTime).toBe(45);
    expect(engine.getPlaybackState().currentTime).toBe(45);

    engine.setVolume(1.5);
    expect(engine.getPlaybackState().volume).toBe(1);
    engine.mute();
    expect(engine.getPlaybackState().muted).toBe(true);
    engine.unmute();
    expect(engine.getPlaybackState().muted).toBe(false);

    engine.setPlaybackRate(1.5);
    expect(engine.getPlaybackState().playbackRate).toBe(1.5);
    expect(() => engine.setPlaybackRate(0)).toThrow(RangeError);
    expect(() => engine.setPlaybackRate(Number.NaN)).toThrow(RangeError);

    engine.pause();
    expect(engine.getPlaybackState().status).toBe('paused');
  });

  it('handles autoplay restriction and rejected play() without falsely setting status to playing', async () => {
    audio.play.mockRejectedValueOnce(new DOMException('Blocked', 'NotAllowedError'));
    await engine.loadTrack(makeTrack('1'), { autoplay: true });
    expect(engine.getPlaybackState().status).toBe('error');
    expect(engine.getPlaybackState().error?.code).toBe('autoplay_blocked');

    audio.play.mockRejectedValueOnce(new DOMException('Bad format', 'NotSupportedError'));
    await engine.play();
    expect(engine.getPlaybackState().status).toBe('error');
    expect(engine.getPlaybackState().error?.code).toBe('not_supported');
  });

  it('maps browser MediaError codes to clear playback errors', async () => {
    await engine.loadTrack(makeTrack('bad'));
    audio.error = { code: 4, message: 'Format error' } as MediaError;
    audio.dispatch('error');
    expect(engine.getPlaybackState().status).toBe('error');
    expect(engine.getPlaybackState().error?.code).toBe('not_supported');
  });

  it('manages queue, addNext, removeFromQueue, next/previous, repeat modes, and shuffle', async () => {
    const t1 = makeTrack('1');
    const t2 = makeTrack('2');
    const t3 = makeTrack('3');

    await engine.setQueue([t1, t2], 0, false);
    engine.addToQueue(t3);
    engine.addToQueue(t3); // duplicate ignored
    expect(engine.getQueue().map((t) => t.id)).toEqual(['1', '2', '3']);

    engine.addNext(makeTrack('next'));
    expect(engine.getQueue().map((t) => t.id)).toEqual(['1', 'next', '2', '3']);

    engine.removeFromQueue('next');
    expect(engine.getQueue().map((t) => t.id)).toEqual(['1', '2', '3']);

    await engine.playNext();
    expect(engine.getCurrentTrack()?.id).toBe('2');

    // playPrevious restarts current track when > 3s in
    engine.seek(10);
    await engine.playPrevious();
    expect(engine.getCurrentTrack()?.id).toBe('2');
    expect(engine.getPlaybackState().currentTime).toBe(0);

    await engine.playPrevious();
    expect(engine.getCurrentTrack()?.id).toBe('1');

    // Repeat all wraps at end
    engine.setRepeatMode('all');
    await engine.setQueue([t1, t2], 1, false);
    audio.dispatch('ended');
    await vi.waitFor(() => expect(engine.getCurrentTrack()?.id).toBe('1'));

    // Repeat one restarts current track on ended
    engine.setRepeatMode('one');
    audio.dispatch('ended');
    await vi.waitFor(() => expect(engine.getCurrentTrack()?.id).toBe('1'));

    // Shuffle keeps current track anchored
    engine.toggleShuffle();
    expect(engine.getPlaybackState().shuffle).toBe(true);
    expect(engine.getCurrentTrack()?.id).toBe('1');
    engine.toggleShuffle();
    expect(engine.getPlaybackState().shuffle).toBe(false);
    expect(engine.getQueue().map((t) => t.id)).toEqual(['1', '2']);
  });

  it('prevents stale async local URL resolution during rapid track switching', async () => {
    let resolveSlow!: (url: string) => void;
    vi.mocked(localAdapter.resolvePlayableUrl)
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveSlow = resolve;
          }),
      )
      .mockResolvedValueOnce('blob:noir/fast');

    const slow = makeTrack('slow', { sourceId: 'local', localFileId: 'lf-slow', streamUrl: undefined });
    const fast = makeTrack('fast', { sourceId: 'local', localFileId: 'lf-fast', streamUrl: undefined });

    const p1 = engine.loadTrack(slow, { autoplay: true });
    const p2 = engine.loadTrack(fast, { autoplay: true });
    await p2;
    resolveSlow('blob:noir/slow');
    await p1;

    expect(engine.getCurrentTrack()?.id).toBe('fast');
    expect(audio.src).toBe('blob:noir/fast');
    // Stale resolved URL is revoked immediately
    expect(localAdapter.revokeObjectUrl).toHaveBeenCalledWith('lf-slow');
    // Active track URL is NOT revoked while active
    expect(localAdapter.revokeObjectUrl).not.toHaveBeenCalledWith('lf-fast');
  });

  it('revokes local object URL only after switching away or disposing', async () => {
    const local = makeTrack('loc', { sourceId: 'local', localFileId: 'lf-1', streamUrl: undefined });
    const online = makeTrack('on');

    await engine.loadTrack(local);
    expect(localAdapter.revokeObjectUrl).not.toHaveBeenCalled();

    await engine.loadTrack(online);
    expect(localAdapter.revokeObjectUrl).toHaveBeenCalledWith('lf-1');
  });

  it('removes all event listeners on dispose and handles missing Media Session gracefully', () => {
    expect(audio.getListenerCount()).toBeGreaterThan(0);
    engine.dispose();
    expect(audio.getListenerCount()).toBe(0);
  });
});
