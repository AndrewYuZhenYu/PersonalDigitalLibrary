<script setup lang="ts">
import { computed, ref } from 'vue';
import { useLibrary } from '../stores/library';
import { useUI } from '../stores/ui';
import { trashBook, purgeBook, trashLocation, trashFile, purgeFile } from '../services/library';
import { db } from '../database/db';
import { date } from '../utils/core';
import EmptyState from '../components/common/EmptyState.vue';
import Icon from '../components/common/Icon.vue';
import VirtualWindow from '../components/common/VirtualWindow.vue';
const store = useLibrary(),
  ui = useUI(),
  tab = ref('books');
const books = computed(() => store.books.filter((b) => !!b.deletedAt));
const files = computed(() =>
  store.files.filter((f) => f.deletedAt && !store.books.find((b) => b.id === f.bookId)?.deletedAt),
);
const locations = computed(() =>
  store.locations.filter(
    (l) => l.deletedAt && !store.files.find((f) => f.id === l.fileId)?.deletedAt,
  ),
);
async function clear() {
  if (
    await ui.confirm(
      '永久删除回收站记录',
      '所有回收站书籍、关联数据库记录及单独删除的资源记录将无法恢复。实际电子书文件不会被删除。',
    )
  ) {
    for (const b of books.value) await purgeBook(b.id);
    for (const f of files.value) await purgeFile(f.id);
    await db.locations.bulkDelete(locations.value.map((l) => l.id));
    ui.notify('回收站已清空');
  }
}
async function restoreAll() {
  for (const b of books.value) await trashBook(b.id, true);
  for (const f of files.value) await trashFile(f.id, true);
  for (const l of locations.value) await trashLocation(l.id, true);
  ui.notify('回收站记录已恢复');
}
</script>
<template>
  <div class="page-heading">
    <div>
      <div class="eyebrow">NOTHING LOST BY ACCIDENT</div>
      <h1>回收站</h1>
      <p>这里保存已删除的管理记录，原始文件不受任何影响。</p>
    </div>
    <div class="button-row">
      <button
        class="button"
        :disabled="!books.length && !locations.length && !files.length"
        @click="ui.run(restoreAll)"
      >
        <Icon name="Undo2" />恢复全部</button
      ><button
        class="button danger"
        :disabled="!books.length && !locations.length && !files.length"
        @click="ui.run(clear)"
      >
        清空回收站
      </button>
    </div>
  </div>
  <div class="tabs">
    <button :class="{ active: tab === 'books' }" @click="tab = 'books'">
      书籍 {{ books.length }}</button
    ><button :class="{ active: tab === 'files' }" @click="tab = 'files'">
      单独移除的文件 {{ files.length }}</button
    ><button :class="{ active: tab === 'resources' }" @click="tab = 'resources'">
      单独移除的资源 {{ locations.length }}
    </button>
  </div>
  <template v-if="tab === 'books'"
    ><VirtualWindow v-if="books.length" :count="books.length" :row-height="86" v-slot="{ index }"
      ><div class="resource-row">
        <Icon name="BookOpen" />
        <div class="grow">
          <strong>{{ books[index].title }}</strong><small
            >删除于 {{ date(books[index].deletedAt) }} · 原分类：{{
              books[index].categoryIds
                .map((id) => store.categories.find((c) => c.id === id)?.name || '已移除分类')
                .join(' / ') || '待分类'
            }}</small
          >
        </div>
        <button
          class="button small-button"
          @click="ui.run(() => trashBook(books[index].id, true), '书籍已恢复')"
        >
          恢复</button
        ><button
          class="button small-button danger"
          @click="
            ui.run(async () => {
              if (await ui.confirm('永久删除记录', '此操作无法撤销，原文件仍然保留。'))
                await purgeBook(books[index].id);
            })
          "
        >
          永久删除
        </button>
      </div></VirtualWindow
    ><EmptyState
      v-else
      icon="Trash2"
      title="回收站是空的"
      description="删除的书籍会暂时保留在这里。" /></template
  ><template v-else-if="tab === 'files'"
    ><VirtualWindow v-if="files.length" :count="files.length" :row-height="86" v-slot="{ index }"
      ><div class="resource-row">
        <Icon name="Files" />
        <div class="grow">
          <strong>{{ files[index].filename }}</strong><small>{{
            date(files[index].deletedAt)
          }}</small>
        </div>
        <button
          class="button"
          @click="ui.run(() => trashFile(files[index].id, true), '文件记录已恢复')"
        >
          恢复</button
        ><button
          class="button danger"
          @click="
            ui.run(async () => {
              if (
                await ui.confirm(
                  '永久删除文件记录',
                  '文件索引与相关位置记录将被删除，原文件仍然保留。',
                )
              )
                await purgeFile(files[index].id);
            })
          "
        >
          永久删除
        </button>
      </div></VirtualWindow
    ><EmptyState v-else title="没有单独移除的文件" /></template
  ><template v-else
    ><VirtualWindow
      v-if="locations.length"
      :count="locations.length"
      :row-height="86"
      v-slot="{ index }"
      ><div class="resource-row">
        <Icon name="Cloud" />
        <div class="grow">
          <strong>{{ locations[index].name || locations[index].provider }}</strong><small
            >{{ locations[index].relativePath || locations[index].url }} ·
            {{ date(locations[index].deletedAt) }}</small
          >
        </div>
        <button
          class="button"
          @click="ui.run(() => trashLocation(locations[index].id, true), '资源已恢复')"
        >
          恢复
        </button>
      </div></VirtualWindow
    ><EmptyState v-else title="没有单独移除的资源记录"
  /></template>
</template>
