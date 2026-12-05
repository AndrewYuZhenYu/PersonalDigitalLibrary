import { createSHA256 } from 'hash-wasm';
let paused = false;
let resume: (() => void) | undefined;
self.onmessage = async ({ data }) => {
  if (data.type === 'pause') {
    paused = true;
    return;
  }
  if (data.type === 'resume') {
    paused = false;
    resume?.();
    return;
  }
  if (data.type !== 'hash') return;
  try {
    const hasher = await createSHA256();
    hasher.init();
    const file = data.file as File;
    const chunk = (data.chunkMB || 4) * 1024 * 1024;
    for (let offset = 0; offset < file.size; offset += chunk) {
      if (paused) await new Promise<void>((r) => (resume = r));
      const buffer = await file.slice(offset, offset + chunk).arrayBuffer();
      hasher.update(new Uint8Array(buffer));
      self.postMessage({ loaded: Math.min(offset + chunk, file.size) });
    }
    self.postMessage({ hash: hasher.digest('hex') });
  } catch (e) {
    self.postMessage({ error: e instanceof Error ? e.message : String(e) });
  }
};
