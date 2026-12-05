<script setup lang="ts">
import { ref, watch, onBeforeUnmount } from 'vue';
import { db } from '../../database/db';
import type { Book } from '../../models/types';
import Icon from '../common/Icon.vue';
const props = defineProps<{ book: Book; small?: boolean }>();
const url = ref('');
let version = 0;
watch(
  () => props.book.coverId,
  async (id) => {
    const token = ++version;
    if (url.value) URL.revokeObjectURL(url.value);
    url.value = '';
    if (id) {
      const cover = await db.covers.get(id);
      if (token === version && cover) url.value = URL.createObjectURL(cover.blob);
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
      ><Icon name="BookOpen" :size="small ? 16 : 24" /><span class="cover-footer"
        >PERSONAL LIBRARY</span
      ></template
    >
  </div>
</template>
