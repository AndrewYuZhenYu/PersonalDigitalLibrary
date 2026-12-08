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
const children = computed(() => store.categoryTree.children.get(props.category.id) || []);
const count = computed(() => store.categoryTree.count(props.category.id));
</script>
<template>
  <div>
    <div
      class="category-nav"
      :class="{ selected: route.query.category === category.id }"
      :style="{ paddingLeft: 12 + depth * 15 + 'px' }"
    >
      <button
        v-if="children.length"
        class="tree-toggle"
        :aria-label="(expanded ? '收起' : '展开') + category.name"
        @click="expanded = !expanded"
      >
        <Icon :name="expanded ? 'ChevronDown' : 'ChevronRight'" :size="12" /></button
      ><span v-else class="tree-toggle" aria-hidden="true" />
      <RouterLink :to="{ path: '/library', query: { category: category.id } }"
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
