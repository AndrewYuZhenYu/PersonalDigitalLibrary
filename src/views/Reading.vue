<script setup lang="ts">
import { ref, computed } from 'vue';
import { useLibrary } from '../stores/library';
import { useUI } from '../stores/ui';
import { db } from '../database/db';
import { entity } from '../utils/core';
import type { ReadingList } from '../models/types';
import { readLabels } from '../models/types';
import { saveReadingList } from '../services/library';
import Icon from '../components/common/Icon.vue';
import BookCover from '../components/books/BookCover.vue';
import EmptyState from '../components/common/EmptyState.vue';
import Modal from '../components/common/Modal.vue';
const store = useLibrary(),
  ui = useUI(),
  filter = ref('reading'),
  editing = ref<ReadingList>(),
  query = ref(''),
  limit = ref(24);
const books = computed(() =>
  store.books
    .filter(
      (b) =>
        !b.deletedAt && (filter.value === 'recent' ? !!b.lastReadAt : b.status === filter.value),
    )
    .sort((a, b) => (b.lastReadAt || b.updatedAt) - (a.lastReadAt || a.updatedAt)),
);
const candidates = computed(() =>
  store.books
    .filter((b) => !b.deletedAt && (!query.value || b.title.includes(query.value)))
    .slice(0, 50),
);
async function save() {
  if (editing.value) {
    await saveReadingList(editing.value);
    editing.value = undefined;
    ui.notify('书单已保存');
  }
}
async function remove(id: string) {
  if (await ui.confirm('删除书单', '仅删除书单，馆藏书籍保持不变。'))
    await db.readingLists.delete(id);
}
</script>
<template>
  <div class="page-heading">
    <div>
      <div class="eyebrow">A LIFE OF READING</div>
      <h1>阅读与书单</h1>
      <p>阅读的意义，在于与每一本书相遇。</p>
    </div>
    <button
      class="button primary"
      @click="
        editing = { ...entity(), name: '', bookIds: [] };
        query = '';
      "
    >
      <Icon name="Plus" />创建书单
    </button>
  </div>
  <div class="tabs reading-tabs">
    <button :class="{ active: filter === 'recent' }" @click="filter = 'recent'">最近阅读</button
    ><button
      v-for="(label, key) in readLabels"
      :key="key"
      :class="{ active: filter === key }"
      @click="filter = key"
    >
      {{ label }}
      <small>{{ store.books.filter((b) => !b.deletedAt && b.status === key).length }}</small>
    </button>
  </div>
  <div v-if="books.length" class="reading-grid">
    <div v-for="b in books.slice(0, limit)" :key="b.id" class="panel reading-card">
      <button class="mini-cover-button" @click="ui.detailId = b.id"><BookCover :book="b" /></button>
      <div class="grow">
        <h3>{{ b.title }}</h3>
        <p class="muted small">{{ b.authors.join('、') || '作者待登记' }}</p>
        <div class="progress-track"><div :style="{ width: b.progress + '%' }" /></div>
        <span class="muted small">已读 {{ b.progress }}% · 当前第 {{ b.currentPage }} 页</span>
        <div class="button-row">
          <button class="text-button" @click="ui.detailId = b.id">
            查看书籍<Icon name="ArrowRight" :size="14" /></button
          ><button class="text-button" @click="ui.editorId = b.id">更新进度 / 笔记</button>
        </div>
      </div>
    </div>
  </div>
  <EmptyState
    v-else
    icon="BookMarked"
    title="在这里，记录你的阅读旅程"
    description="在书籍详情中更新阅读状态、页码、进度和阅读笔记。"
  /><button v-if="books.length > limit" class="button" @click="limit += 24">加载更多</button>
  <div class="section-heading space-top">
    <h2>我的书单<span class="section-en">READING LISTS</span></h2>
    <span class="muted small">独立于分类，同一本书可加入多个书单</span>
  </div>
  <div class="device-grid">
    <section
      v-for="list in store.readingLists.filter((l) => !l.deletedAt)"
      :key="list.id"
      class="panel"
    >
      <div class="section-heading">
        <Icon name="BookMarked" />
        <div class="button-row">
          <button
            class="icon-button"
            aria-label="编辑书单"
            @click="
              editing = JSON.parse(JSON.stringify(list));
              query = '';
            "
          >
            <Icon name="Pencil" :size="16" /></button
          ><button class="icon-button" aria-label="删除书单" @click="ui.run(() => remove(list.id))">
            <Icon name="Trash2" :size="16" />
          </button>
        </div>
      </div>
      <h3>{{ list.name }}</h3>
      <p class="muted small">
        {{
          list.bookIds.filter((id) => store.books.some((b) => !b.deletedAt && b.id === id)).length
        }}
        本馆藏
      </p>
      <RouterLink class="text-button" :to="{ path: '/library', query: { list: list.id } }"
        >查看书单 <Icon name="ArrowRight" :size="14"
      /></RouterLink>
    </section>
  </div>
  <Modal v-if="editing" title="编辑书单" @close="editing = undefined"
    ><form id="list-form" class="form-stack" @submit.prevent="ui.run(save)">
      <label>书单名称<input v-model="editing.name" required autofocus /></label
      ><label>搜索并选择馆藏<input v-model="query" placeholder="输入书名筛选" /></label>
      <p class="muted small">已选择 {{ editing.bookIds.length }} 本 · 每次显示前 50 个匹配结果</p>
      <div class="book-picker">
        <label v-for="b in candidates" :key="b.id" class="checkbox-label"
          ><input v-model="editing.bookIds" type="checkbox" :value="b.id" />{{ b.title }}</label
        >
      </div>
    </form>
    <template #footer
      ><button class="button primary" form="list-form" type="submit">保存书单</button></template
    ></Modal
  >
</template>
