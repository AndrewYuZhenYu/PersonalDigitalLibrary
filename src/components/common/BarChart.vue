<script setup lang="ts">
import { computed } from 'vue';
import { formatBytes } from '../../utils/core';
const props = defineProps<{ items: Array<{ name: string; value: number }>; bytes?: boolean }>();
const max = computed(() => Math.max(1, ...props.items.map((x) => x.value)));
</script>
<template>
  <div class="bar-chart">
    <div v-for="(item, index) in items" :key="item.name" class="bar-row">
      <span class="bar-label" :title="item.name"
        ><i :style="{ background: ['#547c86', '#c3a365', '#82947c', '#949cb7'][index % 4] }" />{{
          item.name
        }}</span
      >
      <div class="bar-track"><div :style="{ width: `${(item.value / max) * 100}%` }" /></div>
      <strong>{{ bytes ? formatBytes(item.value) : item.value.toLocaleString() }}</strong>
    </div>
    <p v-if="!items.length" class="muted small">导入书籍后显示统计。</p>
  </div>
</template>
