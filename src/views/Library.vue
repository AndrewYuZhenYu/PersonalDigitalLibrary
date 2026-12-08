<script setup lang="ts">
import { computed, ref, watch, onBeforeUnmount } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useLibrary } from '../stores/library';
import { useUI } from '../stores/ui';
import type { Book, ReadStatus } from '../models/types';
import { readLabels } from '../models/types';
import { db } from '../database/db';
import { batchEdit, batchClassify, trashBook } from '../services/library';
import { exportCatalogue } from '../services/export';
import { formatBytes, splitTerms } from '../utils/core';
import Icon from '../components/common/Icon.vue';
import EmptyState from '../components/common/EmptyState.vue';
import VirtualWindow from '../components/common/VirtualWindow.vue';
import BookCover from '../components/books/BookCover.vue';
import Highlight from '../components/common/Highlight.vue';
import Modal from '../components/common/Modal.vue';
import CategoryCascade from '../components/categories/CategoryCascade.vue';
const browserStorage = localStorage,
  viewportWidth = window.innerWidth,
  viewportHeight = window.innerHeight;
const store = useLibrary(),
  ui = useUI(),
  route = useRoute(),
  router = useRouter();
const selected = ref(new Set<string>()),
  lastIndex = ref(-1),
  status = ref(''),
  format = ref(''),
  language = ref(''),
  rating = ref(0),
  tag = ref(''),
  direction = ref(-1),
  showFilters = ref(false),
  showColumns = ref(false),
  batch = ref(false),
  batchCategory = ref(''),
  batchCategoryMode = ref<'none' | 'primary' | 'replace' | 'add' | 'remove' | 'clear' | 'repair'>(
    'none',
  ),
  batchTags = ref(''),
  batchStatus = ref<ReadStatus | ' '>(' '),
  context = ref<{ x: number; y: number; book: Book }>(),
  searching = ref(false),
  resultIds = ref<Set<string> | null>(null),
  searchError = ref('');
