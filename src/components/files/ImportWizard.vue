<script setup lang="ts">
import { computed, markRaw, reactive, ref, onBeforeUnmount, onMounted } from 'vue';
import {
  Scanner,
  formats,
  walkDirectory,
  dropInputs,
  type ScanInput,
  type ScanOptions,
  type Draft,
} from '../../services/scanner';
import { db } from '../../database/db';
import { useLibrary } from '../../stores/library';
import { useUI } from '../../stores/ui';
import { deviceId, formatBytes, download } from '../../utils/core';
import Modal from '../common/Modal.vue';
import Icon from '../common/Icon.vue';
const emit = defineEmits<{ close: [] }>();
const store = useLibrary(),
  ui = useUI();
const scanner = markRaw(new Scanner());
const tick = ref(0);
const options = ref<ScanOptions>({
  deviceId: deviceId(),
  rootId: '默认书库',
  force: false,
  foldersAsCategories: true,
  metadata: true,
  ignore: ['.git', 'node_modules', '.DS_Store'],
  formats: [...formats],
});
const ignore = ref('.git, node_modules, .DS_Store'),
  enabledFormats = ref(formats.join(', '));
const filesInput = ref<HTMLInputElement>(),
  folderInput = ref<HTMLInputElement>();
const busy = ref(false),
  collecting = ref(false),
  committed = ref(0);
