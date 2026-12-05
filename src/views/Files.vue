<script setup lang="ts">
import { computed, ref } from 'vue';
import { useLibrary } from '../stores/library';
import { useUI } from '../stores/ui';
import { formatBytes } from '../utils/core';
import VirtualWindow from '../components/common/VirtualWindow.vue';
import EmptyState from '../components/common/EmptyState.vue';
import Icon from '../components/common/Icon.vue';
const store = useLibrary(),
  ui = useUI(),
  query = ref(''),
  format = ref(''),
  min = ref(0);
const files = computed(() =>
  store.files.filter(
    (f) =>
      !f.deletedAt &&
      (!query.value ||
        [f.filename, f.sha256].some((s) => s.toLowerCase().includes(query.value.toLowerCase()))) &&
      (!format.value || f.format === format.value) &&
      f.size >= min.value * 1048576,
  ),
);
function copies(id: string) {
  return store.locations.filter((l) => !l.deletedAt && l.fileId === id).length;
}
</script>
<template>
  <div class="page-heading">
    <div>
      <div class="eyebrow">FILES & FINGERPRINTS</div>
      <h1>
        文件管理<span class="heading-count">{{ files.length }}</span>
      </h1>
      <p>每一份文件都有唯一的内容身份，与存储位置彼此独立。</p>
    </div>
    <button class="button primary" @click="ui.importOpen = true">
      <Icon name="Upload" />扫描本地书库
    </button>
  </div>
  <div class="stats-grid small-stats">
    <div class="stat-card">
      <span>唯一文件</span><strong>{{ store.stats.files }}</strong>
    </div>
    <div class="stat-card">
      <span>实际副本 / 位置</span><strong>{{ store.stats.copies }}</strong>
    </div>
    <div class="stat-card">
      <span>去重容量</span><strong>{{ formatBytes(store.stats.uniqueBytes) }}</strong>
    </div>
    <div class="stat-card">
      <span>登记容量</span><strong>{{ formatBytes(store.stats.actualBytes) }}</strong>
    </div>
  </div>
  <div class="filter-bar">
    <input v-model="query" aria-label="搜索文件" placeholder="文件名或 SHA-256" /><select
      v-model="format"
      aria-label="筛选文件格式"
    >
      <option value="">全部格式</option>
      <option v-for="f in store.stats.formats" :key="f.name">{{ f.name }}</option></select
    ><select v-model.number="min" aria-label="筛选文件大小">
      <option :value="0">全部大小</option>
      <option v-for="n in [10, 50, 100, 500, 1024]" :key="n" :value="n">≥ {{ n }} MB</option>
    </select>
  </div>
  <div class="table-header file-grid">
    <span>文件名 / 所属书籍</span><span>格式</span><span>容量</span><span>副本</span
    ><span>SHA-256</span>
  </div>
  <VirtualWindow v-if="files.length" :count="files.length" :row-height="76" v-slot="{ index }"
    ><button class="file-grid file-record" @click="ui.detailId = files[index].bookId">
      <span class="ellipsis"
        ><strong>{{ files[index].filename }}</strong
        ><small>{{ store.books.find((b) => b.id === files[index].bookId)?.title }}</small></span
      ><span class="badge">{{ files[index].format }}</span
      ><span>{{ formatBytes(files[index].size) }}</span
      ><span>{{ copies(files[index].id) }}</span
      ><code>{{ files[index].sha256.slice(0, 20) }}…</code>
    </button></VirtualWindow
  ><EmptyState
    v-else
    icon="Files"
    title="没有符合条件的文件"
    description="导入任意支持格式，系统会计算完整 SHA-256 并登记文件。"
  />
</template>