const history = ref<string[]>(JSON.parse(localStorage.getItem('pdl-search-history') || '[]'));
const categoryFilter = computed({
  get: () => String(route.query.category || ''),
  set: (value: string) => {
    void router.replace({
      path: '/library',
      query: { ...route.query, category: value || undefined },
    });
  },
});
const categoryOptions = computed(() =>
  [...store.categoryTree.byId.values()]
    .map((c) => ({ id: c.id, label: store.categoryTree.path(c.id) }))
    .sort((a, b) => a.label.localeCompare(b.label, 'zh-CN-u-co-pinyin')),
);
const tagOptions = computed(() =>
  [...new Set(store.books.filter((b) => !b.deletedAt).flatMap((b) => b.tags))].sort((a, b) =>
    a.localeCompare(b, 'zh-CN-u-co-pinyin'),
  ),
);
let worker: Worker | undefined;
let request = 0;
let timer: ReturnType<typeof setTimeout>;
const columnOptions = [
  { key: 'authors', label: '作者' },
  { key: 'publisher', label: '出版社' },
  { key: 'isbn13', label: 'ISBN' },
  { key: 'category', label: '分类' },
  { key: 'tags', label: '标签' },
  { key: 'language', label: '语言' },
  { key: 'edition', label: '版本' },
  { key: 'formats', label: '格式' },
  { key: 'size', label: '文件大小' },
  { key: 'locations', label: '存储位置' },
  { key: 'linked', label: '下载资源' },
  { key: 'status', label: '阅读状态' },
  { key: 'createdAt', label: '添加时间' },
  { key: 'updatedAt', label: '修改时间' },
  { key: 'rating', label: '评分' },
];
const visibleColumns = ref<string[]>(
  JSON.parse(localStorage.getItem('pdl-columns') || '["authors","formats","size","status"]'),
);
const columnWidths = ref<Record<string, number>>(
  JSON.parse(localStorage.getItem('pdl-column-widths') || '{}'),
);
watch(visibleColumns, (v) => localStorage.setItem('pdl-columns', JSON.stringify(v)), {
  deep: true,
});
watch(columnWidths, (v) => localStorage.setItem('pdl-column-widths', JSON.stringify(v)), {
  deep: true,
});
const columnsStyle = computed(
  () =>
    `38px ${columnWidths.value.title || 300}px ` +
    visibleColumns.value.map((k) => `${columnWidths.value[k] || 150}px`).join(' '),
);
const fileMap = computed(() => {
  const map = new Map<string, typeof store.files>();
  for (const f of store.files)
    if (!f.deletedAt) map.set(f.bookId, [...(map.get(f.bookId) || []), f]);
  return map;
});
const locationMap = computed(() => {
  const map = new Map<string, typeof store.locations>();
  for (const l of store.locations)
    if (!l.deletedAt) map.set(l.fileId, [...(map.get(l.fileId) || []), l]);
  return map;
});
function bookFiles(b: Book) {
  return fileMap.value.get(b.id) || [];
}
function bookLocations(b: Book) {
  return bookFiles(b).flatMap((f) => locationMap.value.get(f.id) || []);
}
function size(b: Book) {
  return bookFiles(b).reduce((n, f) => n + f.size, 0);
}
const filtered = computed(() => {
  let bs = store.books.filter((b) => !b.deletedAt);
  if (route.query.filter === 'recent')
    bs = bs.filter((b) => b.createdAt > Date.now() - 30 * 86400000);
  if (route.query.filter === 'favorite') bs = bs.filter((b) => b.favorite);
  if (categoryFilter.value === '__uncategorized__') {
    bs = bs.filter((b) => !b.categoryIds.length);
  } else if (categoryFilter.value) {
    const ids = new Set(store.categoryTree.descendants(categoryFilter.value));
    bs = bs.filter((b) => b.categoryIds.some((id) => ids.has(id)));
  }
  if (route.query.list) {
    const ids = new Set(store.readingLists.find((l) => l.id === route.query.list)?.bookIds || []);
    bs = bs.filter((b) => ids.has(b.id));
  }
  if (ui.query.trim() && resultIds.value) bs = bs.filter((b) => resultIds.value!.has(b.id));
  if (status.value) bs = bs.filter((b) => b.status === status.value);
  if (format.value) bs = bs.filter((b) => bookFiles(b).some((f) => f.format === format.value));
  if (language.value) bs = bs.filter((b) => b.language === language.value);
  if (rating.value) bs = bs.filter((b) => b.rating >= rating.value);
  if (tag.value === '__untagged__') bs = bs.filter((b) => !b.tags.length);
  else if (tag.value) bs = bs.filter((b) => b.tags.includes(tag.value));
  const sort = ui.prefs.sort;
  const relevance = new Map([...(resultIds.value || [])].map((id, i) => [id, i]));
  return bs.sort((a, b) => {
    if (sort === 'relevance' && ui.query)
      return (relevance.get(a.id) ?? Infinity) - (relevance.get(b.id) ?? Infinity);
    let av: any, bv: any;
    if (sort === 'size') {
      av = size(a);
      bv = size(b);
    } else if (sort === 'links') {
      av = bookLocations(a).filter((l) => l.type === 'remote').length;
      bv = bookLocations(b).filter((l) => l.type === 'remote').length;
    } else if (sort === 'lastAccess') {
      av = Math.max(0, ...bookLocations(a).map((l) => l.accessedAt || 0));
      bv = Math.max(0, ...bookLocations(b).map((l) => l.accessedAt || 0));
    } else if (sort === 'authors') {
      av = a.authors.join('');
      bv = b.authors.join('');
    } else {
      av = a[(sort === 'relevance' ? 'createdAt' : sort) as keyof Book] || 0;
      bv = b[(sort === 'relevance' ? 'createdAt' : sort) as keyof Book] || 0;
    }
    return (
      direction.value *
      (typeof av === 'string'
        ? av.localeCompare(String(bv), 'zh-CN-u-co-pinyin', { numeric: true })
        : Number(av) - Number(bv))
    );
  });
});
const title = computed(() =>
  ui.query
    ? '搜索结果'
    : route.query.filter === 'favorite'
      ? '我的收藏'
      : route.query.filter === 'recent'
        ? '最近添加'
        : categoryFilter.value === '__uncategorized__'
          ? '待分类'
          : route.query.category
            ? store.categories.find((c) => c.id === route.query.category)?.name || '分类馆藏'
            : route.query.list
              ? store.readingLists.find((l) => l.id === route.query.list)?.name || '我的书单'
              : '全部书籍',
);
const groupRows = computed(() => {
  const groups = new Map<string, { label: string; books: Book[] }>();
  for (const b of filtered.value) {
    const primary =
      b.primaryCategoryId || (b.categoryIds.length === 1 ? b.categoryIds[0] : undefined);
    const root = primary ? store.categoryTree.root(primary) : undefined;
    const key = root?.id || '__uncategorized__';
    const group = groups.get(key) || { label: root?.name || '待分类', books: [] };
    group.books.push(b);
    groups.set(key, group);
  }
  return [...groups].flatMap(([, group]) => [
    { group: group.label, count: group.books.length, book: undefined as Book | undefined },
    ...group.books.map((book) => ({ group: '', count: 0, book })),
  ]);
});
function workerInit() {
  if (!worker) {
    worker = new Worker(new URL('../workers/search.worker.ts', import.meta.url), {
      type: 'module',
    });
    worker.onmessage = ({ data }) => {
      if (data.id !== request) return;
      if (data.stale) {
        schedule();
        return;
      }
      searching.value = false;
      if (data.error) {
        searchError.value = data.error;
        ui.notify(data.error, true);
      } else {
        resultIds.value = new Set(data.ids);
        searchError.value = '';
      }
    };
    worker.onerror = (e) => {
      searching.value = false;
      searchError.value = e.message;
    };
  }
  return worker;
}
function schedule() {
  clearTimeout(timer);
  if (!ui.query.trim()) {
    resultIds.value = null;
    searching.value = false;
    request++;
    return;
  }
  searching.value = true;
  timer = setTimeout(() => {
    const q = ui.query.trim();
    history.value = [q, ...history.value.filter((x) => x !== q)].slice(0, 10);
    localStorage.setItem('pdl-search-history', JSON.stringify(history.value));
    workerInit().postMessage({ query: q, id: ++request });
  }, 200);
}
watch(
  () => ui.query,
  () => {
    if (ui.query.trim()) ui.prefs.sort = 'relevance';
    schedule();
  },
  { immediate: true },
);
watch(
  () => store.version,
  () => {
    worker?.postMessage({ type: 'invalidate' });
    if (ui.query) schedule();
  },
);
onBeforeUnmount(() => {
  clearTimeout(timer);
  worker?.terminate();
});
function choose(b: Book, index: number, event: MouseEvent) {
  const set = new Set(selected.value);
  if (event.shiftKey && lastIndex.value >= 0) {
    for (const item of filtered.value.slice(
      Math.min(index, lastIndex.value),
      Math.max(index, lastIndex.value) + 1,
    ))
      set.add(item.id);
  } else if (set.has(b.id)) set.delete(b.id);
  else set.add(b.id);
  selected.value = set;
  lastIndex.value = index;
}
function selectAll() {
  selected.value =
    selected.value.size === filtered.value.length
      ? new Set()
      : new Set(filtered.value.map((b) => b.id));
}
async function favorite(b: Book) {
  await batchEdit([b.id], { favorite: !b.favorite });
}
async function batchSubmit() {
  const patch: Partial<Book> = {};
  if (batchStatus.value !== ' ') patch.status = batchStatus.value;
  if (batchTags.value) patch.tags = splitTerms(batchTags.value);
  let skipped = 0;
  if (batchCategoryMode.value !== 'none')
    skipped = (
      await batchClassify([...selected.value], batchCategoryMode.value, batchCategory.value)
    ).skipped;
  if (Object.keys(patch).length) await batchEdit([...selected.value], patch);
  batch.value = false;
  ui.notify(skipped ? `批量修改已保存，${skipped} 本未满足分类操作条件` : '批量修改已保存');
}
async function removeSelected() {
  if (
    await ui.confirm(
      '批量移入回收站',
      `将移入 ${selected.value.size} 本书及其关联记录，原文件保持原样。`,
    )
  ) {
    for (const id of selected.value) await trashBook(id);
    selected.value = new Set();
    ui.notify('所选书籍已移入回收站');
  }
}
function cell(b: Book, key: string) {
  switch (key) {
    case 'authors':
      return b.authors.join('、') || '—';
    case 'formats':
      return [...new Set(bookFiles(b).map((f) => f.format))].join(' / ') || '—';
    case 'size':
      return formatBytes(size(b));
    case 'category':
      return b.primaryCategoryId
        ? `主：${store.categoryTree.path(b.primaryCategoryId)}${b.categoryIds
            .filter((id) => id !== b.primaryCategoryId)
            .map((id) => ` · 辅：${store.categoryTree.path(id)}`)
            .join('')}`
        : b.categoryIds.length
          ? `主分类待确认：${b.categoryIds.map((id) => store.categoryTree.path(id)).join('；')}`
          : '待分类';
    case 'tags':
      return b.tags.join('、') || '—';
    case 'edition':
      return store.editions.filter((e) => !e.deletedAt && e.bookId === b.id).length + ' 个版本';
    case 'locations':
      return [...new Set(bookLocations(b).map((l) => l.provider))].join(' / ') || '未登记';
    case 'linked':
      return bookLocations(b).filter((l) => l.type === 'remote').length + ' 个链接';
    case 'status':
      return readLabels[b.status];
    case 'createdAt':
    case 'updatedAt':
      return new Date(b[key]).toLocaleDateString('zh-CN');
    case 'rating':
      return b.rating ? '★'.repeat(b.rating) : '—';
    default:
      return String(b[key as keyof Book] || '—');
  }
}
function resize(e: PointerEvent, key: string) {
  e.preventDefault();
  const start = e.clientX,
    initial = columnWidths.value[key] || (key === 'title' ? 300 : 150);
  const move = (event: PointerEvent) =>
    (columnWidths.value[key] = Math.max(90, initial + event.clientX - start));
  const done = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', done);
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', done, { once: true });
}
</script>
<template>
  <div @click="context = undefined">
    <div class="page-heading">
      <div>
        <div class="eyebrow">THE COLLECTION</div>
        <h1>
          {{ title }}<span class="heading-count">{{ filtered.length.toLocaleString() }}</span>
        </h1>
        <p>悉心整理，随时发现。</p>
      </div>
      <div class="button-row">
        <select
          aria-label="导出馆藏格式"
          class="export-select"
          @change="
            (e) => {
              const v = (e.target as HTMLSelectElement).value;
              if (v)
                ui.run(() =>
                  exportCatalogue(
                    v as any,
                    selected.size ? [...selected] : filtered.map((b) => b.id),
                  ),
                );
              (e.target as HTMLSelectElement).value = '';
            }
          "
        >
          <option value="">导出清单</option>
          <option value="csv">CSV</option>
          <option value="xlsx">XLSX（含资源）</option>
          <option value="txt">TXT</option>
          <option value="md">Markdown</option></select
        ><button class="button" @click="ui.editorId = ''"><Icon name="Plus" />添加书籍</button
        ><button class="button primary" @click="ui.importOpen = true">
          <Icon name="Upload" />导入书库
        </button>
      </div>
    </div>
    <div class="library-toolbar">
      <div class="button-row">
        <button
          class="button"
          :class="{ selected: showFilters }"
          @click="showFilters = !showFilters"
        >
          <Icon name="SlidersHorizontal" :size="16" />筛选</button
        ><span class="muted small">{{
          searching ? '正在检索…' : `共 ${filtered.length} 本馆藏`
        }}</span
        ><button v-if="ui.query" class="text-button" @click="ui.query = ''">清除搜索</button>
      </div>
      <div class="button-row">
        <select v-model="ui.prefs.sort" aria-label="排序字段">
          <option value="relevance">相关度（搜索）</option>
          <option value="createdAt">添加时间</option>
          <option value="title">书名（拼音）</option>
          <option value="authors">作者</option>
          <option value="publishedAt">出版时间</option>
          <option value="updatedAt">修改时间</option>
          <option value="size">文件大小</option>
          <option value="progress">阅读进度</option>
          <option value="rating">评分</option>
          <option value="links">下载链接数量</option>
          <option value="lastAccess">最近访问</option></select
        ><button
          class="icon-button"
          :aria-label="direction === 1 ? '切换降序' : '切换升序'"
          @click="direction *= -1"
        >
          {{ direction === 1 ? '↑' : '↓' }}
        </button>
        <div class="view-switch">
          <button
            v-for="v in [
              { key: 'grid', icon: 'Grid2X2', label: '封面网格' },
              { key: 'list', icon: 'List', label: '详细列表' },
              { key: 'table', icon: 'Table2', label: '紧凑表格' },
              { key: 'group', icon: 'Layers', label: '分类分组' },
            ]"
            :key="v.key"
            :class="{ active: ui.prefs.view === v.key }"
            :aria-label="v.label"
            @click="ui.prefs.view = v.key"
          >
            <Icon :name="v.icon" :size="17" />
          </button>
        </div>
        <button
          v-if="ui.prefs.view === 'table'"
          class="icon-button"
          aria-label="选择显示字段"
          @click="showColumns = !showColumns"
        >
          <Icon name="Settings2" />
        </button>
      </div>
    </div>
    <div v-if="showFilters" class="filter-bar">
      <select v-model="categoryFilter" aria-label="按分类筛选">
        <option value="">全部分类</option>
        <option value="__uncategorized__">待分类</option>
        <option v-for="c in categoryOptions" :key="c.id" :value="c.id">{{ c.label }}</option>
      </select>
      <select v-model="tag" aria-label="按标签筛选">
        <option value="">全部标签</option>
        <option value="__untagged__">无标签</option>
        <option v-for="t in tagOptions" :key="t" :value="t">{{ t }}</option>
      </select>
      <select v-model="status" aria-label="按阅读状态筛选">
        <option value="">全部阅读状态</option>
        <option v-for="(name, key) in readLabels" :key="key" :value="key">
          {{ name }}
        </option></select
      ><select v-model="format" aria-label="按格式筛选">
        <option value="">全部格式</option>
        <option v-for="f in store.stats.formats" :key="f.name">{{ f.name }}</option></select
      ><select v-model="language" aria-label="按语言筛选">
        <option value="">全部语言</option>
        <option
          v-for="l in [...new Set(store.books.map((b) => b.language))].filter(Boolean)"
          :key="l"
        >
          {{ l }}
        </option></select
      ><select v-model.number="rating" aria-label="按评分筛选">
        <option :value="0">全部评分</option>
        <option v-for="n in 5" :key="n" :value="n">{{ n }} 星及以上</option></select
      ><button
        class="text-button"
        @click="
          categoryFilter = '';
          tag = '';
          status = '';
          format = '';
          language = '';
          rating = 0;
        "
      >
        重置
      </button>
    </div>
    <div v-if="showColumns" class="check-grid panel">
      <label v-for="c in columnOptions" :key="c.key" class="checkbox-label"
        ><input v-model="visibleColumns" type="checkbox" :value="c.key" />{{ c.label }}</label
      >
    </div>
    <div v-if="selected.size" class="selection-bar">
      <label class="checkbox-label"
        ><input
          type="checkbox"
          :checked="selected.size === filtered.length"
          @change="selectAll"
        />已选 {{ selected.size }} 本</label
      ><button class="text-button" @click="batch = true">批量编辑</button
      ><button class="text-button" @click="ui.run(removeSelected)">移入回收站</button
      ><button class="text-button" @click="selected = new Set()">取消选择</button>
    </div>
    <div v-if="searchError" class="callout danger">
      搜索失败：{{ searchError }} <button @click="schedule">重试</button>
    </div>
    <EmptyState
      v-if="!filtered.length && !searching"
      :title="
        ui.query
          ? '没有找到相关馆藏'
          : store.stats.books
            ? '当前筛选下没有书籍'
            : '你的私人图书馆，等待第一本书'
      "
      :description="
        ui.query ? '试试其他关键词、作者或 ISBN。' : '导入书籍文件，或手动登记纸面之外的知识。'
      "
      ><button class="button primary" @click="ui.importOpen = true">导入本地书库</button>
      <div v-if="ui.query && history.length" class="search-history">
        <span>最近搜索</span
        ><button v-for="q in history" :key="q" class="tag" @click="ui.query = q">{{ q }}</button
        ><button
          class="text-button"
          @click="
            history = [];
            browserStorage.removeItem('pdl-search-history');
          "
        >
          清除历史
        </button>
      </div></EmptyState
    >
    <div
      v-else
      :class="{ 'table-results': ui.prefs.view === 'table' }"
      :style="{
        '--table-width':
          38 +
          (columnWidths.title || 300) +
          visibleColumns.reduce((n, key) => n + (columnWidths[key] || 150), 0) +
          'px',
      }"
    >
      <div
        v-if="ui.prefs.view === 'table'"
        class="table-header data-row"
        :style="{ gridTemplateColumns: columnsStyle }"
      >
        <span
          ><input
            type="checkbox"
            :checked="!!filtered.length && selected.size === filtered.length"
            aria-label="全选书籍"
            @change="selectAll" /></span
        ><span class="resizable-column">书名<i @pointerdown="(e) => resize(e, 'title')" /></span
        ><span v-for="key in visibleColumns" :key="key" class="resizable-column"
          >{{ columnOptions.find((c) => c.key === key)?.label
          }}<i @pointerdown="(e) => resize(e, key)"
        /></span>
      </div>
      <VirtualWindow
        v-if="ui.prefs.view !== 'group'"
        :key="ui.prefs.view"
        :count="filtered.length"
        :grid="ui.prefs.view === 'grid'"
        :min-width="viewportWidth < 760 ? 160 : ui.prefs.coverSize + 36"
        :row-height="
          ui.prefs.view === 'grid'
            ? ui.prefs.coverSize * 1.25 + 132
            : ui.prefs.view === 'list'
              ? 110
              : 58
        "
        v-slot="{ index }"
        ><article
          v-if="ui.prefs.view === 'grid'"
          class="book-card"
          :style="{ '--cover-height': ui.prefs.coverSize * 1.25 + 'px' }"
          :class="{ selected: selected.has(filtered[index].id) }"
          @contextmenu.prevent="
            context = { x: $event.clientX, y: $event.clientY, book: filtered[index] }
          "
        >
          <div class="cover-wrap">
            <button class="cover-button" @click="ui.detailId = filtered[index].id">
              <BookCover :book="filtered[index]" /></button
            ><button
              class="select-book"
              :class="{ checked: selected.has(filtered[index].id) }"
              aria-label="选择书籍"
              @click="choose(filtered[index], index, $event)"
            >
              <Icon v-if="selected.has(filtered[index].id)" name="Check" :size="14" /></button
            ><button
              class="favorite-button"
              :class="{ favorited: filtered[index].favorite }"
              aria-label="收藏书籍"
              @click="ui.run(() => favorite(filtered[index]))"
            >
              <Icon name="Star" :size="16" />
            </button>
          </div>
          <button
            class="book-title"
            :title="filtered[index].title"
            @click="ui.detailId = filtered[index].id"
          >
            <Highlight :text="filtered[index].title" :query="ui.query" />
          </button>
          <p class="book-author">{{ filtered[index].authors.join('、') || '作者待登记' }}</p>
          <div class="book-card-meta">
            <span>{{ cell(filtered[index], 'formats') }}</span><span>{{
              cell(filtered[index], 'category')
            }}</span>
          </div>
          <div class="book-card-meta">
            <span
              >{{ cell(filtered[index], 'edition') }} ·
              {{ bookLocations(filtered[index]).length }} 处资源</span
            ><span
              :class="{
                'text-success': bookLocations(filtered[index]).some(
                  (l) => l.status === 'available',
                ),
              }"
              >{{
                bookLocations(filtered[index]).some((l) => l.status === 'available')
                  ? '可用'
                  : '未确认'
              }}</span
            >
          </div>
        </article>
        <div
          v-else-if="ui.prefs.view === 'list'"
          class="book-list-row"
          @contextmenu.prevent="
            context = { x: $event.clientX, y: $event.clientY, book: filtered[index] }
          "
        >
          <input
            type="checkbox"
            :checked="selected.has(filtered[index].id)"
            aria-label="选择书籍"
            @click="choose(filtered[index], index, $event)"
          /><button class="mini-cover-button" @click="ui.detailId = filtered[index].id">
            <BookCover :book="filtered[index]" small /></button
          ><button class="grow book-list-title" @click="ui.detailId = filtered[index].id">
            <strong><Highlight :text="filtered[index].title" :query="ui.query" /></strong
            ><span
              >{{ cell(filtered[index], 'authors') }} ·
              {{ filtered[index].publisher || '出版信息待登记' }}</span
            ><small
              >{{ cell(filtered[index], 'category') }} ·
              {{ filtered[index].tags.join(' / ') }}</small
            ></button
          ><span class="badge">{{ cell(filtered[index], 'formats') }}</span
          ><span class="muted small">{{ formatBytes(size(filtered[index])) }}</span
          ><span class="badge">{{ readLabels[filtered[index].status] }}</span
          ><button
            class="icon-button"
            aria-label="收藏"
            @click="ui.run(() => favorite(filtered[index]))"
          >
            <Icon name="Star" />
          </button>
        </div>
        <div
          v-else
          class="data-row"
          :style="{ gridTemplateColumns: columnsStyle }"
          @dblclick="ui.detailId = filtered[index].id"
        >
          <span
            ><input
              type="checkbox"
              :checked="selected.has(filtered[index].id)"
              aria-label="选择书籍"
              @click="choose(filtered[index], index, $event)" /></span
          ><button class="text-left ellipsis" @click="ui.detailId = filtered[index].id">
            <Highlight :text="filtered[index].title" :query="ui.query" /></button
          ><span
            v-for="key in visibleColumns"
            :key="key"
            :title="cell(filtered[index], key)"
            class="ellipsis"
            >{{ cell(filtered[index], key) }}</span
          >
        </div></VirtualWindow
      ><VirtualWindow v-else :count="groupRows.length" :row-height="76" v-slot="{ index }"
        ><div v-if="!groupRows[index].book" class="group-heading">
          <Icon name="Folder" />{{ groupRows[index].group
          }}<span>{{ groupRows[index].count }} 本</span>
        </div>
        <button v-else class="group-book" @click="ui.detailId = groupRows[index].book!.id">
          <Icon name="BookOpen" /><strong>{{ groupRows[index].book!.title }}</strong
          ><span class="muted">{{ groupRows[index].book!.authors.join('、') }}</span
          ><span class="badge">{{ readLabels[groupRows[index].book!.status] }}</span>
        </button></VirtualWindow
      >
    </div>
    <div
      v-if="context"
      class="context-menu"
      :style="{
        left: Math.min(context.x, viewportWidth - 210) + 'px',
        top: Math.min(context.y, viewportHeight - 200) + 'px',
      }"
      @click.stop
    >
      <button
        @click="
          ui.detailId = context.book.id;
          context = undefined;
        "
      >
        查看详情</button
      ><button
        @click="
          ui.editorId = context.book.id;
          context = undefined;
        "
      >
        编辑书籍</button
      ><button
        @click="
          ui.run(() => favorite(context!.book));
          context = undefined;
        "
      >
        切换收藏</button
      ><button
        @click="
          selected = new Set([context.book.id]);
          context = undefined;
          batch = true;
        "
      >
        批量编辑</button
      ><button @click="context = undefined">关闭菜单</button>
    </div>
  </div>
  <Modal v-if="batch" title="批量编辑所选书籍" @close="batch = false"
    ><p class="muted">将修改 {{ selected.size }} 本书。未填写的字段保持原样。</p>
    <form id="batch-form" class="form-stack" @submit.prevent="ui.run(batchSubmit)">
      <label
        >阅读状态<select v-model="batchStatus">
          <option value=" ">保持原样</option>
          <option v-for="(n, k) in readLabels" :key="k" :value="k">{{ n }}</option>
        </select></label
      ><label
        >分类操作<select v-model="batchCategoryMode">
          <option value="none">保持原样</option>
          <option value="primary">设置主分类</option>
          <option value="replace">替换所有分类</option>
          <option value="add">增加辅助分类</option>
          <option value="remove">移除辅助分类</option>
          <option value="clear">清空分类</option>
          <option value="repair">修复缺失主分类（仅单分类）</option>
        </select></label
      >
      <CategoryCascade
        v-if="['primary', 'replace', 'add', 'remove'].includes(batchCategoryMode)"
        :categories="store.categories"
        :model-value="batchCategory"
        label="目标分类"
        @update:model-value="batchCategory = $event || ''"
      />
      <label>替换标签（逗号分隔）<input v-model="batchTags" /></label>
    </form>
    <template #footer
      ><button class="button primary" type="submit" form="batch-form">
        保存批量修改
      </button></template
    ></Modal
  >
</template>
