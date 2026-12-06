<script setup lang="ts">
import { ref, watch } from 'vue';
import { db } from '../../database/db';
import {
  exportBackup,
  readBackup,
  restoreBackup,
  previewBackup,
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
const mode = ref<'merge' | 'replace'>('merge'),
  conflict = ref<'local' | 'incoming'>('local'),
  backup = ref<Backup>(),
  preview = ref<ImportPreview[]>([]),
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
  if (backup.value) preview.value = await previewBackup(backup.value, mode.value, tables.value);
}
watch([mode, tables], () => ui.run(refresh), { deep: true });
async function restore() {
  if (!backup.value) return;
  if (
    !(await ui.confirm(
      '确认恢复数据',
      (mode.value === 'replace'
        ? '所选数据表将被覆盖。已自动保留的快照可用于恢复。请核对下方新增、冲突及移除数量。'
        : '将按所选冲突策略合并数据，并先保存当前数据库快照。') +
        (sync.uid ? ' 当前已登录 Firebase；恢复后的馆藏变化会在下次同步时传到云端。' : ''),
    ))
  )
    return;
  busy.value = true;
  try {
    await restoreBackup(backup.value, mode.value, conflict.value, tables.value, covers);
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
          </select></label
        ><label v-if="mode === 'merge'"
          >同 ID 内容冲突<select v-model="conflict">
            <option value="local">保留本地记录</option>
            <option value="incoming">采用备份记录</option>
          </select></label
        >
      </div>
      <details>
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
      <div class="table-scroll">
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
        :disabled="busy || !tables.length"
        @click="restore"
      >
        {{ busy ? '恢复中…' : '核对并恢复' }}
      </button></template
    ></Modal
  >
</template>
