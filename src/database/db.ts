import Dexie, { type Table } from 'dexie';
import type {
  Book,
  Edition,
  LibraryFile,
  Location,
  Category,
  Device,
  ReadingList,
  Change,
  Cover,
  Binding,
  Setting,
  Snapshot,
  ScanCache,
  Ignored,
} from '../models/types';
export class LibraryDB extends Dexie {
  books!: Table<Book>;
  editions!: Table<Edition>;
  files!: Table<LibraryFile>;
  locations!: Table<Location>;
  categories!: Table<Category>;
  devices!: Table<Device>;
  readingLists!: Table<ReadingList>;
  changes!: Table<Change>;
  covers!: Table<Cover>;
  bindings!: Table<Binding>;
  settings!: Table<Setting>;
  snapshots!: Table<Snapshot>;
  scanCache!: Table<ScanCache>;
  ignored!: Table<Ignored>;
  constructor(name = 'personal-digital-library') {
    super(name);
    this.version(1).stores({
      books: 'id,title,updatedAt,createdAt,status,*categoryIds,*tags,isbn13',
      editions: 'id,bookId,isbn',
      files: 'id,bookId,editionId,&sha256,filename,format,size',
      locations: 'id,fileId,ownerDeviceId,type,provider,[ownerDeviceId+relativePath]',
      categories: 'id,parentId,order',
      devices: 'id',
      readingLists: 'id,*bookIds',
      changes: 'id,createdAt,entityId,action',
      covers: 'id',
      bindings: 'id',
      settings: 'key',
      snapshots: 'id,createdAt',
      scanCache: 'id,[deviceId+rootId+path]',
      ignored: 'id',
    });
  }
}
export const db = new LibraryDB();
