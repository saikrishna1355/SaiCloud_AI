export async function startSelfieCamera(
  video: HTMLVideoElement,
  signal: AbortSignal,
  devices: Pick<MediaDevices, 'getUserMedia'> = navigator.mediaDevices,
) {
  if (!devices?.getUserMedia) throw Error('Camera unavailable. Choose a selfie photo instead.');
  const stream = await devices.getUserMedia({
    audio: false,
    video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 1280 } },
  });
  const stop = () => {
    stream.getTracks().forEach((track) => track.stop());
    if (video.srcObject === stream) video.srcObject = null;
    signal.removeEventListener('abort', stop);
  };
  if (signal.aborted) {
    stop();
    return;
  }
  signal.addEventListener('abort', stop, { once: true });
  video.srcObject = stream;
  try {
    await video.play();
  } catch (error) {
    stop();
    throw error;
  }
}
