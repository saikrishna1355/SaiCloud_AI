import { test } from 'node:test';
import assert from 'node:assert/strict';
import { videoThumbnail } from '../lib/uploads/video-thumbnail';

test('video frame capture seeks, scales, and releases local video resources on success and decode failure', async () => {
  const previous = globalThis.document;
  for (const fail of [false, true]) {
    let cleared = false,
      paused = false,
      draw = false,
      time = 0;
    const canvas = {
      width: 0,
      height: 0,
      getContext: () => ({
        drawImage: () => {
          draw = true;
        },
      }),
      toBlob: (callback: (blob: Blob) => void) =>
        callback(new Blob(['jpeg'], { type: 'image/jpeg' })),
    };
    const video = {
      src: '',
      muted: false,
      playsInline: false,
      preload: '',
      duration: 9,
      videoWidth: 1920,
      videoHeight: 1080,
      onloadeddata: null as (() => void) | null,
      onseeked: null as (() => void) | null,
      onerror: null as (() => void) | null,
      get currentTime() {
        return time;
      },
      set currentTime(value: number) {
        time = value;
        queueMicrotask(() => video.onseeked?.());
      },
      load() {
        if (!cleared) queueMicrotask(() => (fail ? video.onerror?.() : video.onloadeddata?.()));
      },
      pause() {
        paused = true;
      },
      removeAttribute() {
        cleared = true;
      },
    };
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      value: { createElement: (tag: string) => (tag === 'video' ? video : canvas) },
    });
    try {
      const result = videoThumbnail(new File(['video'], 'clip.mov', { type: 'video/quicktime' }));
      if (fail) await assert.rejects(result, /cannot decode/);
      else {
        const thumbnail = await result;
        assert.equal(thumbnail.width, 1920);
        assert.equal(thumbnail.height, 1080);
        assert.equal(canvas.width, 1024);
        assert.equal(canvas.height, 576);
        assert.equal(time, 1);
        assert.equal(draw, true);
      }
      assert.equal(paused, true);
      assert.equal(cleared, true);
    } finally {
      if (previous === undefined) Reflect.deleteProperty(globalThis, 'document');
      else Object.defineProperty(globalThis, 'document', { configurable: true, value: previous });
    }
  }
});
