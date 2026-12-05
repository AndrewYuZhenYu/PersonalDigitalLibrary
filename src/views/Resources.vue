<script setup lang="ts">
import { computed, ref } from 'vue';
import { useLibrary } from '../stores/library';
import { useUI } from '../stores/ui';
import { resourceLabels, type Location } from '../models/types';
import { formatBytes, download } from '../utils/core';
import { csv } from '../services/resources';
import { saveLocation, trashLocation } from '../services/library';
import { openResource } from '../services/storage';
import VirtualWindow from '../components/common/VirtualWindow.vue';
import EmptyState from '../components/common/EmptyState.vue';
import ResourceEditor from '../components/resources/ResourceEditor.vue';
import Icon from '../components/common/Icon.vue';
const store = useLibrary(),
  ui = useUI(),
  filter = ref('all'),
  provider = ref(''),
  format = ref(''),
  min = ref(0),
  query = ref(''),
  fileId = ref(''),
  editing = ref<Location>(),
  selected = ref(new Set<string>()),
  batchStatus = ref('');
const fileMap = computed(
  () => new Map(store.files.filter((f) => !f.deletedAt).map((f) => [f.id, f])),
);
const remote = computed(() =>
  store.locations.filter((l) => !l.deletedAt && l.type === 'remote' && fileMap.value.has(l.fileId)),
);
const missing = computed(() =>
  [...fileMap.value.values()].filter((f) => !remote.value.some((l) => l.fileId === f.id)),
);
const rows = computed(() =>
  remote.value.filter((l) => {
    const f = fileMap.value.get(l.fileId)!;
    const expires = !!l.expiresAt && l.expiresAt < Date.now();
    return (
      (!provider.value || l.provider === provider.value) &&
      (!format.value || f.format === format.value) &&
      f.size >= min.value * 1048576 &&
      (!query.value ||
        [l.name, l.provider, l.url, f.filename].some((s) =>
          s.toLowerCase().includes(query.value.toLowerCase()),
        )) &&
      (filter.value === 'all' ||
        filter.value === 'linked' ||
        (filter.value === 'multiple' &&
          remote.value.filter((x) => x.fileId === l.fileId).length > 1) ||
        (filter.value === 'unverified' && l.status === 'unverified') ||
        (filter.value === 'invalid' && l.status === 'invalid') ||
        (filter.value === 'expiring' && l.expiresAt && l.expiresAt < Date.now() + 30 * 86400000) ||
        (filter.value === 'expired' && expires) ||
        (filter.value === 'duplicates' &&
          remote.value.filter((x) => (x.url || x.shareUrl) === (l.url || l.shareUrl)).length > 1))
    );
  }),
);
function exportRows() {
  const ls = selected.value.size ? rows.value.filter((l) => selected.value.has(l.id)) : rows.value;
  download(
    csv([
      ['fileId', 'filename', 'provider', 'url', 'shareUrl', 'password', 'status'],
      ...ls.map((l) => [
        l.fileId,
        fileMap.value.get(l.fileId)?.filename,
        l.provider,
        l.url,
        l.shareUrl,
        l.password,
        l.status,
      ]),
    ]),
    '下载资源.csv',
    'text/csv',
  );
}
function select(id: string) {
  const s = new Set(selected.value);
  s.has(id) ? s.delete(id) : s.add(id);
  selected.value = s;
}
async function batch() {
  for (const id of selected.value) {
    const l = remote.value.find((l) => l.id === id);
    if (l) await saveLocation({ ...l, status: batchStatus.value as any, checkedAt: Date.now() });
  }
  ui.notify('所选资源状态已更新');
  selected.value = new Set();
}
</script>
<template>
  <div class="page-heading">
    <div>
      <div class="eyebrow">DISTRIBUTED STORAGE</div>
      <h1>资源管理</h1>
      <p>书籍集中管理，文件自由存放。每个文件都可以有多个可靠入口。</p>
    </div>
    <div class="button-row">
      <button class="button" @click="exportRows"><Icon name="Download" />导出资源</button
      ><button class="button primary" @click="ui.linksOpen = true">
        <Icon name="Plus" />批量登记链接
      </button>
    </div>
  </div>
  <div class="stats-grid small-stats">
    <div class="stat-card">
      <span>下载资源</span><strong>{{ remote.length }}</strong>
    </div>
    <div class="stat-card">
      <span>有链接的文件</span><strong>{{ store.stats.linked }}</strong>
    </div>
    <div class="stat-card">
      <span>待补充文件</span><strong>{{ missing.length }}</strong>
    </div>
    <div class="stat-card">
      <span>存储平台</span><strong>{{ store.stats.platforms }}</strong>
    </div>
  </div>
  <div class="filter-bar">
    <select v-model="filter" aria-label="按资源情况筛选">
      <option value="all">全部资源</option>
      <option value="missing">尚无下载链接的文件</option>
      <option value="linked">已有链接</option>
      <option value="multiple">多个备用链接</option>
      <option value="unverified">未验证</option>
      <option value="invalid">已确认失效</option>
      <option value="expired">已过期</option>
      <option value="expiring">30 天内到期 / 已到期</option>
      <option value="duplicates">重复网址</option></select
    ><select v-model="provider" aria-label="按存储平台筛选">
      <option value="">全部平台</option>
      <option v-for="p in [...new Set(remote.map((l) => l.provider))]" :key="p">
        {{ p }}
      </option></select
    ><select v-model="format" aria-label="按资源格式筛选">
      <option value="">全部格式</option>
      <option v-for="f in store.stats.formats" :key="f.name">{{ f.name }}</option></select
    ><select v-model.number="min" aria-label="按资源大小筛选">
      <option :value="0">全部大小</option>
      <option :value="100">≥ 100 MB</option>
      <option :value="1024">≥ 1 GB</option></select
    ><input v-model="query" aria-label="搜索资源" placeholder="搜索资源、文件名、网址" />
  </div>
  <div v-if="selected.size" class="selection-bar">
    <span>已选择 {{ selected.size }} 条资源</span
    ><select v-model="batchStatus" aria-label="批量资源状态">
      <option value="">选择状态</option>
      <option v-for="(name, key) in resourceLabels" :key="key" :value="key">
        {{ name }}
      </option></select
    ><button class="button" :disabled="!batchStatus" @click="ui.run(batch)">批量更新</button
    ><button class="text-button" @click="selected = new Set()">取消选择</button>
  </div>
  <template v-if="filter === 'missing'"
    ><VirtualWindow
      v-if="missing.length"
      :count="missing.length"
      :row-height="76"
      v-slot="{ index }"
      ><div class="resource-row">
        <Icon name="Files" />
        <div class="grow">
          <strong>{{ missing[index].filename }}</strong><small
            >{{ missing[index].format }} · {{ formatBytes(missing[index].size) }}</small
          >
        </div>
        <button
          class="button"
          @click="
            editing = undefined;
            fileId = missing[index].id;
          "
        >
          登记下载资源
        </button>
      </div></VirtualWindow
    ><EmptyState
      v-else
      title="暂无待补充文件"
      description="文件的本地管理不依赖下载链接。" /></template
  ><template v-else
    ><VirtualWindow v-if="rows.length" :count="rows.length" :row-height="100" v-slot="{ index }"
      ><div class="resource-row">
        <input
          type="checkbox"
          :checked="selected.has(rows[index].id)"
          aria-label="选择资源"
          @change="select(rows[index].id)"
        /><Icon name="Cloud" />
        <div class="grow">
          <button
            class="text-button text-left"
            @click="ui.detailId = fileMap.get(rows[index].fileId)?.bookId || null"
          >
            {{ fileMap.get(rows[index].fileId)?.filename }}</button><small
            >{{ rows[index].provider }} · {{ rows[index].name || '未命名资源' }} ·
            {{ resourceLabels[rows[index].status] }}</small
          ><small class="ellipsis">{{ rows[index].url || rows[index].shareUrl }}</small>
        </div>
        <button class="button small-button" @click="ui.run(() => openResource(rows[index]))">
          打开<Icon name="ExternalLink" :size="13" /></button
        ><button
          class="icon-button"
          aria-label="编辑资源"
          @click="
            editing = rows[index];
            fileId = rows[index].fileId;
          "
        >
          <Icon name="Pencil" :size="16" /></button
        ><button
          class="icon-button"
          aria-label="删除资源记录"
          @click="ui.run(() => trashLocation(rows[index].id), '资源已移入回收站')"
        >
          <Icon name="Trash2" :size="16" />
        </button></div></VirtualWindow
    ><EmptyState
      v-else
      icon="Cloud"
      title="资源连接，从这里开始"
      description="手动登记下载或分享链接，也可以批量导入已有清单。"
      ><button class="button" @click="ui.linksOpen = true">批量登记资源</button></EmptyState
    ></template
  ><ResourceEditor v-if="fileId" :file-id="fileId" :location="editing" @close="fileId = ''" />
</template>
