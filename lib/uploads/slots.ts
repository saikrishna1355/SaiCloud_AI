export class UploadSlots {
  private active = 0;
  private queue: (() => void)[] = [];
  constructor(private max = 3) {}
  acquire(signal: AbortSignal): Promise<() => void> {
    return new Promise((resolve, reject) => {
      const abort = () => {
        this.queue = this.queue.filter((entry) => entry !== start);
        reject(signal.reason);
      };
      const start = () => {
        signal.removeEventListener('abort', abort);
        if (signal.aborted) {
          reject(signal.reason);
          return;
        }
        this.active++;
        let released = false;
        resolve(() => {
          if (released) return;
          released = true;
          this.active--;
          this.queue.shift()?.();
        });
      };
      if (signal.aborted) {
        reject(signal.reason);
        return;
      }
      if (this.active < this.max) start();
      else {
        this.queue.push(start);
        signal.addEventListener('abort', abort, { once: true });
      }
    });
  }
}
