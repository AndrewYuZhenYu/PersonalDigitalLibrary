import { db } from '../database/db';
import type { DeviceIndex, LibraryFile, Location } from '../models/types';
import { active, entity, safeUrl } from '../utils/core';
import { audit } from './library';
export interface DeviceDiff {
  onlyLeft: LibraryFile[];
  onlyRight: LibraryFile[];
  shared: LibraryFile[];
  renamed: LibraryFile[];
  conflicts: Array<{ left: LibraryFile; right: LibraryFile }>;
}
export function compareDevices(
  files: LibraryFile[],
  locations: Location[],
  left: string,
  right: string,
): DeviceDiff {
  const locs = active(locations).filter((l) => l.type === 'local' && l.status !== 'missing');
  const leftIds = new Set(locs.filter((l) => l.ownerDeviceId === left).map((l) => l.fileId));
  const rightIds = new Set(locs.filter((l) => l.ownerDeviceId === right).map((l) => l.fileId));
  const lf = active(files).filter((f) => leftIds.has(f.id)),
    rf = active(files).filter((f) => rightIds.has(f.id));
  const lh = new Set(lf.map((f) => f.sha256)),
    rh = new Set(rf.map((f) => f.sha256));
  const conflicts: Array<{ left: LibraryFile; right: LibraryFile }> = [];
  const names = new Map<string, LibraryFile[]>();
  for (const f of rf) names.set(f.filename, [...(names.get(f.filename) || []), f]);
  for (const l of lf)
    for (const r of names.get(l.filename) || [])
      if (l.sha256 !== r.sha256) conflicts.push({ left: l, right: r });
  const shared = lf.filter((f) => rh.has(f.sha256));
  return {
    onlyLeft: lf.filter((f) => !rh.has(f.sha256)),
    onlyRight: rf.filter((f) => !lh.has(f.sha256)),
    shared,
    renamed: shared.filter((f) => {
      const lp = new Set(
        locs
          .filter((l) => l.ownerDeviceId === left && l.fileId === f.id)
          .map((l) => l.relativePath),
      );
      return locs.some(
        (l) => l.ownerDeviceId === right && l.fileId === f.id && !lp.has(l.relativePath),
      );
    }),
    conflicts,
  };
}
export async function exportIndex(id: string): Promise<DeviceIndex> {
  const device = await db.devices.get(id);
  if (!device) throw new Error('设备不存在');
  const locations = active(await db.locations.where('ownerDeviceId').equals(id).toArray()).filter(
    (l) => l.type === 'local',
  );
  const files = active(
    (await db.files.bulkGet([...new Set(locations.map((x) => x.fileId))])).filter(
      (x): x is LibraryFile => !!x,
    ),
  );
  const fileIds = new Set(files.map((f) => f.id));
  const books = (await db.books.bulkGet([...new Set(files.map((x) => x.bookId))])).filter(
    Boolean,
  ) as DeviceIndex['books'];
  const editions = (await db.editions.bulkGet([...new Set(files.map((x) => x.editionId))])).filter(
    Boolean,
  ) as DeviceIndex['editions'];
  return {
    kind: 'pdl-device-index',
    schemaVersion: 1,
    exportedAt: Date.now(),
    device,
    books,
    editions,
    files,
    locations: locations.filter((l) => fileIds.has(l.fileId)),
  };
}
export function validateIndex(input: unknown): DeviceIndex {
  const b = input as DeviceIndex;
  if (
    !b ||
    b.kind !== 'pdl-device-index' ||
    b.schemaVersion !== 1 ||
    typeof b.device?.id !== 'string' ||
    typeof b.device.name !== 'string' ||
    !Array.isArray(b.files) ||
    !Array.isArray(b.books) ||
    !Array.isArray(b.editions) ||
    !Array.isArray(b.locations)
  )
    throw new Error('设备索引格式无效');
  const books = new Set(b.books.map((x) => x.id)),
    editions = new Map(b.editions.map((x) => [x.id, x])),
    files = new Set(b.files.map((x) => x.id));
  for (const f of b.files)
    if (
      !/^[a-f0-9]{64}$/.test(f.sha256) ||
      !Number.isSafeInteger(f.size) ||
      f.size < 0 ||
      !books.has(f.bookId) ||
      editions.get(f.editionId)?.bookId !== f.bookId
    )
      throw new Error('设备索引中的文件数据无效');
  for (const l of b.locations) {
    if (!files.has(l.fileId) || l.ownerDeviceId !== b.device.id || l.type !== 'local')
      throw new Error('设备索引中的存储位置无效');
    if (l.url) safeUrl(l.url);
  }
  return b;
}
export async function importIndex(input: unknown) {
  const b = validateIndex(JSON.parse(JSON.stringify(input)));
  await db.transaction(
    'rw',
    [db.books, db.editions, db.files, db.locations, db.devices, db.changes],
    async () => {
      const localFiles = await db.files.toArray();
      const hashMap = new Map(localFiles.map((f) => [f.sha256, f]));
      const ids = new Map<string, string>();
      const bookMap = new Map<string, string>();
      const editionMap = new Map<string, string>();
      for (const f of b.files) {
        const same = hashMap.get(f.sha256);
        if (same) {
          if (same.deletedAt) throw new Error('索引包含回收站中的相同文件，请先恢复相关书籍');
          ids.set(f.id, same.id);
          continue;
        }
        const sourceBook = b.books.find((x) => x.id === f.bookId)!;
        let bookId = bookMap.get(sourceBook.id);
        if (!bookId) {
          const local = await db.books.get(sourceBook.id);
          if (local?.deletedAt) throw new Error('索引书籍位于回收站，请先恢复');
          bookId = sourceBook.id;
          if (!local)
            await db.books.add({
              ...sourceBook,
              id: bookId,
              coverId: undefined,
              categoryIds: [],
              primaryCategoryId: undefined,
            });
          bookMap.set(sourceBook.id, bookId);
        }
        const sourceEdition = b.editions.find((x) => x.id === f.editionId)!;
        let editionId = editionMap.get(sourceEdition.id);
        if (!editionId) {
          const localEdition = await db.editions.get(sourceEdition.id);
          if (localEdition && (localEdition.bookId !== bookId || localEdition.deletedAt))
            throw new Error('版本 ID 冲突或位于回收站');
          editionId = sourceEdition.id;
          if (!localEdition) await db.editions.add({ ...sourceEdition, id: editionId, bookId });
          editionMap.set(sourceEdition.id, editionId);
        }
        const fileId = (await db.files.get(f.id)) ? crypto.randomUUID() : f.id;
        const row = { ...f, id: fileId, bookId, editionId };
        await db.files.add(row);
        hashMap.set(f.sha256, row);
        ids.set(f.id, fileId);
      }
      for (const l of b.locations) {
        const existing = await db.locations.get(l.id);
        if (
          existing &&
          (existing.ownerDeviceId !== b.device.id || existing.fileId !== ids.get(l.fileId))
        )
          throw new Error('设备位置 ID 冲突，请在原设备重新导出');
        await db.locations.put({
          ...l,
          fileId: ids.get(l.fileId)!,
          notes: l.notes || '基于导入索引，非实时连接',
        });
      }
      await db.devices.put({ ...b.device, indexImportedAt: Date.now() });
      await audit('导入设备索引', 'device', b.device.id, undefined, { files: b.files.length });
    },
  );
}
export async function addDevice(name: string, type = '电脑', notes = '') {
  if (!name.trim()) throw new Error('请输入设备名称');
  const d = { ...entity(), name: name.trim(), type, notes };
  await db.devices.add(d);
  return d;
}
