import { db } from '../database/db';
import type { Book, Edition, LibraryFile, ScanCache, Category } from '../models/types';
import { entity, newBook, normalize, active } from '../utils/core';
import { HashTask } from './hashing';
import { extractMetadata, filenameMetadata, type Metadata } from './metadata';
import { audit, newLocation } from './library';
import { runtimeFiles } from './storage';
export const formats = [
  'pdf',
  'epub',
  'mobi',
  'azw3',
  'azw',
  'djvu',
  'cbz',
  'cbr',
  'fb2',
  'txt',
  'doc',
  'docx',
  'ppt',
  'pptx',
  'chm',
  'rtf',
];
export interface ScanInput {
  file: File;
  path: string;
  handle?: FileSystemFileHandle;
}
export interface Draft {
  input: ScanInput;
  sha256: string;
  metadata: Metadata;
  existingFileId?: string;
  candidateBookIds: string[];
  conflict: boolean;
  cached: boolean;
  error?: string;
  include: boolean;
  bookId: string;
  editionId: string;
  editionName: string;
  cacheId: string;
}
export interface ScanProgress {
  phase: 'idle' | 'scanning' | 'review' | 'cancelled' | 'committing';
  total: number;
  processed: number;
  bytes: number;
  readBytes: number;
  totalBytes: number;
  duplicates: number;
  errors: number;
  current: string;
  startedAt: number;
}
export interface ScanOptions {
  deviceId: string;
  rootId: string;
  force: boolean;
  foldersAsCategories: boolean;
  metadata: boolean;
  ignore: string[];
  formats: string[];
}
export async function walkDirectory(
  handle: FileSystemDirectoryHandle,
  prefix = '',
  out: ScanInput[] = [],
): Promise<ScanInput[]> {
  for await (const [name, child] of (handle as any).entries()) {
    const path = prefix ? `${prefix}/${name}` : name;
    if (child.kind === 'directory') await walkDirectory(child, path, out);
    else out.push({ file: await child.getFile(), path, handle: child });
  }
  return out;
}
export async function dropInputs(items: DataTransferItemList): Promise<ScanInput[]> {
  const result: ScanInput[] = [];
  const entries = Array.from(items)
    .map((x) => (x as any).webkitGetAsEntry?.())
    .filter(Boolean);
  async function walk(entry: any, path = '') {
    if (entry.isFile)
      await new Promise<void>((resolve, reject) =>
        entry.file((file: File) => {
          result.push({ file, path: path + file.name });
          resolve();
        }, reject),
      );
    else if (entry.isDirectory) {
      const reader = entry.createReader();
      while (true) {
        const batch: any[] = await new Promise((resolve, reject) =>
          reader.readEntries(resolve, reject),
        );
        if (!batch.length) break;
        for (const child of batch) await walk(child, path + entry.name + '/');
      }
    }
  }
  for (const e of entries) await walk(e);
  return result;
}
export class Scanner {
  progress: ScanProgress = {
    phase: 'idle',
    total: 0,
    processed: 0,
    bytes: 0,
    readBytes: 0,
    totalBytes: 0,
    duplicates: 0,
    errors: 0,
    current: '',
    startedAt: 0,
  };
  drafts: Draft[] = [];
  paused = false;
  cancelled = false;
  private task?: HashTask;
  private wake?: () => void;
  pause() {
    this.paused = true;
    this.task?.pause();
  }
  resume() {
    this.paused = false;
    this.wake?.();
    this.task?.resume();
  }
  cancel() {
    this.cancelled = true;
    this.resume();
    this.task?.cancel();
    this.progress.phase = 'cancelled';
  }
  async scan(inputs: ScanInput[], options: ScanOptions, onUpdate: () => void) {
    this.drafts = [];
    this.cancelled = false;
    this.paused = false;
    const files = inputs.filter(
      (x) =>
        options.formats.includes(x.file.name.split('.').pop()!.toLowerCase()) &&
        !options.ignore.some(
          (pattern) => pattern && x.path.toLowerCase().includes(pattern.toLowerCase()),
        ),
    );
    this.progress = {
      phase: 'scanning',
      total: files.length,
      processed: 0,
      bytes: 0,
      readBytes: 0,
      totalBytes: files.reduce((n, x) => n + x.file.size, 0),
      duplicates: 0,
      errors: 0,
      current: '',
      startedAt: Date.now(),
    };
    onUpdate();
    const [storedFiles, books, caches, coverKeys] = await Promise.all([
      db.files.toArray(),
      db.books.toArray(),
      db.scanCache.toArray(),
      db.covers.toCollection().primaryKeys(),
    ]);
    const localCovers = new Set(coverKeys);
    const bookMap = new Map(books.map((book) => [book.id, book]));
    const hashes = new Map(storedFiles.map((x) => [x.sha256, x]));
    const filenames = new Map<string, string[]>();
    for (const f of storedFiles)
      filenames.set(f.filename, [...(filenames.get(f.filename) || []), f.sha256]);
    const cacheMap = new Map(caches.map((x) => [x.id, x]));
    const knownBooks = active(books);
    const titleBooks = new Map<string, string[]>(),
      isbnBooks = new Map<string, string[]>();
    for (const b of knownBooks) {
      const key = normalize(b.title);
      const group = titleBooks.get(key) || [];
      group.push(b.id);
      titleBooks.set(key, group);
      for (const isbn of [b.isbn10, b.isbn13].filter(Boolean)) {
        const group = isbnBooks.get(isbn) || [];
        group.push(b.id);
        isbnBooks.set(isbn, group);
      }
    }
    const seen = new Map<string, string>();
    let completeBytes = 0;
    let completeReadBytes = 0;
    this.task = new HashTask();
    try {
      for (const input of files) {
        if (this.cancelled) break;
        if (this.paused) await new Promise<void>((r) => (this.wake = r));
        if (this.cancelled) break;
        this.progress.current = input.path;
        const cacheId = JSON.stringify([options.deviceId, options.rootId, input.path]);
        const cache = cacheMap.get(cacheId);
        const cached =
          !options.force &&
          cache?.size === input.file.size &&
          cache.modifiedAt === input.file.lastModified;
        let draft: Draft = {
          input,
          sha256: '',
          metadata: filenameMetadata(input.file.name),
          candidateBookIds: [],
          conflict: false,
          cached: !!cached,
          include: true,
          bookId: '',
          editionId: '',
          editionName: '默认版本',
          cacheId,
        };
        try {
          draft.sha256 = cached
            ? cache!.sha256
            : await this.task.hash(input.file, (n) => {
                this.progress.bytes = completeBytes + n;
                this.progress.readBytes = completeReadBytes + n;
                onUpdate();
              });
          if (this.cancelled) break;
          const existing = hashes.get(draft.sha256);
          draft.existingFileId = existing?.id || seen.get(draft.sha256);
          if (draft.existingFileId) this.progress.duplicates++;
          const existingCoverId = existing && bookMap.get(existing.bookId)?.coverId;
          const missingExistingCover = !!existingCoverId && !localCovers.has(existingCoverId);
          if (options.metadata && (!draft.existingFileId || missingExistingCover)) {
            try {
              draft.metadata = await extractMetadata(input.file);
            } catch (e) {
              draft.metadata.warning = `元数据解析失败：${e instanceof Error ? e.message : String(e)}`;
            }
          }
          draft.candidateBookIds = [
            ...new Set([
              ...(titleBooks.get(normalize(draft.metadata.title || '')) || []),
              ...(isbnBooks.get(draft.metadata.isbn || '') || []),
            ]),
          ];
          draft.conflict = (filenames.get(input.file.name) || []).some((h) => h !== draft.sha256);
          draft.editionName = draft.metadata.edition || '默认版本';
          seen.set(draft.sha256, draft.existingFileId || 'in-batch');
          filenames.set(input.file.name, [...(filenames.get(input.file.name) || []), draft.sha256]);
        } catch (e) {
          if (this.cancelled) break;
          draft.error = e instanceof Error ? e.message : String(e);
          draft.include = false;
          this.progress.errors++;
        }
        this.drafts.push(draft);
        completeBytes += input.file.size;
        completeReadBytes = this.progress.readBytes;
        this.progress.bytes = completeBytes;
        this.progress.processed++;
        onUpdate();
      }
    } finally {
      this.task.dispose();
      this.task = undefined;
      this.progress.phase = this.cancelled ? 'cancelled' : 'review';
      onUpdate();
    }
  }
  async commit(options: ScanOptions, onProgress?: (n: number, total: number) => void) {
    if (this.cancelled) throw new Error('已取消的扫描不可提交');
    const selected = this.drafts.filter((x) => x.include && !x.error);
    this.progress.phase = 'committing';
    // All writes are atomic. A cancelled or partially read scan never marks paths missing.
    const runtime: Array<{ id: string; file: File }> = [];
    await db.transaction(
      'rw',
      [
        db.books,
        db.editions,
        db.files,
        db.locations,
        db.categories,
        db.covers,
        db.bindings,
        db.scanCache,
        db.devices,
        db.changes,
      ],
      async () => {
        const allCategories = active(await db.categories.toArray());
        const categoryLookup = new Map(
          allCategories.map((c) => [JSON.stringify([c.parentId, c.name]), c.id]),
        );
        const pathCategories = new Map<string, string>();
        const hashMap = new Map((await db.files.toArray()).map((f) => [f.sha256, f]));
        let processed = 0;
        for (const d of selected) {
          let f = hashMap.get(d.sha256);
          if (f?.deletedAt) throw new Error(`「${f.filename}」已在回收站，请先恢复再导入相同文件`);
          if (f && d.metadata.cover) {
            const linkedBook = await db.books.get(f.bookId);
            if (linkedBook?.coverId && !(await db.covers.get(linkedBook.coverId)))
              await db.covers.put({ id: linkedBook.coverId, blob: d.metadata.cover });
          }
          if (!f) {
            let categoryId: string | undefined;
            if (options.foldersAsCategories) {
              let parentId: string | null = null;
              let path = '';
              for (const name of d.input.path.split('/').slice(0, -1)) {
                path += `/${name}`;
                let id: string | undefined =
                  pathCategories.get(path) || categoryLookup.get(JSON.stringify([parentId, name]));
                if (!id) {
                  const category: Category = {
                    ...entity(),
                    name,
                    parentId,
                    color: '#476c85',
                    icon: 'Folder',
                    order: allCategories.length,
                  };
                  await db.categories.add(category);
                  allCategories.push(category);
                  id = category.id;
                  categoryLookup.set(JSON.stringify([parentId, name]), id);
                }
                pathCategories.set(path, id);
                parentId = id;
                categoryId = id;
              }
            }
            let book: Book | undefined = d.bookId ? await db.books.get(d.bookId) : undefined;
            if (d.bookId && !book) throw new Error('所选书籍已不存在');
            if (book?.deletedAt) throw new Error('所选书籍位于回收站，请先恢复');
            if (!book) {
              book = {
                ...newBook(d.metadata.title || d.input.file.name),
                authors: d.metadata.authors || [],
                publisher: d.metadata.publisher || '',
                isbn13: d.metadata.isbn?.length === 13 ? d.metadata.isbn : '',
                isbn10: d.metadata.isbn?.length === 10 ? d.metadata.isbn : '',
                language: d.metadata.language || '',
                publishedAt: d.metadata.publishedAt || '',
                description: d.metadata.description || '',
                categoryIds: categoryId ? [categoryId] : [],
                primaryCategoryId: categoryId,
              };
              if (d.metadata.cover) {
                book.coverId = crypto.randomUUID();
                await db.covers.add({ id: book.coverId, blob: d.metadata.cover });
              }
              await db.books.add(book);
            }
            let edition = d.editionId ? await db.editions.get(d.editionId) : undefined;
            if (edition && edition.bookId !== book.id) throw new Error('版本与书籍不匹配');
            if (!edition) {
              edition = {
                ...entity(),
                bookId: book.id,
                name: d.editionName,
                language: d.metadata.language || '',
                publisher: d.metadata.publisher || '',
                isbn: d.metadata.isbn || '',
                translators: [],
                publishedAt: d.metadata.publishedAt || '',
              };
              await db.editions.add(edition);
            }
            f = {
              ...entity(),
              bookId: book.id,
              editionId: edition.id,
              filename: d.input.file.name,
              format: d.input.file.name.split('.').pop()!.toUpperCase(),
              size: d.input.file.size,
              sha256: d.sha256,
              mime: d.input.file.type,
              pages: d.metadata.pages,
              fileModifiedAt: d.input.file.lastModified,
              fileCreatedAt: d.metadata.fileCreatedAt,
              importedAt: Date.now(),
              quality: '',
              scanned: false,
              hasText: d.metadata.hasText,
              hasOutline: d.metadata.hasOutline,
              annotated: false,
              status: 'available',
            };
            await db.files.add(f);
            hashMap.set(d.sha256, f);
          }
          const existing = (
            await db.locations
              .where('[ownerDeviceId+relativePath]')
              .equals([options.deviceId, d.input.path])
              .toArray()
          ).find((l) => !l.deletedAt && l.rootId === options.rootId && l.fileId === f!.id);
          const location = {
            ...(existing || newLocation(f.id)),
            fileId: f.id,
            name: d.input.file.name,
            type: 'local' as const,
            provider: '本地文件',
            ownerDeviceId: options.deviceId,
            relativePath: d.input.path,
            rootId: options.rootId,
            status: 'available' as const,
            checkedAt: Date.now(),
          };
          await db.locations.put(location);
          if (d.input.handle) await db.bindings.put({ id: location.id, handle: d.input.handle });
          runtime.push({ id: location.id, file: d.input.file });
          // Retain changed historical fingerprints as missing locations, never delete a file.
          for (const old of await db.locations
            .where('[ownerDeviceId+relativePath]')
            .equals([options.deviceId, d.input.path])
            .toArray())
            if (!old.deletedAt && old.rootId === options.rootId && old.fileId !== f.id)
              await db.locations.update(old.id, { status: 'missing', checkedAt: Date.now() });
          const cache: ScanCache = {
            id: d.cacheId,
            deviceId: options.deviceId,
            rootId: options.rootId,
            path: d.input.path,
            size: d.input.file.size,
            modifiedAt: d.input.file.lastModified,
            sha256: d.sha256,
          };
          await db.scanCache.put(cache);
          onProgress?.(++processed, selected.length);
        }
        await db.devices.update(options.deviceId, { lastScanAt: Date.now() });
        await audit('导入本地书库', 'device', options.deviceId, undefined, {
          files: selected.length,
          rootId: options.rootId,
        });
      },
    );
    for (const item of runtime) runtimeFiles.set(item.id, item.file);
    this.progress.phase = 'idle';
    return selected.length;
  }
}
