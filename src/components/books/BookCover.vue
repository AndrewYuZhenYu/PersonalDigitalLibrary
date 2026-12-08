<script setup lang="ts">
import { ref, watch, onBeforeUnmount } from 'vue';
import { liveQuery } from 'dexie';
import { db } from '../../database/db';
import type { Book } from '../../models/types';
const props = defineProps<{ book: Book; small?: boolean }>();
const brandIcon = `${import.meta.env.BASE_URL}icons/brand-128.png`;
const url = ref('');
let version = 0;
watch(
  () => props.book.coverId,
  (id, _old, onCleanup) => {
    const token = ++version;
    if (url.value) URL.revokeObjectURL(url.value);
    url.value = '';
    if (id) {
      const subscription = liveQuery(() => db.covers.get(id)).subscribe({
        next: (cover) => {
          if (token !== version) return;
          if (url.value) URL.revokeObjectURL(url.value);
          url.value = cover ? URL.createObjectURL(cover.blob) : '';
        },
      });
      onCleanup(() => subscription.unsubscribe());
    }
  },
  { immediate: true },
);
onBeforeUnmount(() => {
  version++;
  if (url.value) URL.revokeObjectURL(url.value);
});
const colors = ['#c4cdd2', '#d5ccba', '#bdccc5', '#c6c1ce', '#d0c2bd'];
function color() {
  return colors[
    Array.from(props.book.title).reduce((n, c) => n + c.charCodeAt(0), 0) % colors.length
  ];
}
</script>
<template>
  <div class="book-cover" :class="{ small }" :style="{ background: color() }">
    <img v-if="url" :src="url" :alt="book.title + '封面'" loading="lazy" /><template v-else
      ><div class="cover-spine" />
      <span class="cover-series">私人藏书 · KNOWLEDGE SERIES</span><strong>{{ book.title }}</strong
      ><span class="cover-author">{{ book.authors.join(' / ') || '作者待登记' }}</span
      ><img class="cover-mark" :src="brandIcon" alt="" width="24" height="24" loading="lazy" /><span
        class="cover-footer"
        >藏书库 · PERSONAL LIBRARY</span
      ></template
    >
  </div>
</template>
