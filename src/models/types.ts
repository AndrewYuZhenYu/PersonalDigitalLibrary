export const SCHEMA_VERSION = 1;
export interface Entity {
  id: string;
  createdAt: number;
  updatedAt: number;
  revision: number;
  deviceId: string;
  deletedAt?: number;
  schemaVersion: number;
}
export type ReadStatus = 'unread' | 'reading' | 'finished' | 'paused' | 'planned' | 'abandoned';
export interface Book extends Entity {
  title: string;
  englishTitle: string;
  originalTitle: string;
  subtitle: string;
  authors: string[];
  translators: string[];
  editors: string[];
  publisher: string;
  publishedAt: string;
  isbn10: string;
  isbn13: string;
  language: string;
  categoryIds: string[];
  primaryCategoryId?: string;
  tags: string[];
  description: string;
  coverId?: string;
  status: ReadStatus;
  progress: number;
  currentPage: number;
  startedAt?: number;
  finishedAt?: number;
  lastReadAt?: number;
  rating: number;
  favorite: boolean;
  notes: string;
}
export interface Edition extends Entity {
  bookId: string;
  name: string;
  language: string;
  publisher: string;
  isbn: string;
  translators: string[];
  publishedAt: string;
}
export interface LibraryFile extends Entity {
  bookId: string;
  editionId: string;
  filename: string;
  format: string;
  size: number;
  sha256: string;
  mime: string;
  pages?: number;
  fileCreatedAt?: string;
  fileModifiedAt: number;
  importedAt: number;
  quality: string;
  scanned: boolean;
  hasText?: boolean;
  hasOutline?: boolean;
  annotated: boolean;
  status: 'registered' | 'available';
}
export type ResourceStatus =
  'unverified' | 'available' | 'expired' | 'invalid' | 'login' | 'password' | 'unknown' | 'missing';
export interface Location extends Entity {
  fileId: string;
  name: string;
  type: 'local' | 'remote';
  provider: string;
  ownerDeviceId?: string;
  relativePath: string;
  rootId?: string;
  remoteFileId: string;
  objectKey: string;
  url: string;
  shareUrl: string;
  password: string;
  linkType: 'share' | 'direct';
  expiresAt?: number;
  status: ResourceStatus;
  checkedAt?: number;
  accessedAt?: number;
  notes: string;
  primary: boolean;
  requiresLogin: boolean;
  requiresClient: boolean;
}
export interface Category extends Entity {
  name: string;
  parentId: string | null;
  color: string;
  icon: string;
  order: number;
}
export interface Device extends Entity {
  name: string;
  type: string;
  notes: string;
  lastScanAt?: number;
  indexImportedAt?: number;
}
export interface ReadingList extends Entity {
  name: string;
  bookIds: string[];
}
export interface Change extends Entity {
  action: string;
  entityType: string;
  entityId: string;
  before?: unknown;
  after?: unknown;
}
export interface Cover {
  id: string;
  blob: Blob;
}
export interface Binding {
  id: string;
  handle: FileSystemFileHandle;
}
export interface Setting {
  key: string;
  value: unknown;
}
export interface Snapshot {
  id: string;
  createdAt: number;
  reason: string;
  data: Backup;
  covers?: Cover[];
}
export interface ScanCache {
  id: string;
  rootId: string;
  deviceId: string;
  path: string;
  size: number;
  modifiedAt: number;
  sha256: string;
}
export interface Ignored {
  id: string;
  createdAt: number;
}
export const backupTables = [
  'books',
  'editions',
  'files',
  'locations',
  'categories',
  'devices',
  'readingLists',
  'changes',
  'settings',
  'scanCache',
  'ignored',
] as const;
export type BackupTable = (typeof backupTables)[number];
export interface Backup {
  kind: 'pdl-backup';
  schemaVersion: number;
  exportedAt: number;
  data: Record<BackupTable, any[]>;
}
export interface DeviceIndex {
  kind: 'pdl-device-index';
  schemaVersion: number;
  exportedAt: number;
  device: Device;
  books: Book[];
  editions: Edition[];
  files: LibraryFile[];
  locations: Location[];
}
export const readLabels: Record<ReadStatus, string> = {
  unread: '未读',
  reading: '在读',
  finished: '已读',
  paused: '暂停',
  planned: '计划阅读',
  abandoned: '放弃阅读',
};
export const resourceLabels: Record<ResourceStatus, string> = {
  unverified: '未验证',
  available: '手动确认可用',
  expired: '已过期',
  invalid: '已失效',
  login: '需要登录',
  password: '需要提取码',
  unknown: '无法验证',
  missing: '本次未找到',
};
