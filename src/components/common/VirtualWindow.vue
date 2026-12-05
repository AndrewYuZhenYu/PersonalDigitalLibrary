<script setup lang="ts">
import { ref, computed, onMounted, onBeforeUnmount, watch, nextTick } from 'vue';
const props = withDefaults(
  defineProps<{ count: number; rowHeight?: number; minWidth?: number; grid?: boolean }>(),
  { rowHeight: 76, minWidth: 190, grid: false },
);
const el = ref<HTMLElement>();
const height = ref(600),
  width = ref(900),
  top = ref(0);
let observer: ResizeObserver;
const columns = computed(() =>
  props.grid ? Math.max(1, Math.floor(width.value / props.minWidth)) : 1,
);
const rows = computed(() => Math.ceil(props.count / columns.value));
const startRow = computed(() => Math.max(0, Math.floor(top.value / props.rowHeight) - 2));
const endRow = computed(() =>
  Math.min(rows.value, Math.ceil((top.value + height.value) / props.rowHeight) + 2),
);
const indices = computed(() =>
  Array.from(
    {
      length: Math.max(
        0,
        Math.min(props.count, endRow.value * columns.value) - startRow.value * columns.value,
      ),
    },
    (_, i) => startRow.value * columns.value + i,
  ),
);
onMounted(() => {
  observer = new ResizeObserver(([entry]) => {
    height.value = entry.contentRect.height;
    width.value = entry.contentRect.width;
  });
  if (el.value) observer.observe(el.value);
});
onBeforeUnmount(() => observer?.disconnect());
watch(
  () => [props.count, props.grid, props.rowHeight],
  async () => {
    await nextTick();
    if (el.value) {
      el.value.scrollTop = 0;
      top.value = 0;
    }
  },
);
</script>
<template>
  <div ref="el" class="virtual-window" @scroll="top = ($event.target as HTMLElement).scrollTop">
    <div :style="{ height: rows * rowHeight + 'px', position: 'relative' }">
      <div
        class="virtual-items"
        :style="{
          transform: `translateY(${startRow * rowHeight}px)`,
          gridTemplateColumns: `repeat(${columns},minmax(0,1fr))`,
          gridAutoRows: rowHeight + 'px',
        }"
      >
        <div v-for="i in indices" :key="i" class="virtual-cell"><slot :index="i" /></div>
      </div>
    </div>
  </div>
</template>
