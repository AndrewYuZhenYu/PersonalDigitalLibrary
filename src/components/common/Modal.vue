<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref } from 'vue';
import Icon from './Icon.vue';
const props = withDefaults(defineProps<{ title: string; wide?: boolean; closable?: boolean }>(), {
  closable: true,
});
const emit = defineEmits<{ close: [] }>();
const dialog = ref<HTMLDialogElement>();
function cancel(e: Event) {
  e.preventDefault();
  if (props.closable) emit('close');
}
onMounted(() => dialog.value?.showModal());
onBeforeUnmount(() => dialog.value?.close());
</script>
<template>
  <Teleport to="body"
    ><dialog
      ref="dialog"
      class="modal"
      :class="{ wide }"
      @cancel="cancel"
      @click="
        (e) => {
          if (e.target === dialog && closable) emit('close');
        }
      "
    >
      <div class="modal-heading">
        <div>
          <span class="eyebrow">PERSONAL DIGITAL LIBRARY</span>
          <h2>{{ title }}</h2>
        </div>
        <button v-if="closable" class="icon-button" aria-label="关闭对话框" @click="emit('close')">
          <Icon name="X" />
        </button>
      </div>
      <div class="modal-content"><slot /></div>
      <div v-if="$slots.footer" class="modal-footer"><slot name="footer" /></div></dialog
  ></Teleport>
</template>
