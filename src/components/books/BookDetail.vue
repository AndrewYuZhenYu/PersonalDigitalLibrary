<script setup lang="ts">
import { ref, computed, onMounted, watch } from 'vue';
import { db } from '../../database/db';
import { useUI } from '../../stores/ui';
import { useLibrary } from '../../stores/library';
import type { Book, Edition, LibraryFile, Location, Change } from '../../models/types';
import { readLabels, resourceLabels } from '../../models/types';
import { entity, date, formatBytes } from '../../utils/core';
import {
  saveEdition,
  registerRemoteFile,
  trashBook,
  trashLocation,
  saveFileMetadata,
  trashFile,
} from '../../services/library';
import { openResource, rebind } from '../../services/storage';
import { hashFile } from '../../services/hashing';
import Modal from '../common/Modal.vue';
import Icon from '../common/Icon.vue';
import BookCover from './BookCover.vue';
import ResourceEditor from '../resources/ResourceEditor.vue';
const props = defineProps<{ id: string }>(),
  emit = defineEmits<{ close: [] }>(),
  ui = useUI(),
  store = useLibrary();
const book = ref<Book>(),
  history = ref<Change[]>([]),
  tab = ref('overview'),
  linkFile = ref(''),
  editingResource = ref<Location>(),
  newEdition = ref(false),
  edition = ref<Edition>(),
  fileForm = ref(false);
