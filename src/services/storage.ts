import type { Location, LibraryFile, Change } from '../models/types';
import { db } from '../database/db';
import { safeUrl } from '../utils/core';
export interface DownloadResource {
  url: string;
  kind: 'direct' | 'share' | 'blob';
  revoke?: () => void;
}
export interface UploadOptions {
  signal?: AbortSignal;
  onProgress?: (loaded: number, total: number) => void;
}
export interface StorageProvider {
  id: string;
  name: string;
  type: 'local' | 'manual' | 'cloud';
  supportsUpload: boolean;
  supportsDirectDownload: boolean;
  supportsShareLink: boolean;
  getDownloadUrl(location: Location): Promise<DownloadResource>;
  uploadFile?(file: File, options: UploadOptions): Promise<{ remoteFileId: string }>;
  getShareUrl?(location: Location): Promise<string>;
  checkFileExists?(location: Location): Promise<boolean>;
  getStorageUsage?(): Promise<{ used: number; limit?: number }>;
  deleteFile?(location: Location): Promise<void>;
}
export interface SyncConflict {
  entityType: string;
  local: unknown;
  remote: unknown;
}
export interface MetadataSyncProvider {
  id: string;
  name: string;
  authenticate?(): Promise<void>;
  pushChanges?(changes: Change[]): Promise<{ cursor: string }>;
  pullChanges?(cursor?: string): Promise<{ changes: Change[]; cursor: string }>;
  getRemoteVersion?(): Promise<string>;
  resolveConflict?(conflict: SyncConflict): Promise<'local' | 'remote' | 'manual'>;
  getSyncStatus?(): Promise<'idle' | 'syncing' | 'error'>;
}
export interface StorageMigration {
  sourceProvider: string;
  targetProvider: string;
  fileIds: string[];
  status: 'planned' | 'running' | 'completed' | 'failed';
}
export const runtimeFiles = new Map<string, File>();
export const providers = new Map<string, StorageProvider>();
export const syncProviders = new Map<string, MetadataSyncProvider>();
export function registerProvider(provider: StorageProvider) {
  if (providers.has(provider.id)) throw new Error('适配器 ID 已注册');
  providers.set(provider.id, provider);
}
registerProvider({
  id: 'manual',
  name: '手动下载链接',
  type: 'manual',
  supportsUpload: false,
  supportsDirectDownload: true,
  supportsShareLink: true,
  async getDownloadUrl(l) {
    return { url: safeUrl(l.url || l.shareUrl), kind: l.linkType };
  },
});
export async function localFile(location: Location): Promise<File> {
  const memory = runtimeFiles.get(location.id);
  if (memory) return memory;
  const binding = await db.bindings.get(location.id);
  if (binding) {
    const h = binding.handle as FileSystemFileHandle & {
      requestPermission: (o: { mode: string }) => Promise<string>;
    };
    if ((await h.requestPermission({ mode: 'read' })) === 'granted') return h.getFile();
  }
  throw new Error('此设备尚未授权访问原文件，请重新选择文件。索引和元数据仍可正常使用。');
}
registerProvider({
  id: 'local',
  name: '本地文件',
  type: 'local',
  supportsUpload: false,
  supportsDirectDownload: true,
  supportsShareLink: false,
  async getDownloadUrl(l) {
    const file = await localFile(l);
    const url = URL.createObjectURL(file);
    return { url, kind: 'blob', revoke: () => URL.revokeObjectURL(url) };
  },
});
export async function openResource(location: Location) {
  const p = providers.get(location.type === 'local' ? 'local' : 'manual')!;
  const result = await p.getDownloadUrl(location);
  const a = document.createElement('a');
  a.href = result.url;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  a.click();
  setTimeout(() => result.revoke?.(), 60000);
  await db.locations.update(location.id, { accessedAt: Date.now() });
}
export async function rebind(
  location: Location,
  file: File,
  record: LibraryFile,
  hash: (f: File) => Promise<string>,
) {
  if ((await hash(file)) !== record.sha256) throw new Error('文件内容指纹不符，未关联此文件');
  runtimeFiles.set(location.id, file);
}
