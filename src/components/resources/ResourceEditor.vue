<script setup lang="ts">
import { ref } from 'vue';
import type { Location } from '../../models/types';
import { resourceLabels } from '../../models/types';
import { newLocation, saveLocation } from '../../services/library';
import { useUI } from '../../stores/ui';
import Modal from '../common/Modal.vue';
const props = defineProps<{ fileId: string; location?: Location }>(),
  emit = defineEmits<{ close: [] }>(),
  ui = useUI();
const item = ref<Location>(
  props.location ? JSON.parse(JSON.stringify(props.location)) : newLocation(props.fileId),
);
const expiry = ref(
  item.value.expiresAt ? new Date(item.value.expiresAt).toISOString().slice(0, 10) : '',
);
const busy = ref(false);
async function submit() {
  busy.value = true;
  try {
    item.value.expiresAt = expiry.value
      ? new Date(expiry.value + 'T23:59:59').getTime()
      : undefined;
    if (item.value.status === 'available') item.value.checkedAt = Date.now();
    await saveLocation(item.value);
    ui.notify('资源信息已保存');
    emit('close');
  } catch (e) {
    ui.notify(String(e), true);
  } finally {
    busy.value = false;
  }
}
</script>
<template>
  <Modal :title="location ? '编辑下载资源' : '登记下载资源'" @close="emit('close')"
    ><form id="resource-form" class="form-grid" @submit.prevent="submit">
      <label>资源名称<input v-model="item.name" placeholder="如：备用 EPUB" /></label
      ><label
        >存储平台<input v-model="item.provider" list="provider-options" required /><datalist
          id="provider-options"
        >
          <option
            v-for="p in [
              '蓝奏云',
              '百度网盘',
              '阿里云盘',
              'Google Drive',
              'OneDrive',
              'NAS',
              'Cloudflare R2',
              '自定义',
            ]"
            :key="p"
          >
            {{ p }}
          </option>
        </datalist></label
      ><label class="span-2"
        >下载网址<input v-model="item.url" type="url" placeholder="https://…" /></label
      ><label class="span-2"
        >分享网址<input v-model="item.shareUrl" type="url" placeholder="https://…" /></label
      ><label>提取码<input v-model="item.password" /></label
      ><label
        >链接类型<select v-model="item.linkType">
          <option value="share">分享页面</option>
          <option value="direct">直接下载</option>
        </select></label
      ><label
        >链接状态<select v-model="item.status">
          <option v-for="(name, key) in resourceLabels" :key="key" :value="key">{{ name }}</option>
        </select></label
      ><label>有效期<input v-model="expiry" type="date" /></label
      ><label>远程文件 ID<input v-model="item.remoteFileId" /></label
      ><label>远程对象 Key<input v-model="item.objectKey" /></label
      ><label class="checkbox-label"><input v-model="item.primary" type="checkbox" />主要资源</label
      ><label class="checkbox-label"
        ><input v-model="item.requiresLogin" type="checkbox" />需要登录</label
      ><label class="checkbox-label"
        ><input v-model="item.requiresClient" type="checkbox" />需要安装客户端</label
      ><label class="span-2">备注<textarea v-model="item.notes" rows="2" /></label>
    </form>
    <div class="callout small">
      可用状态由你手动确认。浏览器跨域限制不代表链接失效；本系统不会绕过网盘权限。
    </div>
    <template #footer
      ><button class="button" @click="emit('close')">取消</button
      ><button class="button primary" form="resource-form" type="submit" :disabled="busy">
        保存资源
      </button></template
    ></Modal
  >
</template>