const editingFile = ref<LibraryFile>();
async function saveFile() {
  if (editingFile.value) {
    await saveFileMetadata(editingFile.value);
    editingFile.value = undefined;
    ui.notify('文件信息已保存');
  }
}
const reselect = ref<HTMLInputElement>();
let bindLocation: Location | undefined, bindFile: LibraryFile | undefined;
const remoteFile = ref({
  editionId: '',
  filename: '',
  format: 'PDF',
  size: 0,
  sha256: '',
  quality: '',
});
const editions = computed(() =>
  store.editions.filter((e) => !e.deletedAt && e.bookId === props.id),
);
const files = computed(() => store.files.filter((f) => !f.deletedAt && f.bookId === props.id));
async function load() {
  book.value = await db.books.get(props.id);
  history.value = (await db.changes.where('entityId').equals(props.id).toArray()).sort(
    (a, b) => b.createdAt - a.createdAt,
  );
}
onMounted(load);
watch(() => props.id, load);
watch(() => store.version, load);
function addEdition() {
  edition.value = {
    ...entity(),
    bookId: props.id,
    name: '',
    language: book.value?.language || '',
    publisher: book.value?.publisher || '',
    isbn: '',
    translators: [],
    publishedAt: '',
  };
  newEdition.value = true;
}
async function commitEdition() {
  if (edition.value) await saveEdition(JSON.parse(JSON.stringify(edition.value)));
  newEdition.value = false;
  ui.notify('版本已保存');
}
function addFile() {
  remoteFile.value = {
    editionId: editions.value[0]?.id || '',
    filename: '',
    format: 'PDF',
    size: 0,
    sha256: '',
    quality: '',
  };
  fileForm.value = true;
}
async function commitFile() {
  const r = remoteFile.value;
  await registerRemoteFile({
    ...entity(),
    ...r,
    bookId: props.id,
    mime: '',
    fileModifiedAt: 0,
    importedAt: Date.now(),
    scanned: false,
    annotated: false,
    status: 'registered',
  });
  fileForm.value = false;
  ui.notify('文件已登记');
}
async function open(l: Location, f: LibraryFile) {
  try {
    await openResource(l);
  } catch (e) {
    if (l.type === 'local') {
      bindLocation = l;
      bindFile = f;
      ui.notify('请选择原文件，校验内容指纹后打开');
      reselect.value?.click();
    } else ui.notify(String(e), true);
  }
}
async function selected(e: Event) {
  const f = (e.target as HTMLInputElement).files?.[0];
  if (f && bindLocation && bindFile)
    await ui.run(async () => {
      await rebind(bindLocation!, f, bindFile!, hashFile);
      await openResource(bindLocation!);
    });
  (e.target as HTMLInputElement).value = '';
}
async function remove() {
  if (
    await ui.confirm(
      '移入回收站',
      `「${book.value?.title}」及其关联记录将进入回收站，可随时恢复。原文件不受影响。`,
    )
  ) {
    await ui.run(async () => {
      await trashBook(props.id);
      ui.notify('已移入回收站', false, () => trashBook(props.id, true));
    });
    emit('close');
  }
}
function resourceList(fileId: string) {
  const locations = store.locations.filter((l) => !l.deletedAt && l.fileId === fileId);
  return [
    ...locations.filter((l) => l.type === 'remote'),
    ...locations.filter((l) => l.type === 'local'),
  ];
}
async function copy(value: string) {
  await navigator.clipboard.writeText(value);
  ui.notify('已复制');
}
</script>
<template>
  <Modal title="书籍详情" wide @close="emit('close')"
    ><template v-if="book"
      ><div class="detail-hero">
        <BookCover :book="book" />
        <div>
          <div class="badge">
            {{ book.language || '语言待登记' }} · {{ readLabels[book.status] }}
          </div>
          <h1>{{ book.title }}</h1>
          <p v-if="book.subtitle">{{ book.subtitle }}</p>
          <p class="muted">{{ book.authors.join(' / ') || '作者待登记' }}</p>
          <p class="muted small">
            {{ book.publisher || '出版社待登记' }} · {{ book.publishedAt || '出版日期待登记' }}
          </p>
          <div class="tag-list">
            <span v-for="t in book.tags" :key="t" class="tag">{{ t }}</span>
          </div>
          <div class="button-row">
            <button class="button primary" @click="ui.editorId = book.id">
              <Icon name="Pencil" />编辑书籍</button
            ><button class="button" @click="tab = 'files'">
              <Icon name="Download" />文件与资源 {{ files.length }}
            </button>
          </div>
        </div>
      </div>
      <div class="tabs">
        <button :class="{ active: tab === 'overview' }" @click="tab = 'overview'">书籍信息</button
        ><button :class="{ active: tab === 'files' }" @click="tab = 'files'">版本与文件</button
        ><button :class="{ active: tab === 'history' }" @click="tab = 'history'">变更记录</button>
      </div>
      <div v-if="tab === 'overview'">
        <dl class="metadata-grid">
          <div>
            <dt>ISBN</dt>
            <dd>{{ book.isbn13 || book.isbn10 || '未登记' }}</dd>
          </div>
          <div>
            <dt>译者</dt>
            <dd>{{ book.translators.join(' / ') || '未登记' }}</dd>
          </div>
          <div>
            <dt>分类</dt>
            <dd>
              <div v-if="book.primaryCategoryId">
                主：{{ store.categoryTree.path(book.primaryCategoryId) }}
              </div>
              <div v-else-if="book.categoryIds.length">主分类待确认</div>
              <div
                v-for="id in book.categoryIds.filter((id) => id !== book!.primaryCategoryId)"
                :key="id"
              >
                {{ book.primaryCategoryId ? '辅：' : '候选：' }}{{ store.categoryTree.path(id) }}
              </div>
              <span v-if="!book.categoryIds.length">待分类</span>
            </dd>
          </div>
          <div>
            <dt>评分 / 进度</dt>
            <dd>{{ book.rating ? '★'.repeat(book.rating) : '未评分' }} · {{ book.progress }}%</dd>
          </div>
          <div>
            <dt>添加时间</dt>
            <dd>{{ date(book.createdAt) }}</dd>
          </div>
          <div>
            <dt>最近修改</dt>
            <dd>{{ date(book.updatedAt) }}</dd>
          </div>
        </dl>
        <h3>内容简介</h3>
        <p class="prose">{{ book.description || '尚未添加简介。' }}</p>
        <h3>个人备注与阅读笔记</h3>
        <p class="prose">{{ book.notes || '记录你的想法，让阅读留下痕迹。' }}</p>
        <h3>相关馆藏</h3>
        <div class="tag-list">
          <button
            v-for="b in store.books
              .filter(
                (b) =>
                  !b.deletedAt &&
                  b.id !== book!.id &&
                  b.categoryIds.some((c) => book!.categoryIds.includes(c)),
              )
              .slice(0, 8)"
            :key="b.id"
            class="button"
            @click="ui.detailId = b.id"
          >
            {{ b.title }}</button><span v-if="!book.categoryIds.length" class="muted small"
            >设置分类后可查看相关书籍。</span
          >
        </div>
      </div>
      <div v-if="tab === 'files'">
        <div class="section-heading">
          <span class="muted small">各版本独立管理，文件按内容指纹唯一登记</span>
          <div class="button-row">
            <button class="button small-button" @click="addEdition">
              <Icon name="Plus" :size="15" />新建版本</button
            ><button class="button small-button" @click="addFile">登记远程文件</button>
          </div>
        </div>
        <details v-for="e in editions" :key="e.id" class="edition-group" open>
          <summary>
            <Icon name="Layers" :size="17" />{{ e.name
            }}<span class="muted small">{{ e.language }} · {{ e.isbn }}</span
            ><button
              class="icon-button"
              aria-label="编辑版本"
              @click.prevent="
                edition = JSON.parse(JSON.stringify(e));
                newEdition = true;
              "
            >
              <Icon name="Pencil" :size="15" />
            </button>
          </summary>
          <div
            v-for="f in files.filter((f) => f.editionId === e.id)"
            :key="f.id"
            class="file-detail"
          >
            <div class="section-heading">
              <div>
                <strong>{{ f.filename }}</strong>
                <p class="muted small">
                  {{ f.format }} · {{ formatBytes(f.size)
                  }}<span v-if="f.pages"> · {{ f.pages }} 页</span> ·
                  {{
                    f.hasText === undefined
                      ? '文字层未知'
                      : f.hasText
                        ? '有文字层'
                        : '首页未检测到文字层'
                  }}
                  · {{ f.hasOutline ? '有电子目录' : '未记录电子目录' }}
                </p>
              </div>
              <button
                class="button small-button"
                @click="
                  editingResource = undefined;
                  linkFile = f.id;
                "
              >
                <Icon name="Plus" :size="15" />登记资源
              </button>
              <button
                class="icon-button"
                aria-label="编辑文件质量信息"
                @click="editingFile = JSON.parse(JSON.stringify(f))"
              >
                <Icon name="Pencil" :size="15" />
              </button>
              <button
                class="icon-button"
                aria-label="移除文件记录"
                @click="
                  ui.run(async () => {
                    if (
                      await ui.confirm(
                        '移除文件记录',
                        '此文件及其存储位置记录将进入回收站，原文件保留。',
                      )
                    )
                      await trashFile(f.id);
                  })
                "
              >
                <Icon name="Trash2" :size="15" />
              </button>
            </div>
            <details class="fingerprint">
              <summary>SHA-256 内容指纹</summary>
              <code>{{ f.sha256 }}</code><button
                class="icon-button"
                aria-label="复制指纹"
                @click="ui.run(() => copy(f.sha256))"
              >
                <Icon name="Copy" :size="14" />
              </button>
            </details>
            <div v-for="l in resourceList(f.id)" :key="l.id" class="resource-row">
              <Icon :name="l.type === 'local' ? 'HardDrive' : 'Cloud'" />
              <div class="grow">
                <strong>
                  <span v-if="l.type === 'remote'" class="resource-provider">{{
                    l.provider || '云端资源'
                  }}</span>{{ l.type === 'remote' ? ' ' : '' }}{{ l.name || f.filename }}
                </strong>
                <small>{{
                  l.type === 'local'
                    ? `${store.devices.find((d) => d.id === l.ownerDeviceId)?.name || '其他设备'} / ${l.relativePath}`
                    : l.url || l.shareUrl
                }}</small><small
                  >{{ l.expiresAt && l.expiresAt < Date.now() ? '已过期' : resourceLabels[l.status]
                  }}{{ l.password ? ' · 提取码：' + l.password : '' }}</small
                >
              </div>
              <button class="button small-button" @click="open(l, f)">
                {{
                  l.type === 'local'
                    ? '打开本地文件'
                    : l.linkType === 'direct'
                      ? '下载文件'
                      : '前往资源'
                }}<Icon name="ExternalLink" :size="13" /></button
              ><button
                v-if="l.type === 'remote'"
                class="icon-button"
                aria-label="复制链接"
                @click="ui.run(() => copy(l.url || l.shareUrl))"
              >
                <Icon name="Copy" :size="15" /></button
              ><button
                v-if="l.password"
                class="icon-button"
                aria-label="复制提取码"
                @click="ui.run(() => copy(l.password))"
              >
                <Icon name="Link" :size="15" /></button
              ><button
                v-if="l.type === 'remote'"
                class="icon-button"
                aria-label="编辑资源"
                @click="
                  editingResource = l;
                  linkFile = f.id;
                "
              >
                <Icon name="Pencil" :size="15" /></button
              ><button
                class="icon-button"
                aria-label="移除存储位置记录"
                @click="ui.run(() => trashLocation(l.id), '资源记录已移入回收站')"
              >
                <Icon name="Trash2" :size="15" />
              </button>
            </div>
            <p v-if="!resourceList(f.id).length" class="muted small">
              尚未登记存储位置，可添加下载链接。
            </p>
          </div>
          <p v-if="!files.some((f) => f.editionId === e.id)" class="muted small">
            此版本尚无文件。从本地导入或登记带有真实 SHA-256 的远程文件。
          </p>
        </details>
      </div>
      <div v-if="tab === 'history'">
        <div v-for="h in history" :key="h.id" class="history-row">
          <Icon name="History" />
          <div>
            <strong>{{ h.action }}</strong>
            <p class="muted small">{{ date(h.createdAt) }}</p>
            <details>
              <summary>查看记录</summary>
              <pre>{{ JSON.stringify({ before: h.before, after: h.after }, null, 2) }}</pre>
            </details>
          </div>
        </div>
        <p v-if="!history.length" class="muted">尚无变更记录。</p>
      </div></template
    ><input ref="reselect" type="file" hidden @change="selected" /><template #footer
      ><button class="button danger" @click="remove">
        <Icon name="Trash2" :size="16" />移入回收站</button
      ><button class="button" @click="emit('close')">关闭</button></template
    ></Modal
  ><Modal v-if="editingFile" title="文件质量与属性" @close="editingFile = undefined"
    ><form id="file-quality-form" class="form-grid" @submit.prevent="ui.run(saveFile)">
      <label class="span-2">质量说明<textarea v-model="editingFile.quality" rows="3" /></label
      ><label>页数<input v-model.number="editingFile.pages" type="number" min="1" /></label
      ><label class="checkbox-label"
        ><input v-model="editingFile.scanned" type="checkbox" />扫描版</label
      ><label
        >文字层<select v-model="editingFile.hasText">
          <option :value="undefined">未知</option>
          <option :value="true">有</option>
          <option :value="false">无</option>
        </select></label
      ><label
        >电子目录<select v-model="editingFile.hasOutline">
          <option :value="undefined">未知</option>
          <option :value="true">有</option>
          <option :value="false">无</option>
        </select></label
      ><label class="checkbox-label"
        ><input v-model="editingFile.annotated" type="checkbox" />含个人批注</label
      >
    </form>
    <template #footer
      ><button class="button primary" form="file-quality-form" type="submit">
        保存文件信息
      </button></template
    ></Modal
  ><ResourceEditor
    v-if="linkFile"
    :file-id="linkFile"
    :location="editingResource"
    @close="linkFile = ''"
  /><Modal v-if="newEdition && edition" title="版本信息" @close="newEdition = false"
    ><form id="edition-form" class="form-grid" @submit.prevent="ui.run(commitEdition)">
      <label class="span-2">版本名称<input v-model="edition.name" required /></label
      ><label>语言<input v-model="edition.language" /></label
      ><label>出版社<input v-model="edition.publisher" /></label
      ><label>ISBN<input v-model="edition.isbn" /></label
      ><label>出版日期<input v-model="edition.publishedAt" /></label>
    </form>
    <template #footer
      ><button class="button primary" form="edition-form" type="submit">保存版本</button></template
    ></Modal
  ><Modal v-if="fileForm" title="登记远程文件" @close="fileForm = false"
    ><form id="remote-file-form" class="form-grid" @submit.prevent="ui.run(commitFile)">
      <label class="span-2"
        >所属版本<select v-model="remoteFile.editionId" required>
          <option v-for="e in editions" :key="e.id" :value="e.id">{{ e.name }}</option>
        </select></label
      ><label class="span-2">原始文件名<input v-model="remoteFile.filename" required /></label
      ><label>格式<input v-model="remoteFile.format" required /></label
      ><label
        >文件大小（字节）<input
          v-model.number="remoteFile.size"
          type="number"
          min="0"
          required /></label
      ><label class="span-2"
        >真实 SHA-256<input
          v-model="remoteFile.sha256"
          required
          pattern="[a-fA-F0-9]{64}"
          placeholder="从实际文件校验或可信设备索引获取" /></label
      ><label class="span-2">质量说明<input v-model="remoteFile.quality" /></label>
    </form>
    <p class="muted small">
      未掌握真实指纹时，请导入文件计算，避免把不同文件错误地登记成同一内容。
    </p>
    <template #footer
      ><button class="button primary" type="submit" form="remote-file-form">
        登记文件
      </button></template
    ></Modal
  >
</template>
