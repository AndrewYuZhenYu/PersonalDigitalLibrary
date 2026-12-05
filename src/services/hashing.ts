export class HashTask {
  private worker: Worker;
  private reject?: (e: Error) => void;
  constructor() {
    this.worker = new Worker(new URL('../workers/hash.worker.ts', import.meta.url), {
      type: 'module',
    });
  }
  hash(file: File, onProgress?: (bytes: number) => void): Promise<string> {
    return new Promise((resolve, reject) => {
      this.reject = reject;
      this.worker.onmessage = ({ data }) => {
        if (data.error) reject(new Error(data.error));
        else if (data.hash) resolve(data.hash);
        else onProgress?.(data.loaded);
      };
      this.worker.onerror = (e) => reject(new Error(e.message));
      this.worker.postMessage({
        type: 'hash',
        file,
        chunkMB: Math.max(1, Math.min(16, Number(localStorage.getItem('pdl-chunk-mb')) || 4)),
      });
    });
  }
  pause() {
    this.worker.postMessage({ type: 'pause' });
  }
  resume() {
    this.worker.postMessage({ type: 'resume' });
  }
  cancel() {
    this.worker.terminate();
    this.reject?.(new Error('已取消扫描'));
  }
  dispose() {
    this.worker.terminate();
  }
}
export async function hashFile(file: File, onProgress?: (bytes: number) => void) {
  const task = new HashTask();
  try {
    return await task.hash(file, onProgress);
  } finally {
    task.dispose();
  }
}
