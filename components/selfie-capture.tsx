'use client';
import { useEffect, useRef, useState } from 'react';
import { startSelfieCamera } from '@/lib/ai/camera';
import { Button } from './ui/button';

export default function SelfieCapture({
  close,
  capture,
  choose,
}: {
  close: () => void;
  capture: (photo: Blob) => void;
  choose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null),
    video = useRef<HTMLVideoElement>(null);
  const [ready, setReady] = useState(false),
    [error, setError] = useState(''),
    [taking, setTaking] = useState(false);
  useEffect(() => {
    dialog.current?.showModal();
    const controller = new AbortController();
    void startSelfieCamera(video.current!, controller.signal).catch((error: unknown) => {
      if (!controller.signal.aborted)
        setError(
          error instanceof DOMException && error.name === 'NotAllowedError'
            ? 'Camera access was denied. Allow camera access in your browser, or choose a photo.'
            : 'Could not open your camera. Check that it is connected and available, or choose a photo.',
        );
    });
    return () => controller.abort();
  }, []);
  async function take() {
    const source = video.current;
    if (!source?.videoWidth || !source.videoHeight || taking) return;
    setTaking(true);
    try {
      const canvas = document.createElement('canvas');
      canvas.width = source.videoWidth;
      canvas.height = source.videoHeight;
      const context = canvas.getContext('2d');
      if (!context) throw Error('Camera capture unavailable. Choose a photo instead.');
      context.drawImage(source, 0, 0);
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, 'image/jpeg', 0.9),
      );
      if (!blob) throw Error('Could not capture your selfie. Please try again.');
      capture(blob);
    } catch (error) {
      setError((error as Error).message);
      setTaking(false);
    }
  }
  return (
    <dialog ref={dialog} className="selfie-dialog" aria-labelledby="selfie-title" onCancel={close}>
      <h2 id="selfie-title">Find my photos</h2>
      <p>
        Use your own selfie with one clear face. The image stays on this device. Only a temporary
        face embedding is sent for comparison and is not stored.
      </p>
      <video
        ref={video}
        autoPlay
        muted
        playsInline
        onCanPlay={() => setReady(true)}
        aria-label="Selfie camera preview"
      />
      {error && <p role="alert">{error}</p>}
      {!ready && !error && <p role="status">Opening camera… Allow camera access when prompted.</p>}
      <div className="toolbar-actions">
        <Button disabled={!ready || !!error || taking} onClick={() => void take()}>
          {taking ? 'Capturing…' : 'Take selfie'}
        </Button>
        <Button
          variant="outline"
          onClick={() => {
            dialog.current?.close();
            choose();
          }}
        >
          Choose photo
        </Button>
        <Button variant="ghost" onClick={close}>
          Cancel
        </Button>
      </div>
    </dialog>
  );
}