const progress = computed(() => {
  tick.value;
  return { ...scanner.progress };
});
const drafts = computed(() => {
  tick.value;
  return scanner.drafts.map((draft) => reactive(draft));
});
const reviewPage = ref(1);
const bookSearch = ref('');
const bookLookup = computed(
  () => new Map(store.books.filter((b) => !b.deletedAt).map((b) => [b.id, b])),
);
const availableBooks = computed(() =>
  store.books
    .filter(
      (b) =>
        !b.deletedAt &&
        (!bookSearch.value ||
          [b.title, ...b.authors, b.isbn10, b.isbn13].some((s) =>
            s.toLowerCase().includes(bookSearch.value.toLowerCase()),
          )),
    )
    .slice(0, 80),
);
function bookChoices(d: Draft) {
  return [
    ...new Set([
      d.bookId,
      ...d.candidateBookIds.slice(0, 30),
      ...availableBooks.value.map((b) => b.id),
    ]),
  ]
    .map((id) => bookLookup.value.get(id))
    .filter((b): b is NonNullable<typeof b> => !!b);
}
const shown = computed(() =>
  drafts.value.slice((reviewPage.value - 1) * 30, reviewPage.value * 30),
);
const paused = computed(() => {
  tick.value;
  return scanner.paused;
});
const percent = computed(() =>
  progress.value.totalBytes
    ? Math.floor((progress.value.bytes / progress.value.totalBytes) * 100)
    : 0,
);
const support = 'showDirectoryPicker' in window;
async function scan(inputs: ScanInput[]) {
  busy.value = true;
  committed.value = 0;
  options.value.ignore = ignore.value
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);
  options.value.formats = enabledFormats.value.split(',').map((x) => x.trim().toLowerCase());
  try {
    await scanner.scan(inputs, options.value, () => tick.value++);
  } catch (e) {
    ui.notify(String(e), true);
  } finally {
    busy.value = false;
  }
}
async function directory() {
  collecting.value = true;
  try {
    const h = await (window as any).showDirectoryPicker({ mode: 'read' });
    options.value.rootId = h.name;
    const files = await walkDirectory(h);
    collecting.value = false;
    await scan(files);
  } catch (e) {
    if ((e as Error).name !== 'AbortError') ui.notify(String(e), true);
  } finally {
    collecting.value = false;
  }
}
async function picked(e: Event) {
  const files = Array.from((e.target as HTMLInputElement).files || []);
  if (files[0]?.webkitRelativePath)
    options.value.rootId = files[0].webkitRelativePath.split('/')[0];
  await scan(files.map((file) => ({ file, path: file.webkitRelativePath || file.name })));
  (e.target as HTMLInputElement).value = '';
}
async function dropped(e: DragEvent) {
  if (busy.value || collecting.value) return;
  collecting.value = true;
  try {
    const items = e.dataTransfer?.items;
    const pending = items ? dropInputs(items) : Promise.resolve([]);
    const inputs = await pending;
    collecting.value = false;
    await scan(inputs);
  } catch (e) {
    ui.notify(String(e), true);
  } finally {
    collecting.value = false;
  }
}
async function commit() {
  busy.value = true;
  try {
    committed.value = await scanner.commit(options.value, () => tick.value++);
    ui.notify(`已导入 ${committed.value} 个文件位置`);
    tick.value++;
  } catch (e) {
    ui.notify(String(e), true);
    scanner.progress.phase = 'review';
    tick.value++;
  } finally {
    busy.value = false;
  }
}
function pause() {
  scanner.paused ? scanner.resume() : scanner.pause();
  tick.value++;
}
function cancel() {
  scanner.cancel();
  tick.value++;
}
function changeBook(d: any) {
  d.editionId = '';
}
onMounted(async () => {
  const rules = (await db.settings.get('importRules'))?.value as any;
  if (rules) {
    ignore.value = rules.ignore;
    enabledFormats.value = rules.formats;
    options.value.metadata = rules.metadata;
    options.value.foldersAsCategories = rules.foldersAsCategories;
    options.value.force = rules.force;
  }
});
onBeforeUnmount(() => {
  if (busy.value) scanner.cancel();
});
</script>
<template>
  <Modal title="导入本地书库" wide :closable="!busy && !collecting" @close="emit('close')"
    ><div class="step-indicator">
      <span :class="{ current: progress.phase === 'idle' }">01 选择书库</span><i /><span
        :class="{ current: busy }"
        >02 指纹与元数据</span
      ><i /><span :class="{ current: progress.phase === 'review' }">03 审核导入</span>
    </div>
    <template v-if="!drafts.length && !busy && !committed"
      ><div class="drop-zone" @dragover.prevent @drop.prevent="dropped">
        <div class="empty-icon"><Icon name="Upload" :size="30" /></div>
        <h3>把你的书库，带到这里</h3>
        <p>拖入文件或文件夹，保留原始文件与目录结构</p>
        <div class="button-row">
          <button v-if="support" class="button primary" :disabled="collecting" @click="directory">
            {{ collecting ? '正在遍历目录…' : '选择本地文件夹' }}</button><button
            class="button"
            :disabled="collecting"
            @click="filesInput?.click()"
          >
            选择多个文件</button
          ><button class="button" :disabled="collecting" @click="folderInput?.click()">
            目录导入（兼容模式）
          </button>
        </div>
      </div>
      <div class="form-grid import-options">
        <label
          >所属设备<select v-model="options.deviceId">
            <option
              v-for="d in store.devices.filter((d) => !d.deletedAt)"
              :key="d.id"
              :value="d.id"
            >
              {{ d.name }}
            </option>
          </select></label
        ><label>书库标识（重复扫描保持一致）<input v-model="options.rootId" required /></label
        ><label>忽略路径包含<input v-model="ignore" /></label
        ><label>导入格式（逗号分隔）<input v-model="enabledFormats" /></label
        ><label class="checkbox-label"
          ><input v-model="options.foldersAsCategories" type="checkbox" />按目录结构创建分类</label
        ><label class="checkbox-label"
          ><input v-model="options.metadata" type="checkbox" />提取 PDF / EPUB 元数据和封面</label
        ><label class="checkbox-label span-2"
          ><input
            v-model="options.force"
            type="checkbox"
          />强制完整校验（忽略路径、大小及修改时间缓存）</label
        >
      </div>
      <div class="callout">
        原始文件不会被复制、改名或上传。兼容模式的文件授权仅在当前页面有效；刷新后可重新选择原文件并校验指纹。
      </div></template
    >
    <div v-if="busy || drafts.length" class="scan-progress">
      <div class="section-heading">
        <strong>{{
          progress.phase === 'committing'
            ? '正在提交数据库事务'
            : progress.phase === 'cancelled'
              ? '扫描已取消'
              : busy
                ? paused
                  ? '扫描已暂停'
                  : '正在识别你的馆藏'
                : '扫描完成，请审核'
        }}</strong><span>{{ percent }}%</span>
      </div>
      <div class="progress-track"><div :style="{ width: percent + '%' }" /></div>
      <p class="ellipsis muted small">{{ progress.current }}</p>
      <div class="scan-metrics">
        <span>{{ progress.processed }} / {{ progress.total }} 文件</span
        ><span
          >已处理 {{ formatBytes(progress.bytes) }} / {{ formatBytes(progress.totalBytes) }}</span
        ><span>哈希已读取 {{ formatBytes(progress.readBytes) }}</span
        ><span>{{ progress.duplicates }} 相同内容</span><span>{{ progress.errors }} 读取错误</span
        ><span
          >{{
            formatBytes(progress.readBytes / Math.max(1, (Date.now() - progress.startedAt) / 1000))
          }}/s</span
        >
      </div>
      <div v-if="busy && progress.phase === 'scanning'" class="button-row">
        <button class="button" @click="pause">
          <Icon :name="paused ? 'Play' : 'Pause'" />{{ paused ? '继续' : '暂停' }}</button
        ><button class="button danger" @click="cancel">取消扫描</button>
      </div>
    </div>
    <template v-if="drafts.length && !busy && progress.phase === 'review'"
      ><div class="callout">
        同一指纹自动复用文件实体。仅书名相近的记录需要你选择是否关联已有书籍；默认分别建档。自动识别信息均可在下表修改。
      </div>
      <label class="review-book-search"
        >搜索可关联的已有馆藏<input
          v-model="bookSearch"
          placeholder="输入书名、作者或 ISBN，候选列表最多显示 80 本"
          aria-label="搜索可关联已有书籍"
      /></label>
      <div class="table-scroll">
        <table>
          <thead>
            <tr>
              <th>导入</th>
              <th>文件 / 识别状态</th>
              <th>书名</th>
              <th>书籍及版本归属</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(d, i) in shown" :key="i">
              <td><input v-model="d.include" type="checkbox" :disabled="!!d.error" /></td>
              <td class="file-cell">
                <strong>{{ d.input.file.name }}</strong><small
                  >{{ formatBytes(d.input.file.size) }} ·
                  {{ d.cached ? '缓存指纹' : d.existingFileId ? '相同内容 / 新位置' : '新增文件'
                  }}<span v-if="d.conflict" class="text-danger"> · 同名内容冲突</span></small
                ><small v-if="d.error || d.metadata.warning" class="text-danger">{{
                  d.error || d.metadata.warning
                }}</small
                ><small>{{ d.input.path }}</small>
              </td>
              <td>
                <input
                  v-model="d.metadata.title"
                  :disabled="!!d.existingFileId"
                  aria-label="审核书名"
                /><small class="muted">{{
                  d.metadata.source === 'document' ? '文档元数据（待确认）' : '文件名推断（待确认）'
                }}</small
                ><input
                  v-if="!d.existingFileId"
                  :value="d.metadata.authors?.join(', ')"
                  placeholder="作者（逗号分隔）"
                  aria-label="审核作者"
                  @input="
                    d.metadata.authors = ($event.target as HTMLInputElement).value
                      .split(/[,，]/)
                      .map((s) => s.trim())
                      .filter(Boolean)
                  "
                />
              </td>
              <td>
                <template v-if="!d.existingFileId"
                  ><select v-model="d.bookId" aria-label="关联已有书籍" @change="changeBook(d)">
                    <option value="">新建独立书籍</option>
                    <option v-for="b in bookChoices(d)" :key="b.id" :value="b.id">
                      {{ d.candidateBookIds.includes(b.id) ? '疑似同书 · ' : '' }}{{ b.title }}
                    </option></select
                  ><select v-if="d.bookId" v-model="d.editionId" aria-label="关联已有版本">
                    <option value="">新建版本</option>
                    <option
                      v-for="e in store.editions.filter(
                        (e) => !e.deletedAt && e.bookId === d.bookId,
                      )"
                      :key="e.id"
                      :value="e.id"
                    >
                      {{ e.name }}
                    </option></select
                  ><input
                    v-if="!d.editionId"
                    v-model="d.editionName"
                    aria-label="版本名称"
                    placeholder="版本名称" /></template
                ><span v-else class="badge green">按 SHA-256 复用文件</span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <div class="pagination">
        <button class="button" :disabled="reviewPage === 1" @click="reviewPage--">上一页</button
        ><span>{{ reviewPage }} / {{ Math.max(1, Math.ceil(drafts.length / 30)) }}</span
        ><button class="button" :disabled="reviewPage * 30 >= drafts.length" @click="reviewPage++">
          下一页
        </button>
      </div></template
    >
    <div v-if="committed" class="success-state">
      <Icon name="CheckCircle2" :size="40" />
      <h3>书库已入藏</h3>
      <p>{{ committed }} 个文件位置已保存，原文件保持原样。</p>
    </div>
    <input ref="filesInput" hidden type="file" multiple @change="picked" /><input
      ref="folderInput"
      hidden
      type="file"
      webkitdirectory
      multiple
      @change="picked"
    /><template #footer
      ><button
        v-if="drafts.length"
        class="button"
        @click="
          download(
            JSON.stringify(
              drafts.map((d) => ({
                path: d.input.path,
                sha256: d.sha256,
                error: d.error,
                warning: d.metadata.warning,
                cached: d.cached,
              })),
              null,
              2,
            ),
            '扫描报告.json',
          )
        "
      >
        导出扫描报告</button
      ><button v-if="!busy && !collecting" class="button" @click="emit('close')">关闭</button
      ><button
        v-if="progress.phase === 'review'"
        class="button primary"
        :disabled="busy || !drafts.some((d) => d.include && !d.error)"
        @click="commit"
      >
        确认导入 {{ drafts.filter((d) => d.include && !d.error).length }} 个位置
      </button></template
    ></Modal
  >
</template>
