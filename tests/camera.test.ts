import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startSelfieCamera } from '../lib/ai/camera';

test('selfie camera requests front video without audio and stops every track on close', async () => {
  let stopped = 0;
  const stream = {
    getTracks: () => [{ stop: () => stopped++ }, { stop: () => stopped++ }],
  } as unknown as MediaStream;
  const video = { srcObject: null, play: async () => {} } as unknown as HTMLVideoElement;
  const controller = new AbortController();
  await startSelfieCamera(video, controller.signal, {
    getUserMedia: async (constraints) => {
      assert.equal(constraints?.audio, false);
      assert.equal((constraints?.video as MediaTrackConstraints).facingMode, 'user');
      return stream;
    },
  });
  assert.equal(video.srcObject, stream);
  controller.abort();
  assert.equal(stopped, 2);
  assert.equal(video.srcObject, null);
});
test('closing while camera permission is pending stops a late stream without playing it', async () => {
  let stopped = false,
    played = false;
  const controller = new AbortController();
  const video = {
    srcObject: null,
    play: async () => {
      played = true;
    },
  } as unknown as HTMLVideoElement;
  await startSelfieCamera(video, controller.signal, {
    getUserMedia: async () => {
      controller.abort();
      return {
        getTracks: () => [
          {
            stop: () => {
              stopped = true;
            },
          },
        ],
      } as unknown as MediaStream;
    },
  });
  assert.equal(stopped, true);
  assert.equal(played, false);
});
test('camera playback failure releases hardware and permission denial is surfaced', async () => {
  let stopped = false;
  const video = {
    srcObject: null,
    play: async () => {
      throw Error('playback failed');
    },
  } as unknown as HTMLVideoElement;
  await assert.rejects(
    startSelfieCamera(video, new AbortController().signal, {
      getUserMedia: async () =>
        ({
          getTracks: () => [
            {
              stop: () => {
                stopped = true;
              },
            },
          ],
        }) as unknown as MediaStream,
    }),
    /playback failed/,
  );
  assert.equal(stopped, true);
  await assert.rejects(
    startSelfieCamera(video, new AbortController().signal, {
      getUserMedia: async () => {
        throw new DOMException('Denied', 'NotAllowedError');
      },
    }),
    { name: 'NotAllowedError' },
  );
});
