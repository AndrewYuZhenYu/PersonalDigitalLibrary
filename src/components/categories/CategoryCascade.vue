<script setup lang="ts">
import { computed } from 'vue';
import type { Category } from '../../models/types';
import { categoryIndex } from '../../services/categories';

const props = defineProps<{ categories: Category[]; modelValue?: string; label?: string }>();
const emit = defineEmits<{ 'update:modelValue': [value: string | undefined] }>();
const index = computed(() => categoryIndex(props.categories));
const levels = computed(() => {
  const path = props.modelValue ? index.value.ancestors(props.modelValue) : [];
  const result: Array<{ parent: string | null; options: Category[]; selected: string }> = [];
  let parent: string | null = null;
  for (let depth = 0; ; depth++) {
    const options = index.value.children.get(parent) || [];
    if (!options.length) break;
    result.push({ parent, options, selected: path[depth]?.id || '' });
    if (!path[depth]) break;
    parent = path[depth].id;
  }
  return result;
});
function choose(depth: number, id: string) {
  const parent = depth ? levels.value[depth - 1].selected : '';
  emit('update:modelValue', id || parent || undefined);
}
</script>

<template>
  <div class="category-cascade">
    <span class="muted small">{{ label || '主分类' }}</span>
    <div v-if="levels.length" class="category-cascade-levels">
      <select
        v-for="(level, depth) in levels"
        :key="level.parent || 'root'"
        :value="level.selected"
        :aria-label="`${label || '主分类'}第 ${depth + 1} 级`"
        @change="choose(depth, ($event.target as HTMLSelectElement).value)"
      >
        <option value="">{{ depth ? '停留在上一级' : '未分类' }}</option>
        <option v-for="category in level.options" :key="category.id" :value="category.id">
          {{ category.name }}
        </option>
      </select>
    </div>
    <p v-else class="muted small">尚无分类，可先到“知识分类”添加。</p>
    <small v-if="modelValue" class="muted">{{ index.path(modelValue) }}</small>
  </div>
</template>
