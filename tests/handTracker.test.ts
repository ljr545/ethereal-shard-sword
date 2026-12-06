import { describe, it, expect, vi } from 'vitest';
import { HandTracker, drawHandOverlay } from '../src/interaction/handTracker';
import type { Landmark3D } from '../src/interaction/gestureMath';

function createSampleLandmarks(): Landmark3D[] {
  return Array.from({ length: 21 }, (_, idx) => ({
    x: 0.2 + (idx % 5) * 0.12,
    y: 0.2 + Math.floor(idx / 5) * 0.15,
    z: 0,
  }));
}

describe('HandTracker lifecycle and graceful degradation', () => {
  it('defaults to local /mediapipe paths and degrades cleanly when webcam permission is denied', async () => {
    const statuses: Array<{ status: string; message: string }> = [];
    const close = vi.fn();
    const loadLandmarker = vi.fn(async () => ({
      detectForVideo: () => ({ landmarks: [] }),
      close,
    }));
    const tracker = new HandTracker({
      onStatus: (status, message) => statuses.push({ status, message }),
      loadLandmarker,
      getUserMedia: vi.fn(async () => {
        throw new DOMException('Permission denied', 'NotAllowedError');
      }),
    });

    const fakeVideo = {
      srcObject: null,
      play: vi.fn(async () => {}),
      readyState: 0,
    } as unknown as HTMLVideoElement;
    const ok = await tracker.start(fakeVideo);
    expect(ok).toBe(false);
    expect(loadLandmarker).toHaveBeenCalledWith(
      '/mediapipe/wasm',
      '/mediapipe/hand_landmarker.task'
    );
    expect(close).toHaveBeenCalledTimes(1);
    expect(tracker.getStatus().status).toBe('error');
    expect(tracker.getStatus().message).toContain('摄像头');
    expect(statuses.some((s) => s.status === 'loading')).toBe(true);
    expect(statuses[statuses.length - 1]?.status).toBe('error');
    expect(tracker.detect(100)).toBeNull();
  });

  it('degrades cleanly when local model loading fails without throwing', async () => {
    const getUserMedia = vi.fn(
      async () =>
        ({
          getTracks: () => [],
        }) as unknown as MediaStream
    );
    const tracker = new HandTracker({
      loadLandmarker: vi.fn(async () => {
        throw new Error('Failed to fetch /mediapipe/hand_landmarker.task');
      }),
      getUserMedia,
    });

    const fakeVideo = {
      srcObject: null,
      play: vi.fn(async () => {}),
      readyState: 4,
    } as unknown as HTMLVideoElement;
    const ok = await tracker.start(fakeVideo);
    expect(ok).toBe(false);
    expect(getUserMedia).not.toHaveBeenCalled();
    expect(tracker.getStatus().status).toBe('error');
    expect(tracker.getStatus().message).toContain('模型');
    expect(tracker.detect(200)).toBeNull();
  });

  it('cleans up stream, video.srcObject, and landmarker when video.play() rejects', async () => {
    const close = vi.fn();
    const stopTrack1 = vi.fn();
    const stopTrack2 = vi.fn();
    const fakeStream = {
      getTracks: () => [{ stop: stopTrack1 }, { stop: stopTrack2 }],
    } as unknown as MediaStream;

    const tracker = new HandTracker({
      loadLandmarker: vi.fn(async () => ({
        detectForVideo: () => ({ landmarks: [] }),
        close,
      })),
      getUserMedia: vi.fn(async () => fakeStream),
    });

    const fakeVideo = {
      srcObject: null as MediaStream | null,
      play: vi.fn(async () => {
        throw new DOMException('Playback aborted', 'AbortError');
      }),
      readyState: 0,
    } as unknown as HTMLVideoElement;

    const ok = await tracker.start(fakeVideo);
    expect(ok).toBe(false);
    expect(stopTrack1).toHaveBeenCalledTimes(1);
    expect(stopTrack2).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(1);
    expect(fakeVideo.srcObject).toBeNull();
    expect(tracker.getStatus().status).toBe('error');
    expect(tracker.getStatus().message).toContain('摄像头');
    expect(tracker.detect(100)).toBeNull();
  });

  it('enforces strictly increasing non-negative integer timestamps and ignores NaN', async () => {
    const sample = createSampleLandmarks();
    const receivedTimestamps: number[] = [];
    const fakeStream = {
      getTracks: () => [{ stop: vi.fn() }],
    } as unknown as MediaStream;

    const tracker = new HandTracker({
      loadLandmarker: vi.fn(async () => ({
        detectForVideo: (_video: HTMLVideoElement, ts: number) => {
          receivedTimestamps.push(ts);
          return { landmarks: [sample] };
        },
        close: vi.fn(),
      })),
      getUserMedia: vi.fn(async () => fakeStream),
    });

    const fakeVideo = {
      srcObject: null as MediaStream | null,
      play: vi.fn(async () => {}),
      readyState: 4,
    } as unknown as HTMLVideoElement;

    expect(await tracker.start(fakeVideo)).toBe(true);

    // Non-finite inputs return null without calling detectForVideo
    expect(tracker.detect(Number.NaN)).toBeNull();
    expect(tracker.detect(Number.POSITIVE_INFINITY)).toBeNull();
    expect(receivedTimestamps).toHaveLength(0);

    // Negative, sub-millisecond, equal, and backwards inputs become strictly increasing non-negative integers
    expect(tracker.detect(-5.4)).toHaveLength(21);
    expect(tracker.detect(100.2)).toHaveLength(21);
    expect(tracker.detect(100.7)).toHaveLength(21);
    expect(tracker.detect(100.7)).toHaveLength(21);
    expect(tracker.detect(50.1)).toHaveLength(21);
    expect(tracker.detect(200.9)).toHaveLength(21);

    expect(receivedTimestamps).toEqual([0, 100, 101, 102, 103, 200]);
    for (let i = 0; i < receivedTimestamps.length; i++) {
      expect(Number.isInteger(receivedTimestamps[i])).toBe(true);
      expect(receivedTimestamps[i]).toBeGreaterThanOrEqual(0);
      if (i > 0) {
        expect(receivedTimestamps[i]).toBeGreaterThan(receivedTimestamps[i - 1]);
      }
    }
  });

  it('does not clobber a newer active video.srcObject when an older start() finishes or rejects', async () => {
    const close1 = vi.fn();
    const close2 = vi.fn();
    const stop1 = vi.fn();
    const stop2 = vi.fn();
    const stream1 = { getTracks: () => [{ stop: stop1 }] } as unknown as MediaStream;
    const stream2 = { getTracks: () => [{ stop: stop2 }] } as unknown as MediaStream;

    let callIndex = 0;
    const tracker = new HandTracker({
      loadLandmarker: vi.fn(async () => {
        callIndex += 1;
        return {
          detectForVideo: () => ({ landmarks: [] }),
          close: callIndex === 1 ? close1 : close2,
        };
      }),
      getUserMedia: vi.fn(async () => (callIndex === 1 ? stream1 : stream2)),
    });

    let resolvePlay1!: () => void;
    let playCalls = 0;
    const fakeVideo = {
      srcObject: null as MediaStream | null,
      play: vi.fn(() => {
        playCalls += 1;
        if (playCalls === 1) {
          return new Promise<void>((resolve) => {
            resolvePlay1 = resolve;
          });
        }
        return Promise.resolve();
      }),
      readyState: 4,
    } as unknown as HTMLVideoElement;

    const firstStart = tracker.start(fakeVideo);
    // Allow first start to reach video.play()
    await Promise.resolve();
    await Promise.resolve();

    const secondStart = tracker.start(fakeVideo);
    expect(await secondStart).toBe(true);
    expect(fakeVideo.srcObject).toBe(stream2);

    // Resolve stale first start after second start is active
    resolvePlay1();
    expect(await firstStart).toBe(false);
    expect(fakeVideo.srcObject).toBe(stream2);
    expect(stop1).toHaveBeenCalledTimes(1);
    expect(close1).toHaveBeenCalledTimes(1);
    expect(tracker.getStatus().status).toBe('running');
  });

  it('runs detection on ready video frames and cleans up stream/tracks on stop()', async () => {
    const sample = createSampleLandmarks();
    const close = vi.fn();
    const stopTrack = vi.fn();
    const fakeStream = {
      getTracks: () => [{ stop: stopTrack }],
    } as unknown as MediaStream;

    const tracker = new HandTracker({
      loadLandmarker: vi.fn(async () => ({
        detectForVideo: () => ({ landmarks: [sample] }),
        close,
      })),
      getUserMedia: vi.fn(async () => fakeStream),
    });

    const fakeVideo = {
      srcObject: null as MediaStream | null,
      play: vi.fn(async () => {}),
      readyState: 4,
    } as unknown as HTMLVideoElement;

    const ok = await tracker.start(fakeVideo);
    expect(ok).toBe(true);
    expect(tracker.getStatus().status).toBe('running');
    expect(fakeVideo.srcObject).toBe(fakeStream);

    const detected = tracker.detect(16);
    expect(detected).toHaveLength(21);
    expect(detected![0]).toEqual(sample[0]);

    tracker.stop();
    expect(stopTrack).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(1);
    expect(fakeVideo.srcObject).toBeNull();
    expect(tracker.getStatus().status).toBe('idle');
    expect(tracker.detect(32)).toBeNull();
  });

  it('draws mirrored pale-blue skeleton on PiP canvas and clears safely when landmarks are null', () => {
    const calls: string[] = [];
    const mockCtx = {
      save: vi.fn(() => calls.push('save')),
      restore: vi.fn(() => calls.push('restore')),
      clearRect: vi.fn(() => calls.push('clearRect')),
      beginPath: vi.fn(() => calls.push('beginPath')),
      moveTo: vi.fn((x: number, y: number) => calls.push(`moveTo:${x.toFixed(1)},${y.toFixed(1)}`)),
      lineTo: vi.fn((x: number, y: number) => calls.push(`lineTo:${x.toFixed(1)},${y.toFixed(1)}`)),
      stroke: vi.fn(() => calls.push('stroke')),
      arc: vi.fn(() => calls.push('arc')),
      fill: vi.fn(() => calls.push('fill')),
      strokeStyle: '',
      fillStyle: '',
      lineWidth: 0,
      lineCap: 'butt',
      shadowColor: '',
      shadowBlur: 0,
    };
    const fakeCanvas = {
      width: 200,
      height: 150,
      getContext: vi.fn(() => mockCtx),
    } as unknown as HTMLCanvasElement;

    drawHandOverlay(fakeCanvas, null);
    expect(mockCtx.clearRect).toHaveBeenCalledWith(0, 0, 200, 150);
    expect(mockCtx.stroke).not.toHaveBeenCalled();

    const sample = createSampleLandmarks();
    drawHandOverlay(fakeCanvas, sample);
    expect(mockCtx.stroke).toHaveBeenCalled();
    expect(mockCtx.arc).toHaveBeenCalledTimes(21);
    // Landmark 0 has x = 0.2 -> mirrored X = (1 - 0.2) * 200 = 160.0
    expect(calls).toContain('moveTo:160.0,30.0');
  });
});
