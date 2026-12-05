import { db } from '../database/db';
import type { SheetData } from 'write-excel-file/browser';
import { csv } from './resources';
import { download } from '../utils/core';
import { readLabels } from '../models/types';
export async function exportCatalogue(format: 'csv' | 'xlsx' | 'txt' | 'md', ids?: string[]) {
  const scope = ids ? new Set(ids) : undefined;
  const books = (await db.books.toArray()).filter(
    (b) => !b.deletedAt && (!scope || scope.has(b.id)),
  );
  const categories = await db.categories.toArray();
  const cats = new Map(categories.map((c) => [c.id, c.name]));
  const rows: unknown[][] = [
    ['ID', '书名', '作者', '出版社', 'ISBN', '分类', '标签', '语言', '阅读状态', '进度', '评分'],
    ...books.map((b) => [
      b.id,
      b.title,
      b.authors.join(' / '),
      b.publisher,
      b.isbn13 || b.isbn10,
      b.categoryIds.map((id) => cats.get(id) || '').join(' / '),
      b.tags.join(' / '),
      b.language,
      readLabels[b.status],
      b.progress,
      b.rating,
    ]),
  ];
  if (format === 'csv') download(csv(rows), '馆藏清单.csv', 'text/csv;charset=utf-8');
  else if (format === 'txt')
    download(
      books.map((b) => `${b.title} / ${b.authors.join('、') || '作者未登记'}`).join('\n'),
      '馆藏清单.txt',
      'text/plain',
    );
  else if (format === 'md') {
    const groups = new Map<string, typeof books>();
    for (const b of books) {
      const key = cats.get(b.primaryCategoryId || b.categoryIds[0]) || '待分类';
      groups.set(key, [...(groups.get(key) || []), b]);
    }
    download(
      '# 我的数字图书馆\n\n' +
        [...groups]
          .map(
            ([name, bs]) =>
              `## ${name}\n\n` +
              bs
                .map((b) => `- ${b.title.replace(/[\[\]<>]/g, '')} — ${b.authors.join('、')}`)
                .join('\n'),
          )
          .join('\n\n'),
      '馆藏书单.md',
      'text/markdown',
    );
  } else {
    const { default: write } = await import('write-excel-file/browser');
    const bookIds = new Set(books.map((b) => b.id));
    const files = (await db.files.toArray()).filter((f) => !f.deletedAt && bookIds.has(f.bookId));
    const locations = await db.locations.toArray();
    const names = new Map(books.map((b) => [b.id, b.title]));
    const byFile = new Map<string, typeof locations>();
    for (const l of locations)
      if (!l.deletedAt) byFile.set(l.fileId, [...(byFile.get(l.fileId) || []), l]);
    const resourceRows: unknown[][] = [
      [
        '书名',
        '文件名',
        '格式',
        '字节数',
        'SHA-256',
        '平台',
        '路径',
        '下载链接',
        '分享链接',
        '状态',
      ],
    ];
    for (const f of files) {
      const ls = byFile.get(f.id) || [];
      for (const l of ls.length ? ls : [undefined])
        resourceRows.push([
          names.get(f.bookId),
          f.filename,
          f.format,
          f.size,
          f.sha256,
          l?.provider,
          l?.relativePath,
          l?.url,
          l?.shareUrl,
          l?.status,
        ]);
    }
    const cells = (data: unknown[][]): SheetData =>
      data.map((row, i) =>
        row.map((value) => ({
          value: typeof value === 'number' ? value : String(value ?? ''),
          fontWeight: i === 0 ? 'bold' : undefined,
        })),
      );
    await write([
      { data: cells(rows), sheet: '馆藏书籍' },
      { data: cells(resourceRows), sheet: '文件与资源' },
    ]).toFile('馆藏与资源清单.xlsx');
  }
}
