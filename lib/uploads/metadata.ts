export function uploadMime(name: string, type: string) {
  const extension = name.split('.').pop()?.toLowerCase() || '',
    mime = type.trim().toLowerCase();
  const types: Record<string, string> = {
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    webp: 'image/webp',
    gif: 'image/gif',
    heic: 'image/heic',
    heif: 'image/heif',
    mp4: 'video/mp4',
    m4v: 'video/mp4',
    mov: 'video/quicktime',
    webm: 'video/webm',
  };
  if (['cr2', 'cr3', 'nef', 'arw', 'dng', 'raf', 'orf', 'rw2'].includes(extension))
    return 'application/octet-stream';
  if (
    !mime ||
    mime === 'application/octet-stream' ||
    mime === 'image/jpg' ||
    mime === 'image/pjpeg' ||
    mime === 'video/x-m4v' ||
    mime === 'video/x-quicktime' ||
    mime === 'application/quicktime'
  )
    return types[extension] || mime || 'application/octet-stream';
  return mime;
}
