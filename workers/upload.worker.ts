/// <reference lib="webworker" />
import { checksums, sendFile, type LocalUpload } from '../lib/uploads/client';
import { UploadSlots } from '../lib/uploads/slots';
const running = new Map<string, AbortController>();
const slots = new UploadSlots(3);
self.onmessage = async (
  event: MessageEvent<{
    id: string;
    action: 'hash' | 'send' | 'abort';
    file: File;
    record: LocalUpload;
  }>,
) => {
  const { id, action, file, record } = event.data;
  if (action === 'abort') {
    running.get(id)?.abort();
    return;
  }
  const controller = new AbortController();
  running.set(id, controller);
  let release: (() => void) | undefined;
  try {
    if (action === 'send') release = await slots.acquire(controller.signal);
    const result =
      action === 'hash'
        ? await checksums(file, undefined, false)
        : await sendFile(file, record, controller.signal, (offset) =>
            self.postMessage({ id, type: 'progress', offset }),
          );
    self.postMessage({ id, type: 'done', result });
    if (action === 'send') self.postMessage({ type: 'media-added' });
  } catch (error) {
    self.postMessage({
      id,
      type: 'error',
      error: {
        message: error instanceof Error ? error.message : 'Upload failed',
        name: error instanceof Error ? error.name : 'Error',
        ...(error && typeof error === 'object' && 'status' in error
          ? { status: error.status }
          : {}),
      },
    });
  } finally {
    release?.();
    running.delete(id);
  }
};
