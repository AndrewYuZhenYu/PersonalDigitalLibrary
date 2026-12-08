<script setup lang="ts">
import { ref, watch } from 'vue';
import { db } from '../../database/db';
import {
  exportBackup,
  readBackup,
  restoreBackup,
  previewBackup,
  previewMetadataImport,
  importMetadata,
  type MetadataField,
  type MetadataPreview,
  type ImportPreview,
} from '../../services/backup';
import { backupTables, type Backup, type BackupTable } from '../../models/types';
import { useUI } from '../../stores/ui';
import { useSync } from '../../stores/sync';
import Modal from './Modal.vue';
import Icon from './Icon.vue';
const emit = defineEmits<{ close: [] }>(),
  ui = useUI();
const sync = useSync();
const mode = ref<'merge' | 'replace' | 'metadata'>('merge'),
  conflict = ref<'local' | 'incoming'>('local'),
  backup = ref<Backup>(),
  preview = ref<ImportPreview[]>([]),
  metadataPreview = ref<MetadataPreview>(),
  metadataSelection = ref<MetadataField[]>([
    'authors',
    'categoryIds',
    'tags',
    'publisher',
    'publishedAt',
    'language',
    'description',
  ]),
  busy = ref(false),
  input = ref<HTMLInputElement>(),
  name = ref('');
