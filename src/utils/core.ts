import type { Book, Entity } from '../models/types';
export function deviceId(): string {
  let id = localStorage.getItem('pdl-device');
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem('pdl-device', id);
  }
  return id;
}
export function entity(): Entity {
  const now = Date.now();
  return {
    id: crypto.randomUUID(),
    createdAt: now,
    updatedAt: now,
    revision: 1,
    deviceId: deviceId(),
    schemaVersion: 1,
  };
}
export function touch<T extends Entity>(item: T): T {
  return { ...item, updatedAt: Date.now(), revision: item.revision + 1 };
}
export function newBook(title = ''): Book {
  return {
    ...entity(),
    title,
    englishTitle: '',
    originalTitle: '',
    subtitle: '',
    authors: [],
    translators: [],
    editors: [],
    publisher: '',
    publishedAt: '',
    isbn10: '',
    isbn13: '',
    language: '',
    categoryIds: [],
    tags: [],
    description: '',
    status: 'unread',
    progress: 0,
    currentPage: 0,
    rating: 0,
    favorite: false,
    notes: '',
  };
}
export const active = <T extends { deletedAt?: number }>(items: T[]) =>
  items.filter((x) => !x.deletedAt);
export const formatBytes = (n: number) => {
  if (!n) return '0 B';
  const i = Math.min(Math.floor(Math.log(n) / Math.log(1024)), 4);
  return `${(n / 1024 ** i).toLocaleString('zh-CN', { maximumFractionDigits: i ? 1 : 0 })} ${['B', 'KB', 'MB', 'GB', 'TB'][i]}`;
};
export const date = (n?: number) =>
  n ? new Date(n).toLocaleString('zh-CN', { hour12: false }) : '—';
export const normalize = (s: string) => s.toLocaleLowerCase().replace(/[\s\p{P}\p{S}]/gu, '');
export function safeUrl(value: string): string {
  const url = new URL(value.trim());
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password)
    throw new Error('仅允许不含账号密码的 HTTP / HTTPS 链接');
  return url.href;
}
export function download(data: Blob | string, name: string, type = 'application/json') {
  const blob = typeof data === 'string' ? new Blob([data], { type }) : data;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
export function errorMessage(e: unknown) {
  return e instanceof Error ? e.message : String(e);
}
export function splitTerms(s: string) {
  return s
    .split(/[,，;；\n]/)
    .map((x) => x.trim())
    .filter(Boolean);
}
