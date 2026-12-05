<script setup lang="ts">
import { ref, computed } from 'vue';
import { useLibrary } from '../stores/library';
import { useUI } from '../stores/ui';
import type { Device, DeviceIndex } from '../models/types';
import {
  addDevice,
  exportIndex,
  importIndex,
  validateIndex,
  compareDevices,
} from '../services/devices';
import { db } from '../database/db';
import { entity, date, download, formatBytes, touch } from '../utils/core';
import { csv } from '../services/resources';
import Modal from '../components/common/Modal.vue';
import Icon from '../components/common/Icon.vue';
import EmptyState from '../components/common/EmptyState.vue';
import VirtualWindow from '../components/common/VirtualWindow.vue';
const store = useLibrary(),
  ui = useUI();
const editing = ref<Device>(),
  left = ref(''),
  right = ref(''),
  tab = ref('onlyLeft'),
  input = ref<HTMLInputElement>(),
  incoming = ref<DeviceIndex>(),
  busy = ref(false);
const diff = computed(() => compareDevices(store.files, store.locations, left.value, right.value));
const diffRows = computed(() =>
  tab.value === 'conflicts'
    ? diff.value.conflicts.map((x) => x.left)
    : diff.value[tab.value as 'onlyLeft' | 'onlyRight' | 'shared' | 'renamed'],
);
function metrics(id: string) {
  const locs = store.locations.filter(
    (l) => !l.deletedAt && l.type === 'local' && l.ownerDeviceId === id && l.status !== 'missing',
  );
  return {
    count: locs.length,
    bytes: locs.reduce((n, l) => n + (store.files.find((f) => f.id === l.fileId)?.size || 0), 0),
  };
}
async function save() {
  if (editing.value?.name.trim()) {
    await db.devices.put(touch({ ...editing.value }));
    editing.value = undefined;
    ui.notify('设备信息已保存');
  }
}
async function load(f: File) {
  try {
    incoming.value = validateIndex(JSON.parse(await f.text()));
  } catch (e) {
    ui.notify(String(e), true);
  }
}
async function commit() {
  busy.value = true;
  try {
    await importIndex(incoming.value);
    incoming.value = undefined;
    ui.notify('设备索引已合并（非实时连接）');
  } catch (e) {
    ui.notify(String(e), true);
  } finally {
    busy.value = false;
  }
}
async function exportDevice(id: string) {
  download(JSON.stringify(await exportIndex(id), null, 2), '设备书库索引.json');
}
function exportDiff() {
  download(
    csv([
      ['差异', '文件名', '格式', '字节数', 'SHA-256'],
      ...(['onlyLeft', 'onlyRight', 'shared', 'renamed'] as const).flatMap((k) =>
        diff.value[k].map((f) => [k, f.filename, f.format, f.size, f.sha256]),
      ),
      ...diff.value.conflicts.map((x) => [
        '同名内容冲突',
        x.left.filename,
        x.left.format,
        x.left.size,
        x.left.sha256 + ' / ' + x.right.sha256,
      ]),
    ]),
    '设备差异与补充清单.csv',
    'text/csv',
  );
}
</script>
<template>
  <div class="page-heading">
    <div>
      <div class="eyebrow">ONE LIBRARY, MANY DEVICES</div>
      <h1>设备与书库差异</h1>
      <p>交换轻量索引，了解藏书分布。无需传输电子书原文件。</p>
    </div>
    <div class="button-row">
      <button class="button" @click="input?.click()"><Icon name="Upload" />导入设备索引</button
      ><button
        class="button primary"
        @click="editing = { ...entity(), name: '', type: '电脑', notes: '' }"
      >
        <Icon name="Plus" />登记设备
      </button>
    </div>
  </div>
  <div class="device-grid">
    <section
      v-for="d in store.devices.filter((d) => !d.deletedAt)"
      :key="d.id"
      class="panel device-card"
    >
      <div class="section-heading">
        <div class="device-icon">
          <Icon :name="d.type === '移动硬盘' ? 'HardDrive' : 'Monitor'" :size="26" />
        </div>
        <button class="icon-button" aria-label="编辑设备" @click="editing = { ...d }">
          <Icon name="Pencil" :size="16" />
        </button>
      </div>
      <h3>{{ d.name }}</h3>
      <p class="muted small">
        {{ d.type }} · {{ d.indexImportedAt ? '基于导入索引' : '本地登记' }}
      </p>
      <div class="device-counts">
        <strong>{{ metrics(d.id).count }}<small>份文件副本</small></strong
        ><strong>{{ formatBytes(metrics(d.id).bytes) }}<small>登记容量</small></strong>
      </div>
      <p class="muted small">
        最近扫描：{{ date(d.lastScanAt) }}<br />索引导入：{{ date(d.indexImportedAt) }}
      </p>
      <p v-if="d.notes" class="small">{{ d.notes }}</p>
      <button class="button" @click="ui.run(() => exportDevice(d.id))">
        <Icon name="Download" :size="16" />导出此设备索引
      </button>
    </section>
  </div>
  <section class="panel">
    <div class="section-heading">
      <h2>比较设备书库</h2>
      <button
        class="button small-button"
        :disabled="!left || !right || left === right"
        @click="exportDiff"
      >
        导出差异 / 补充清单
      </button>
    </div>
    <div class="comparison-selectors">
      <select v-model="left" aria-label="比较左侧设备">
        <option value="">选择设备 A</option>
        <option v-for="d in store.devices.filter((d) => !d.deletedAt)" :key="d.id" :value="d.id">
          {{ d.name }}
        </option></select
      ><Icon name="ArrowRight" /><select v-model="right" aria-label="比较右侧设备">
        <option value="">选择设备 B</option>
        <option v-for="d in store.devices.filter((d) => !d.deletedAt)" :key="d.id" :value="d.id">
          {{ d.name }}
        </option>
      </select>
    </div>
    <div class="callout small">
      比较基于最近已登记或导入的 SHA-256
      索引，非实时文件状态。未连接、取消或不完整扫描不会把未读取文件判定为删除。
    </div>
    <template v-if="left && right && left !== right"
      ><div class="tabs">
        <button
          v-for="t in [
            { key: 'onlyLeft', label: '仅 A 有' },
            { key: 'onlyRight', label: '仅 B 有' },
            { key: 'shared', label: '内容相同' },
            { key: 'renamed', label: '路径不同' },
            { key: 'conflicts', label: '同名冲突' },
          ]"
          :key="t.key"
          :class="{ active: tab === t.key }"
          @click="tab = t.key"
        >
          {{ t.label }} {{ diff[t.key as keyof typeof diff].length }}
        </button>
      </div>
      <VirtualWindow
        v-if="diffRows.length"
        :count="diffRows.length"
        :row-height="70"
        v-slot="{ index }"
        ><div class="resource-row">
          <Icon name="FileText" />
          <div class="grow">
            <strong>{{ diffRows[index].filename }}</strong><small>{{
              diffRows[index].sha256
            }}</small>
          </div>
          <span>{{ formatBytes(diffRows[index].size) }}</span>
        </div></VirtualWindow
      ><EmptyState v-else title="此项没有差异" icon="CheckCircle2" /></template
    ><EmptyState
      v-else
      icon="Monitor"
      title="选择两个不同的设备"
      description="相同内容即使文件名和目录不同，也能被准确识别。"
    />
  </section>
  <input
    ref="input"
    hidden
    type="file"
    accept=".json"
    @change="
      (e) => {
        const f = (e.target as HTMLInputElement).files?.[0];
        if (f) load(f);
        (e.target as HTMLInputElement).value = '';
      }
    "
  /><Modal v-if="editing" title="设备信息" @close="editing = undefined"
    ><form id="device-form" class="form-stack" @submit.prevent="ui.run(save)">
      <label>设备名称<input v-model="editing.name" required autofocus /></label
      ><label
        >设备类型<select v-model="editing.type">
          <option
            v-for="t in ['电脑', '平板', '手机', '移动硬盘', 'NAS', '历史备份', '其他']"
            :key="t"
          >
            {{ t }}
          </option>
        </select></label
      ><label>备注<textarea v-model="editing.notes" rows="3" /></label>
    </form>
    <template #footer
      ><button class="button primary" type="submit" form="device-form">保存设备</button></template
    ></Modal
  ><Modal v-if="incoming" title="审核设备索引" @close="incoming = undefined"
    ><p>来源：{{ incoming.device.name }} · 导出时间 {{ date(incoming.exportedAt) }}</p>
    <dl class="metadata-grid">
      <div>
        <dt>索引书籍</dt>
        <dd>{{ incoming.books.length }}</dd>
      </div>
      <div>
        <dt>索引版本</dt>
        <dd>{{ incoming.editions.length }}</dd>
      </div>
      <div>
        <dt>相同指纹（复用）</dt>
        <dd>
          {{ incoming.files.filter((f) => store.files.some((l) => l.sha256 === f.sha256)).length }}
        </dd>
      </div>
      <div>
        <dt>新增唯一文件</dt>
        <dd>
          {{ incoming.files.filter((f) => !store.files.some((l) => l.sha256 === f.sha256)).length }}
        </dd>
      </div>
    </dl>
    <p class="callout">
      只合并索引与资源位置，不覆盖已有书籍信息，不会获得远程设备的文件访问权限。
    </p>
    <template #footer
      ><button class="button" @click="incoming = undefined">取消</button
      ><button class="button primary" :disabled="busy" @click="commit">
        确认合并索引
      </button></template
    ></Modal
  >
</template>