const tables = ref<BackupTable[]>([...backupTables]);
let covers: Array<{ id: string; blob: Blob }> = [];
async function load(file: File) {
  busy.value = true;
  try {
    const data = await readBackup(file);
    backup.value = data.backup;
    covers = data.covers;
    name.value = file.name;
    await refresh();
  } catch (e) {
    ui.notify(String(e), true);
    backup.value = undefined;
  } finally {
    busy.value = false;
  }
}
async function refresh() {
  if (!backup.value) return;
  if (mode.value === 'metadata')
    metadataPreview.value = await previewMetadataImport(backup.value, metadataSelection.value);
  else preview.value = await previewBackup(backup.value, mode.value, tables.value);
}
watch([mode, tables, metadataSelection], () => ui.run(refresh), { deep: true });
async function restore() {
  if (!backup.value) return;
  if (
    !(await ui.confirm(
      '确认恢复数据',
      (mode.value === 'metadata'
        ? '仅按相同书籍 ID 更新选中的书目字段，并新增缺失分类；阅读状态、进度、文件、链接和封面不会被覆盖。当前数据库会先保留快照。'
        : mode.value === 'replace'
          ? '所选数据表将被覆盖。已自动保留的快照可用于恢复。请核对下方新增、冲突及移除数量。'
          : '将按所选冲突策略合并数据，并先保存当前数据库快照。') +
        (sync.uid ? ' 当前已登录 Firebase；恢复后的馆藏变化会在下次同步时传到云端。' : ''),
    ))
  )
    return;
  busy.value = true;
  try {
    if (mode.value === 'metadata') await importMetadata(backup.value, metadataSelection.value);
    else await restoreBackup(backup.value, mode.value, conflict.value, tables.value, covers);
    ui.notify('数据恢复完成');
    emit('close');
  } catch (e) {
    ui.notify(String(e), true);
  } finally {
    busy.value = false;
  }
}
</script>
<template>
  <Modal title="备份与恢复" wide :closable="!busy" @close="emit('close')"
    ><div class="backup-actions">
      <div>
        <Icon name="ShieldCheck" :size="28" />
        <h3>让每一次整理，都有备份</h3>
        <p class="muted">
          JSON 包含完整管理数据；ZIP 额外包含封面。两者均不包含电子书原文件或本地访问授权。
        </p>
      </div>
      <div class="button-row">
        <button
          class="button primary"
          :disabled="busy"
          @click="ui.run(() => exportBackup(false), 'JSON 备份已导出')"
        >
          <Icon name="Download" />导出 JSON</button
        ><button
          class="button"
          :disabled="busy"
          @click="ui.run(() => exportBackup(true), 'ZIP 完整备份已导出')"
        >
          导出 ZIP + 封面
        </button>
      </div>
    </div>
    <hr />
    <div class="section-heading">
      <h3>从备份恢复</h3>
      <button class="button" :disabled="busy" @click="input?.click()">
        <Icon name="Upload" />选择 JSON / ZIP
      </button>
    </div>
    <input
      ref="input"
      hidden
      type="file"
      accept=".json,.zip"
      @change="
        (e) => {
          const f = (e.target as HTMLInputElement).files?.[0];
          if (f) load(f);
        }
      "
    /><template v-if="backup"
      ><p>{{ name }}</p>
      <div class="form-grid">
        <label
          >导入方式<select v-model="mode">
            <option value="merge">合并导入</option>
            <option value="replace">完整恢复 / 覆盖所选表</option>
            <option value="metadata">仅更新书目元数据与分类</option>
          </select></label
        ><label v-if="mode === 'merge'"
          >同 ID 内容冲突<select v-model="conflict">
            <option value="local">保留本地记录</option>
            <option value="incoming">采用备份记录</option>
          </select></label
        >
      </div>
      <p v-if="mode === 'merge' && conflict === 'local'" class="callout">
        当前选择“保留本地记录”：同 ID
        书籍的作者、分类等补全内容不会更新。若只想更新书目字段，请选择“仅更新书目元数据与分类”。
      </p>
      <details v-if="mode !== 'metadata'">
        <summary>选择导入的数据表</summary>
        <div class="check-grid">
          <label v-for="t in backupTables" :key="t" class="checkbox-label"
            ><input v-model="tables" type="checkbox" :value="t" />{{ t }}</label
          >
        </div>
        <p class="muted small">
          系统会验证最终关联。选择不完整的关联数据会被拒绝，原数据库保持不变。
        </p>
      </details>
      <div v-if="mode === 'metadata'" class="form-grid">
        <label
          v-for="[field, label] in [
            ['authors', '作者'],
            ['translators', '译者'],
            ['editors', '编者'],
            ['categoryIds', '分类（含主分类）'],
            ['tags', '标签'],
            ['publisher', '出版社'],
            ['publishedAt', '出版日期'],
            ['isbn10', 'ISBN-10'],
            ['isbn13', 'ISBN-13'],
            ['language', '语言'],
            ['description', '内容简介'],
          ] as [MetadataField, string][]"
          :key="field"
          class="checkbox-label"
        >
          <input v-model="metadataSelection" type="checkbox" :value="field" />{{ label }}
        </label>
        <p v-if="metadataPreview" class="span-2 muted small">
          新增分类 {{ metadataPreview.addedCategories }} · 更新书籍
          {{ metadataPreview.updatedBooks }} · 分类变更 {{ metadataPreview.changedCategories }} ·
          主分类变更 {{ metadataPreview.changedPrimary }} · 补全作者
          {{ metadataPreview.filledAuthors }} · 未匹配 {{ metadataPreview.unmatched }} · 已有值冲突
          {{ metadataPreview.conflicts }} · 待确认主分类 {{ metadataPreview.needsReview }}
        </p>
        <details v-if="metadataPreview?.reviewBooks.length" class="span-2">
          <summary>查看待确认主分类书籍</summary>
          <p class="muted small">{{ metadataPreview.reviewBooks.join('；') }}</p>
        </details>
        <details v-if="metadataPreview?.unmatchedBooks.length" class="span-2">
          <summary>查看未匹配书籍</summary>
          <p class="muted small">{{ metadataPreview.unmatchedBooks.join('；') }}</p>
        </details>
        <p class="span-2 muted small">
          空白书目字段不会清除本地已有值。同 ID
          分类节点若内容不同，会保留本地节点；预览将其计入已有值冲突。
        </p>
      </div>
      <div v-else class="table-scroll">
        <table>
          <thead>
            <tr>
              <th>数据表</th>
              <th>新增</th>
              <th>已有</th>
              <th>内容冲突</th>
              <th>将移除</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="p in preview" :key="p.table">
              <td>{{ p.table }}</td>
              <td>{{ p.added }}</td>
              <td>{{ p.existing }}</td>
              <td>{{ p.conflicts }}</td>
              <td :class="{ 'text-danger': p.removed }">{{ p.removed }}</td>
            </tr>
          </tbody>
        </table>
      </div></template
    >
    <div class="callout">
      浏览器可能清理本地数据。请定期将备份保存到独立磁盘。覆盖前会自动创建数据库快照，可在设置中心恢复。
      {{ sync.uid ? '当前 Firebase 已连接，恢复结果将在下次同步时影响云端。' : '' }}
    </div>
    <template #footer
      ><button class="button" :disabled="busy" @click="emit('close')">关闭</button
      ><button
        v-if="backup"
        class="button primary"
        :disabled="busy || (mode === 'metadata' ? !metadataSelection.length : !tables.length)"
        @click="restore"
      >
        {{ busy ? '恢复中…' : '核对并恢复' }}
      </button></template
    ></Modal
  >
</template>
