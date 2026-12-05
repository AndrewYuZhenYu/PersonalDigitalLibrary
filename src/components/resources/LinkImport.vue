<script setup lang="ts">
import { ref } from 'vue';
import {
  parseLinkText,
  parseLinkFile,
  matchLinks,
  commitLinks,
  type LinkMatch,
} from '../../services/resources';
import { useUI } from '../../stores/ui';
import Modal from '../common/Modal.vue';
import Icon from '../common/Icon.vue';
const emit = defineEmits<{ close: [] }>(),
  ui = useUI();
const text = ref(''),
  matches = ref<LinkMatch[]>([]),
  busy = ref(false),
  input = ref<HTMLInputElement>(),
  page = ref(1);
async function parse(file?: File) {
  busy.value = true;
  try {
    const rows = file ? await parseLinkFile(file) : parseLinkText(text.value);
    matches.value = await matchLinks(rows);
    page.value = 1;
    if (!matches.value.length) ui.notify('没有可识别的资源记录', true);
  } catch (e) {
    ui.notify(String(e), true);
  } finally {
    busy.value = false;
  }
}
async function submit() {
  busy.value = true;
  try {
    await commitLinks(matches.value);
    ui.notify('所选下载资源已登记，原有资源已保留');
    emit('close');
  } catch (e) {
    ui.notify(String(e), true);
  } finally {
    busy.value = false;
  }
}
</script>
<template>
  <Modal title="批量登记下载链接" wide @close="emit('close')"
    ><p class="muted">支持 JSON、CSV、XLSX、TXT。资源按文件匹配，每个文件可以登记多个链接。</p>
    <div class="callout">
      <strong>CSV 表头</strong><code class="code-block">filename,provider,url,password</code
      ><span class="small"
        >也支持 sha256、fileId、path、ISBN、title + author、remoteFileId。TXT 每行用 Tab
        分隔：文件名、网址、平台、提取码。</span
      >
    </div>
    <textarea v-model="text" rows="6" placeholder="在这里粘贴资源清单…" aria-label="批量链接文本" />
    <div class="button-row">
      <button class="button" @click="input?.click()"><Icon name="Upload" />读取清单文件</button
      ><button class="button primary" :disabled="busy || !text.trim()" @click="parse()">
        {{ busy ? '解析中…' : '解析并匹配' }}
      </button>
    </div>
    <input
      ref="input"
      hidden
      type="file"
      accept=".json,.csv,.xlsx,.txt"
      @change="
        (e) => {
          const f = (e.target as HTMLInputElement).files?.[0];
          if (f) parse(f);
        }
      "
    /><template v-if="matches.length"
      ><div class="section-heading">
        <h3>匹配审核</h3>
        <span class="muted">{{ matches.length }} 条资源 · 不会覆盖已有链接</span>
      </div>
      <div class="table-scroll">
        <table>
          <thead>
            <tr>
              <th>导入</th>
              <th>输入标识</th>
              <th>链接</th>
              <th>匹配文件 / 状态</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(m, i) in matches.slice((page - 1) * 30, page * 30)" :key="i">
              <td>
                <input v-model="m.include" type="checkbox" :disabled="!!m.error || m.duplicate" />
              </td>
              <td>
                {{ m.row.filename || m.row.title || m.row.sha256 || m.row.fileid || m.row.path }}
              </td>
              <td class="break-word">{{ m.row.url || m.row.shareurl }}</td>
              <td>
                <span v-if="m.error" class="text-danger">{{ m.error }}</span><span
                  v-else-if="m.duplicate"
                  class="badge"
                  >已登记相同链接</span
                ><select v-else v-model="m.fileId" aria-label="选择匹配文件">
                  <option value="">
                    {{ m.candidates.length ? '请选择候选文件' : '未找到匹配，不导入' }}
                  </option>
                  <option v-for="f in m.candidates" :key="f.id" :value="f.id">
                    {{ f.filename }} · {{ f.sha256.slice(0, 8) }}
                  </option>
                </select>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <div class="pagination">
        <button class="button" :disabled="page === 1" @click="page--">上一页</button
        ><span>{{ page }} / {{ Math.ceil(matches.length / 30) }}</span
        ><button class="button" :disabled="page * 30 >= matches.length" @click="page++">
          下一页
        </button>
      </div></template
    ><template #footer
      ><button class="button" @click="emit('close')">取消</button
      ><button
        class="button primary"
        :disabled="
          busy || !matches.some((m) => m.include) || matches.some((m) => m.include && !m.fileId)
        "
        @click="submit"
      >
        确认登记 {{ matches.filter((m) => m.include).length }} 条资源
      </button></template
    ></Modal
  >
</template>
