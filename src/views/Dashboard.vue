<script setup lang="ts">
import { computed } from 'vue';
import { useLibrary } from '../stores/library';
import { useUI } from '../stores/ui';
import { useRouter } from 'vue-router';
import { formatBytes, date } from '../utils/core';
import { readLabels } from '../models/types';
import Icon from '../components/common/Icon.vue';
import EmptyState from '../components/common/EmptyState.vue';
import BarChart from '../components/common/BarChart.vue';
import BookCover from '../components/books/BookCover.vue';
const store = useLibrary(),
  ui = useUI(),
  router = useRouter();
const brandIcon = `${import.meta.env.BASE_URL}icons/brand-128.png`;
const recent = computed(() =>
  store.books
    .filter((b) => !b.deletedAt)
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, 5),
);
const coverage = computed(() =>
  store.stats.files ? Math.round((store.stats.linked / store.stats.files) * 100) : 0,
);
function random() {
  const books = store.books.filter((b) => !b.deletedAt);
  if (books.length) ui.detailId = books[Math.floor(Math.random() * books.length)].id;
  else ui.notify('先添加几本书，再来发现你的下一本读物。');
}
</script>
<template>
  <div class="page-heading">
    <div>
      <div class="eyebrow">YOUR KNOWLEDGE, WELL KEPT.</div>
      <h1>书库总览<span class="heading-dot">.</span></h1>
      <p>每一本藏书，都是通往世界的一扇窗。</p>
    </div>
    <button class="button primary" @click="ui.importOpen = true">
      <Icon name="Plus" />导入本地书库
    </button>
  </div>
  <div class="welcome-banner">
    <div>
      <div class="eyebrow">A SPACE FOR YOUR CURIOSITY</div>
      <h2>让知识有序，让思考自由。</h2>
      <p>收藏、整理、连接你的数字文献。<br />从一份本地书库开始，建立属于自己的知识体系。</p>
      <button class="text-button" @click="router.push('/library')">
        走进我的书库 <Icon name="ArrowRight" :size="16" />
      </button>
    </div>
    <div class="hero-art" aria-hidden="true">
      <div class="art-circle" />
      <div class="art-book b1">
        <span>IDEAS<br />THAT<br />MATTER</span><i />
      </div>
      <div class="art-book b2">
        <span>知识<br />与秩序</span><i />
      </div>
      <div class="art-book b3">
        <img :src="brandIcon" alt="" width="37" height="37" /><span>THE<br />COLLECTION</span>
      </div>
      <div class="art-base" />
    </div>
    <div class="banner-note"><span class="status-dot" />本地优先 · 自由掌控</div>
  </div>
  <div class="stats-grid">
    <div class="stat-card">
      <div><span>馆藏书籍</span><Icon name="Library" /></div>
      <strong>{{ store.stats.books.toLocaleString() }}<small>本</small></strong>
      <p>
        {{ store.stats.editions.toLocaleString() }} 个独立版本
        <span class="stat-accent">近 30 天 +{{ store.stats.recent }}</span>
      </p>
    </div>
    <div class="stat-card">
      <div><span>唯一电子书文件</span><Icon name="Files" /></div>
      <strong>{{ store.stats.files.toLocaleString() }}<small>个</small></strong>
      <p>
        {{ store.stats.copies.toLocaleString() }} 个存储位置 ·
        {{ store.stats.duplicateCopies }} 个额外副本
      </p>
    </div>
    <div class="stat-card">
      <div><span>去重后馆藏容量</span><Icon name="HardDrive" /></div>
      <strong>{{ formatBytes(store.stats.uniqueBytes) }}</strong>
      <p>实际登记容量 {{ formatBytes(store.stats.actualBytes) }}</p>
    </div>
    <div class="stat-card">
      <div><span>下载资源覆盖率</span><Icon name="Cloud" /></div>
      <strong>{{ coverage }}<small>%</small></strong>
      <p>
        {{ store.stats.linked }} 已登记
        <span class="muted">/ {{ store.stats.unlinked }} 待补充</span>
      </p>
    </div>
  </div>
  <div class="quick-actions">
    <button @click="ui.editorId = ''">
      <span><Icon name="FilePlus2" /></span><strong>手动添加</strong><small>登记一本新书</small
      ><Icon name="ChevronRight" :size="15" /></button
    ><button @click="ui.linksOpen = true">
      <span><Icon name="Link" /></span><strong>批量登记链接</strong><small>连接你的存储资源</small
      ><Icon name="ChevronRight" :size="15" /></button
    ><button @click="router.push('/duplicates')">
      <span><Icon name="ScanLine" /></span><strong>文件查重</strong><small>按内容指纹识别副本</small
      ><Icon name="ChevronRight" :size="15" /></button
    ><button @click="ui.backupOpen = true">
      <span><Icon name="Download" /></span><strong>备份与恢复</strong
      ><small>为珍贵整理留一份底稿</small><Icon name="ChevronRight" :size="15" />
    </button>
  </div>
  <div class="dashboard-columns">
    <section class="panel recent-panel">
      <div class="section-heading">
        <div>
          <h2>最近入藏 <span class="section-en">RECENTLY ADDED</span></h2>
          <p class="muted small">一点一滴，积累你的知识版图</p>
        </div>
        <RouterLink class="text-button" to="/library?filter=recent"
          >全部书籍<Icon name="ArrowUpRight" :size="15"
        /></RouterLink>
      </div>
      <div v-if="recent.length" class="recent-grid">
        <button v-for="b in recent" :key="b.id" class="recent-book" @click="ui.detailId = b.id">
          <BookCover :book="b" /><strong :title="b.title">{{ b.title }}</strong
          ><span>{{ b.authors.join('、') || '作者待登记' }}</span>
        </button>
      </div>
      <EmptyState
        v-else
        title="你的下一本藏书，从这里开始"
        description="导入本地文件夹，或手动记录一本值得珍藏的书。"
        ><button class="button" @click="ui.importOpen = true">
          <Icon name="Upload" :size="16" />导入第一批藏书
        </button></EmptyState
      >
    </section>
    <section class="panel subject-panel">
      <div class="section-heading">
        <h2>知识版图 <span class="section-en">SUBJECTS</span></h2>
        <RouterLink class="icon-button" aria-label="管理知识分类" to="/categories"
          ><Icon name="ArrowUpRight" :size="17"
        /></RouterLink>
      </div>
      <BarChart :items="store.stats.categories.slice(0, 7)" />
      <div class="panel-bottom">
        <span class="muted small"
          >{{ store.categories.filter((c) => !c.deletedAt).length }} 个分类，连接不同领域</span
        ><RouterLink class="text-button" to="/categories"
          >整理分类<Icon name="ArrowRight" :size="14"
        /></RouterLink>
      </div>
    </section>
  </div>
  <div class="dashboard-columns bottom-charts">
    <section class="panel">
      <div class="section-heading">
        <h2>文件格式</h2>
        <span class="badge">{{ store.stats.formats.length }} 种格式</span>
      </div>
      <BarChart :items="store.stats.formats" />
      <details>
        <summary>按容量查看</summary>
        <BarChart :items="store.stats.formatBytes" bytes />
      </details>
    </section>
    <section class="panel">
      <div class="section-heading">
        <h2>阅读状态</h2>
        <button class="text-button" @click="random">
          <Icon name="Shuffle" :size="15" />随机选一本
        </button>
      </div>
      <BarChart
        :items="
          store.stats.reading.map((x) => ({
            ...x,
            name: readLabels[x.name as keyof typeof readLabels],
          }))
        "
      /><RouterLink class="text-button" to="/reading"
        >继续你的阅读旅程<Icon name="ArrowRight" :size="15"
      /></RouterLink>
    </section>
  </div>
  <details class="panel advanced-statistics">
    <summary>
      更多馆藏与存储统计
      <span class="muted small">文件大小区间 · 存储平台 · 设备容量 · 新增趋势</span>
    </summary>
    <div class="dashboard-columns">
      <div>
        <h3>文件大小区间</h3>
        <table>
          <thead>
            <tr>
              <th>区间</th>
              <th>文件数量</th>
              <th>总容量</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="bin in store.stats.bins" :key="bin.name">
              <td>{{ bin.name }}</td>
              <td>{{ bin.value }}</td>
              <td>{{ formatBytes(bin.bytes) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <div>
        <h3>平台资源分布</h3>
        <BarChart :items="store.stats.platformDistribution" />
        <h3>设备登记容量</h3>
        <BarChart :items="store.stats.deviceBytes" bytes />
        <h3>近 12 个月入藏</h3>
        <BarChart :items="store.stats.monthly" />
        <p class="muted small">
          存储平台 {{ store.stats.platforms }} · 设备 {{ store.stats.devices }} ·
          所有统计均由本地数据库计算。
        </p>
      </div>
    </div>
  </details>
</template>
