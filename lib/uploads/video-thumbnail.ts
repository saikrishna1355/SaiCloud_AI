export async function videoThumbnail(file: File) {
  const video = document.createElement('video'),
    url = URL.createObjectURL(file);
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => finish(Error('Video frame decoding timed out')), 15000);
      let seeking = false;
      const finish = (error?: Error) => {
        clearTimeout(timer);
        video.onloadeddata = null;
        video.onseeked = null;
        video.onerror = null;
        if (error) reject(error);
        else resolve();
      };
      video.onerror = () => finish(Error('This browser cannot decode the video'));
      video.onseeked = () => finish();
      video.onloadeddata = () => {
        if (seeking) return;
        const time = Number.isFinite(video.duration) ? Math.min(1, video.duration / 3) : 0;
        if (time > 0) {
          seeking = true;
          video.currentTime = time;
        } else finish();
      };
      video.src = url;
      video.load();
    });
    const width = video.videoWidth,
      height = video.videoHeight;
    if (!width || !height) throw Error('Video dimensions unavailable');
    const ratio = Math.min(1, 1024 / Math.max(width, height)),
      canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width * ratio));
    canvas.height = Math.max(1, Math.round(height * ratio));
    canvas.getContext('2d')!.drawImage(video, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', 0.75),
    );
    if (!blob || blob.size > 400000) throw Error('Video thumbnail unavailable');
    return { blob, width, height };
  } finally {
    video.pause();
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
  }
}
