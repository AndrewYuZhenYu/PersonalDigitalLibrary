<script setup lang="ts">
import { computed, ref } from 'vue';
import { useLibrary } from '../../stores/library';
import { useRoute } from 'vue-router';
import type { Category } from '../../models/types';
import Icon from '../common/Icon.vue';
const props = withDefaults(defineProps<{ category: Category; depth?: number; filter?: string }>(), {
  depth: 0,
  filter: '',
});
const store = useLibrary();
const route = useRoute();
const expanded = ref(false);
const children = computed(() =>
  store.categories
    .filter((c) => !c.deletedAt && c.parentId === props.category.id)
    .sort((a, b) => a.order - b.order),
);
const count = computed(
  () => store.books.filter((b) => !b.deletedAt && b.categoryIds.includes(props.category.id)).length,
);
</script>
<template>
  <div>
    <div
      class="category-nav"
      :class="{ selected: route.query.category === category.id }"
      :style="{ paddingLeft: 12 + depth * 15 + 'px' }"
    >
      <button
        class="tree-toggle"
        :aria-label="(expanded ? '收起' : '展开') + category.name"
        @click="expanded = !expanded"
      >
        <Icon
          v-if="children.length"
          :name="expanded ? 'ChevronDown' : 'ChevronRight'"
          :size="12"
        /></button
      ><RouterLink :to="{ path: '/library', query: { category: category.id } }"
        ><Icon :name="expanded ? 'FolderOpen' : 'Folder'" :size="16" /><span>{{
          category.name
        }}</span
        ><small>{{ count }}</small></RouterLink
      >
    </div>
    <div class="tree-children" :class="{ expanded }">
      <div><CategoryNode v-for="c in children" :key="c.id" :category="c" :depth="depth + 1" /></div>
    </div>
  </div>
</template>
