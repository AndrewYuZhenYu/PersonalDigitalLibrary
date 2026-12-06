import { db } from '../database/db';
import type { FirebaseClient } from './firebase-client';

const READ_BATCH_SIZE = 8;
const TRANSFER_BATCH_SIZE = 3;
const OPERATION_TIMEOUT_MS = 30_000;

export interface CoverSyncProgress {
  done: number;
  total: number;
  uploaded: number;
  downloaded: number;
  missing: number;
  checking: boolean;
}

function withTimeout<T>(work: Promise<T>, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`${label}超过 30 秒，请检查网络后重试`)),
      OPERATION_TIMEOUT_MS,
    );
  });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}

async function thumbnailDataUrl(blob: Blob): Promise<string> {
  let source = blob;
  try {
    const bitmap = await createImageBitmap(blob);
    const ratio = Math.min(1, 600 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * ratio));
    canvas.height = Math.max(1, Math.round(bitmap.height * ratio));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('无法处理封面');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    source = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        (result) => (result ? resolve(result) : reject(new Error('封面压缩失败'))),
        'image/jpeg',
        0.75,
      ),
    );
  } catch {
    if (blob.size > 500_000 || !['image/jpeg', 'image/png', 'image/webp'].includes(blob.type))
      throw new Error('封面无法转换为云端缩略图，请重新上传 JPG/PNG/WebP 封面');
  }
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(source);
  });
}

export async function syncCovers(
  client: Pick<FirebaseClient, 'readCovers' | 'writeCover'>,
  uid: string,
  account: string,
  isCurrentAccount: () => boolean,
  onProgress: (progress: CoverSyncProgress) => void,
  encode: (blob: Blob) => Promise<string> = thumbnailDataUrl,
): Promise<CoverSyncProgress> {
  const key = `firebaseCovers:${account}`;
  const done = new Set(((await db.settings.get(key))?.value as string[]) || []);
  const ids = [
    ...new Set(
      (await db.books.toArray()).map((book) => book.coverId).filter((id): id is string => !!id),
    ),
  ];
  const localIds = new Set(await db.covers.toCollection().primaryKeys());
  const pending = ids.filter((id) => !done.has(id) || !localIds.has(id));
  const progress: CoverSyncProgress = {
    done: ids.length - pending.length,
    total: ids.length,
    uploaded: 0,
    downloaded: 0,
    missing: 0,
    checking: true,
  };
  onProgress({ ...progress });
  for (let offset = 0; offset < pending.length; offset += READ_BATCH_SIZE) {
    if (!isCurrentAccount()) throw new Error('登录账号已变化，请重新同步');
    const batch = pending.slice(offset, offset + READ_BATCH_SIZE);
    const remote = await withTimeout(
      client.readCovers(uid, batch),
      `读取封面 ${offset + 1}–${offset + batch.length} `,
    );
    progress.checking = false;
    onProgress({ ...progress });
    for (let start = 0; start < batch.length; start += TRANSFER_BATCH_SIZE) {
      const group = batch.slice(start, start + TRANSFER_BATCH_SIZE);
      const results = await Promise.allSettled(
        group.map(async (id) => {
          if (!isCurrentAccount()) throw new Error('登录账号已变化，请重新同步');
          const local = await db.covers.get(id);
          const dataUrl = remote.get(id);
          if (
            dataUrl !== undefined &&
            (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(dataUrl) ||
              dataUrl.length >= 750_000)
          )
            throw new Error(`云端封面格式无效：${id}`);
          if (dataUrl && !local) {
            const blob = await (await fetch(dataUrl)).blob();
            if (!isCurrentAccount()) throw new Error('登录账号已变化，请重新同步');
            await db.covers.put({ id, blob });
            progress.downloaded++;
          } else if (dataUrl === undefined && local) {
            const thumbnail = await withTimeout(encode(local.blob), `处理封面 ${id} `);
            if (!isCurrentAccount()) throw new Error('登录账号已变化，请重新同步');
            await withTimeout(client.writeCover(uid, id, thumbnail), `上传封面 ${id} `);
            progress.uploaded++;
          } else if (dataUrl === undefined && !local) {
            progress.missing++;
          }
          if (dataUrl !== undefined || local) done.add(id);
          progress.done++;
          onProgress({ ...progress });
        }),
      );
      await db.settings.put({ key, value: [...done] });
      const failure = results.find((result) => result.status === 'rejected');
      if (failure?.status === 'rejected') throw failure.reason;
    }
    progress.checking = true;
    onProgress({ ...progress });
  }
  progress.checking = false;
  onProgress({ ...progress });
  return progress;
}
