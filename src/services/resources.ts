import { db } from '../database/db';
import type { LibraryFile } from '../models/types';
import { active, safeUrl } from '../utils/core';
import { newLocation, audit } from './library';
export function parseCSV(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const value = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < value.length; i++) {
    const c = value[i];
    if (c === '"') {
      if (quoted && value[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = !quoted;
    } else if (c === ',' && !quoted) {
      row.push(cell);
      cell = '';
    } else if ((c === '\n' || c === '\r') && !quoted) {
      if (c === '\r' && value[i + 1] === '\n') i++;
      row.push(cell);
      if (row.some((x) => x.trim())) rows.push(row);
      row = [];
      cell = '';
    } else cell += c;
  }
  if (quoted) throw new Error('CSV 引号未闭合');
  row.push(cell);
  if (row.some((x) => x.trim())) rows.push(row);
  return rows;
}
export function csv(rows: unknown[][]): string {
  return (
    '\uFEFF' +
    rows
      .map((row) =>
        row
          .map((x) => {
            let s = String(x ?? '');
            if (/^[=+@\-\t\r]/.test(s)) s = "'" + s;
            return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
          })
          .join(','),
      )
      .join('\r\n')
  );
}
export type LinkRow = Record<string, string>;
export async function parseLinkFile(file: File): Promise<LinkRow[]> {
  if (/\.xlsx$/i.test(file.name)) {
    const { readSheet } = await import('read-excel-file/browser');
    const rows = await readSheet(file);
    return objectRows(rows.map((row) => row.map((x) => String(x ?? ''))));
  }
  const text = await file.text();
  return parseLinkText(text);
}
function objectRows(rows: string[][]): LinkRow[] {
  if (rows.length < 2) throw new Error('至少需要表头和一行数据');
  const headers = rows[0].map((x) => x.trim().toLowerCase());
  return rows
    .slice(1)
    .map((row) => Object.fromEntries(headers.map((h, i) => [h, row[i]?.trim() || ''])));
}
export function parseLinkText(text: string): LinkRow[] {
  if (text.trim().startsWith('[')) {
    const rows = JSON.parse(text);
    if (!Array.isArray(rows) || rows.some((x) => !x || typeof x !== 'object' || Array.isArray(x)))
      throw new Error('JSON 必须是资源对象数组');
    return rows.map((x) =>
      Object.fromEntries(Object.entries(x).map(([k, v]) => [k.toLowerCase(), String(v ?? '')])),
    );
  }
  if (text.split(/\r?\n/)[0].includes(',')) return objectRows(parseCSV(text));
  return text
    .split(/\r?\n/)
    .filter((x) => x.trim())
    .map((line) => {
      const [filename, url, provider, password] = line.trim().split(/\t+/);
      return { filename, url, provider: provider || '自定义', password: password || '' };
    });
}
export interface LinkMatch {
  row: LinkRow;
  candidates: LibraryFile[];
  fileId: string;
  error: string;
  duplicate: boolean;
  include: boolean;
}
export async function matchLinks(rows: LinkRow[]): Promise<LinkMatch[]> {
  const [files, books, locations] = await Promise.all([
    db.files.toArray(),
    db.books.toArray(),
    db.locations.toArray(),
  ]);
  const fs = active(files);
  return rows.map((row) => {
    let error = '';
    try {
      safeUrl(row.url || row.shareurl || '');
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }
    let candidates: LibraryFile[] = [];
    if (row.sha256) candidates = fs.filter((f) => f.sha256 === row.sha256.toLowerCase());
    else if (row.fileid) candidates = fs.filter((f) => f.id === row.fileid);
    else if (row.filename) candidates = fs.filter((f) => f.filename === row.filename);
    else if (row.path)
      candidates = fs.filter((f) =>
        locations.some((l) => !l.deletedAt && l.fileId === f.id && l.relativePath === row.path),
      );
    else if (row.remotefileid)
      candidates = fs.filter((f) =>
        locations.some(
          (l) => !l.deletedAt && l.fileId === f.id && l.remoteFileId === row.remotefileid,
        ),
      );
    else if (row.isbn || row.title) {
      const ids = active(books)
        .filter((b) =>
          row.isbn
            ? b.isbn13 === row.isbn || b.isbn10 === row.isbn
            : b.title === row.title && (!row.author || b.authors.includes(row.author)),
        )
        .map((b) => b.id);
      candidates = fs.filter((f) => ids.includes(f.bookId));
    }
    const duplicate =
      candidates.length === 1 &&
      locations.some(
        (l) =>
          !l.deletedAt &&
          l.fileId === candidates[0].id &&
          (l.url === row.url || l.shareUrl === row.shareurl),
      );
    return {
      row,
      candidates,
      fileId: candidates.length === 1 ? candidates[0].id : '',
      error,
      duplicate,
      include: !error && !duplicate && candidates.length === 1,
    };
  });
}
export async function commitLinks(matches: LinkMatch[]) {
  await db.transaction('rw', [db.locations, db.files, db.changes], async () => {
    let count = 0;
    for (const m of matches.filter((x) => x.include)) {
      if (!m.fileId || m.error) throw new Error('存在未解决的资源匹配');
      if (!(await db.files.get(m.fileId))) throw new Error('关联文件已不存在');
      const url = safeUrl(m.row.url || m.row.shareurl);
      if (
        (await db.locations.where('fileId').equals(m.fileId).toArray()).some(
          (l) => !l.deletedAt && (l.url === url || l.shareUrl === url),
        )
      )
        continue;
      await db.locations.add({
        ...newLocation(m.fileId),
        url,
        provider: m.row.provider || '自定义',
        password: m.row.password || '',
        remoteFileId: m.row.remotefileid || '',
        name: m.row.name || m.row.filename || '下载资源',
      });
      count++;
    }
    await audit('批量登记下载链接', 'location', 'batch', undefined, { count });
  });
}
