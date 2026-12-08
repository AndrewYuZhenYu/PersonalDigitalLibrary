import { defineStore } from 'pinia';
import { ref, shallowRef, computed } from 'vue';
import { liveQuery } from 'dexie';
import { db } from '../database/db';
import type {
  Book,
  Edition,
  LibraryFile,
  Location,
  Category,
  Device,
  ReadingList,
} from '../models/types';
import { entity, deviceId } from '../utils/core';
import { statistics } from '../services/statistics';
import { categoryIndex } from '../services/categories';
export const useLibrary = defineStore('library', () => {
  const books = shallowRef<Book[]>([]),
    editions = shallowRef<Edition[]>([]),
    files = shallowRef<LibraryFile[]>([]),
    locations = shallowRef<Location[]>([]),
    categories = shallowRef<Category[]>([]),
    devices = shallowRef<Device[]>([]),
    readingLists = shallowRef<ReadingList[]>([]);
  const ready = ref(false),
    error = ref(''),
    version = ref(0);
  const stats = computed(() =>
    statistics(
      books.value,
      editions.value,
      files.value,
      locations.value,
      categories.value,
      devices.value,
    ),
  );
  const categoryTree = computed(() => categoryIndex(categories.value, books.value));
  async function init() {
    try {
      if (!(await db.devices.get(deviceId())))
        await db.devices.add({
          ...entity(),
          id: deviceId(),
          name: '此设备',
          type: '电脑',
          notes: '',
        });
      liveQuery(async () => {
        // Catalog projection deliberately excludes large descriptions, notes and all cover blobs.
        const rows: Book[] = [];
        await db.books.each((b) => {
          rows.push({ ...b, description: '', notes: '' });
        });
        return {
          books: rows,
          editions: await db.editions.toArray(),
          files: await db.files.toArray(),
          locations: await db.locations.toArray(),
          categories: await db.categories.toArray(),
          devices: await db.devices.toArray(),
          readingLists: await db.readingLists.toArray(),
        };
      }).subscribe({
        next: (data) => {
          books.value = data.books;
          editions.value = data.editions;
          files.value = data.files;
          locations.value = data.locations;
          categories.value = data.categories;
          devices.value = data.devices;
          readingLists.value = data.readingLists;
          ready.value = true;
          version.value++;
        },
        error: (e) => {
          error.value = String(e);
          ready.value = true;
        },
      });
    } catch (e) {
      error.value = String(e);
      ready.value = true;
    }
  }
  return {
    books,
    editions,
    files,
    locations,
    categories,
    devices,
    readingLists,
    ready,
    error,
    stats,
    categoryTree,
    version,
    init,
  };
});
