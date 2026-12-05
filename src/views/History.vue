<script setup lang="ts">
import { ref, watch, onMounted } from 'vue';
import { db } from '../database/db';
import type { Change } from '../models/types';
import { useLibrary } from '../stores/library';
import { useUI } from '../stores/ui';
import { date } from '../utils/core';
import Icon from '../components/common/Icon.vue';
import EmptyState from '../components/common/EmptyState.vue';
const store = useLibrary(),
  ui = useUI(),
  items = ref<Change[]>([]),
  query = ref(''),
  action = ref(''),
  from = ref(''),
  page = ref(1),
  more = ref(false);
async function load() {
  const result = await db.changes
    .orderBy('createdAt')
    .reverse()
    .filter(
      (h) =>
        (!query.value || h.entityId.includes(query.value)) &&
        (!action.value || h.action.includes(action.value)) &&
        (!from.value || h.createdAt >= new Date(from.value).getTime()),
    )
    .offset((page.value - 1) * 50)
    .limit(51)
    .toArray();
  more.value = result.length > 50;
  items.value = result.slice(0, 50);
}
onMounted(() => ui.run(load));
watch([query, action, from], () => {
  page.value = 1;
  ui.run(load);
});
watch([page, () => store.version], () => ui.run(load));
</script>
<template>
  <div class="page-heading">
    <div>
      <div class="eyebrow">THE STORY OF YOUR LIBRARY</div>
      <h1>变更记录</h1>
      <p>记录重要编辑、导入和整理，保留知识体系的生长轨迹。</p>
    </div>
  </div>
  <div class="filter-bar">
    <input v-model="query" aria-label="按对象 ID 筛选" placeholder="对象 ID" /><input
      v-model="action"
      aria-label="按操作类型筛选"
      placeholder="操作类型，如：添加、编辑、导入"
    /><input v-model="from" type="date" aria-label="起始时间" />
  </div>
  <div class="panel">
    <div v-for="h in items" :key="h.id" class="history-row">
      <Icon name="History" />
      <div class="grow">
        <strong>{{ h.action }}</strong>
        <p class="muted small">{{ date(h.createdAt) }} · {{ h.entityType }} · {{ h.entityId }}</p>
        <p class="muted small">操作设备 {{ h.deviceId }}</p>
        <details>
          <summary>修改前后内容</summary>
          <pre>{{ JSON.stringify({ before: h.before, after: h.after }, null, 2) }}</pre>
        </details>
      </div>
    </div>
    <EmptyState v-if="!items.length" icon="History" title="暂无匹配的变更记录" />
    <div class="pagination">
      <button class="button" :disabled="page === 1" @click="page--">上一页</button
      ><span>第 {{ page }} 页</span
      ><button class="button" :disabled="!more" @click="page++">下一页</button>
    </div>
  </div>
</template>
