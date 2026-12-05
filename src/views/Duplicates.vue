<script setup lang="ts">
import { computed, ref, onMounted } from 'vue';
import { useLibrary } from '../stores/library';
import { useUI } from '../stores/ui';
import { db } from '../database/db';
import { duplicateGroups } from '../services/duplicates';
import { mergeBooks } from '../services/library';
import { formatBytes } from '../utils/core';
import Icon from '../components/common/Icon.vue';
import EmptyState from '../components/common/EmptyState.vue';
const store = useLibrary(),
  ui = useUI();
const tab = ref('copies'),
  ignored = ref(new Set<string>()),
  limit = ref(50);
const groups = computed(() => duplicateGroups(store.books, store.files, store.locations));
const suspected = computed(() =>
  groups.value.books.filter(
    (g) =>
      !ignored.value.has(
        g
          .map((b) => b.id)
          .sort()
          .join('|'),
      ),
  ),
);
const redundant = computed(() =>
  groups.value.copies.reduce((n, g) => n + (g.locations.length - 1) * g.file.size, 0),
);
onMounted(async () => (ignored.value = new Set((await db.ignored.toArray()).map((x) => x.id))));
async function ignore(ids: string[]) {
  const id = ids.sort().join('|');
  await db.ignored.put({ id, createdAt: Date.now() });
  ignored.value = new Set([...ignored.value, id]);
  ui.notify('已标记为非重复');
}
async function merge(sourceId: string, targetId: string) {
  if (
    await ui.confirm(
      '合并书籍记录',
      '所有不同版本、文件和资源位置都会保留并转到目标书籍。来源书籍记录进入回收站。',
    )
  ) {
    await mergeBooks(sourceId, targetId);
    ui.notify('书籍已合并，版本与文件均已保留');
  }
}
</script>
<template>
  <div class="page-heading">
    <div>
      <div class="eyebrow">CONTENT IDENTITY</div>
      <h1>重复检测</h1>
      <p>识别相同内容，保留有价值的备份。所有结果均来自已计算的文件指纹。</p>
    </div>
    <button class="button primary" @click="ui.importOpen = true">
      <Icon name="ScanLine" />重新扫描 / 完整校验
    </button>
  </div>
  <div class="stats-grid small-stats">
    <div class="stat-card">
      <span>多位置文件</span><strong>{{ groups.copies.length }}</strong>
    </div>
    <div class="stat-card">
      <span>同名内容冲突</span><strong>{{ groups.conflicts.length }}</strong>
    </div>
    <div class="stat-card">
      <span>疑似重复书籍</span><strong>{{ suspected.length }}</strong>
    </div>
    <div class="stat-card">
      <span>额外副本登记容量</span><strong>{{ formatBytes(redundant) }}</strong>
    </div>
  </div>
  <div class="callout">
    额外副本可能是有意保留的备份。本系统仅管理记录，不自动删除任何实际文件。重新扫描时勾选“强制完整校验”即可重新读取全部内容。
  </div>
  <div class="tabs">
    <button :class="{ active: tab === 'copies' }" @click="tab = 'copies'">
      相同指纹 / 多设备与平台副本</button
    ><button :class="{ active: tab === 'conflicts' }" @click="tab = 'conflicts'">
      同名内容冲突</button
    ><button :class="{ active: tab === 'books' }" @click="tab = 'books'">疑似同书</button>
  </div>
  <template v-if="tab === 'copies'"
    ><section
      v-for="g in groups.copies.slice(0, limit)"
      :key="g.file.id"
      class="panel duplicate-card"
    >
      <div class="section-heading">
        <h3>{{ g.file.filename }}</h3>
        <span class="badge green">{{ g.locations.length }} 个已合并到同一文件的资源位置</span>
      </div>
      <code class="fingerprint-inline">{{ g.file.sha256 }}</code>
      <div v-for="l in g.locations" :key="l.id" class="resource-row">
        <Icon :name="l.type === 'local' ? 'Monitor' : 'Cloud'" />
        <div class="grow">
          <strong>{{
            l.type === 'local'
              ? store.devices.find((d) => d.id === l.ownerDeviceId)?.name
              : l.provider
          }}</strong><small>{{ l.relativePath || l.url || l.shareUrl }}</small>
        </div>
        <span class="muted small">{{ formatBytes(g.file.size) }}</span>
      </div>
      <button class="text-button" @click="ui.detailId = g.file.bookId">
        管理全部资源 <Icon name="ArrowRight" :size="14" />
      </button>
    </section>
    <EmptyState
      v-if="!groups.copies.length"
      icon="CheckCircle2"
      title="暂未发现多个副本"
      description="导入相同内容时会复用文件实体，同时保留每一个存储位置。" /></template
  ><template v-if="tab === 'conflicts'"
    ><section
      v-for="g in groups.conflicts.slice(0, limit)"
      :key="g[0].filename"
      class="panel duplicate-card"
    >
      <h3>{{ g[0].filename }}</h3>
      <p class="muted small">名称相同，SHA-256 不同。可能是不同版本、批注或扫描件，请人工核对。</p>
      <div v-for="f in g" :key="f.id" class="resource-row">
        <div class="grow">
          <strong>{{ store.books.find((b) => b.id === f.bookId)?.title }}</strong><small
            class="fingerprint-inline"
            >{{ f.sha256 }}</small
          >
        </div>
        <span>{{ formatBytes(f.size) }}</span><button
          class="button small-button"
          @click="ui.detailId = f.bookId"
        >
          查看详情
        </button>
      </div>
    </section>
    <EmptyState
      v-if="!groups.conflicts.length"
      icon="CheckCircle2"
      title="未发现同名内容冲突" /></template
  ><template v-if="tab === 'books'"
    ><section v-for="g in suspected.slice(0, limit)" :key="g[0].id" class="panel duplicate-card">
      <div class="section-heading">
        <h3>{{ g[0].title }}</h3>
        <button class="button small-button" @click="ui.run(() => ignore(g.map((b) => b.id)))">
          标记为非重复
        </button>
      </div>
      <p class="muted small">标准化书名相同，仅供人工审核；不会自动合并。</p>
      <div v-for="(b, i) in g" :key="b.id" class="resource-row">
        <div class="grow">
          <strong>{{ b.title }}</strong><small
            >{{ b.authors.join('、') }} · {{ b.publisher }} ·
            {{ b.isbn13 || b.isbn10 || '无 ISBN' }}</small
          >
        </div>
        <button class="button small-button" @click="ui.detailId = b.id">查看详情</button
        ><button v-if="i" class="button small-button" @click="ui.run(() => merge(b.id, g[0].id))">
          合入第一本
        </button>
      </div>
    </section>
    <EmptyState v-if="!suspected.length" icon="CheckCircle2" title="暂无待审核的疑似同书" /><button
      v-if="ignored.size"
      class="text-button"
      @click="
        ui.run(async () => {
          await db.ignored.clear();
          ignored = new Set();
        }, '已重置忽略结果')
      "
    >
      重新显示已忽略结果
    </button></template
  ><button
    v-if="Math.max(groups.copies.length, groups.conflicts.length, suspected.length) > limit"
    class="button"
    @click="limit += 50"
  >
    加载更多结果
  </button>
</template>
