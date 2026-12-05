<script setup lang="ts">
import { computed } from 'vue';
const props = defineProps<{ text: string; query: string }>();
const parts = computed(() => {
  const terms = props.query
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (!terms.length) return [{ text: props.text, match: false }];
  const re = new RegExp(`(${terms.join('|')})`, 'gi');
  return props.text
    .split(re)
    .filter(Boolean)
    .map((text) => ({ text, match: terms.some((t) => new RegExp(`^${t}$`, 'i').test(text)) }));
});
</script>
<template>
  <template v-for="(part, i) in parts" :key="i"
    ><mark v-if="part.match">{{ part.text }}</mark
    ><template v-else>{{ part.text }}</template></template
  >
</template>
