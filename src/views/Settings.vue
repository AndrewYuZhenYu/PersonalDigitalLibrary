<script setup lang="ts">
import { ref, onMounted } from 'vue';
import { db } from '../database/db';
import { useUI } from '../stores/ui';
import { useLibrary } from '../stores/library';
import { useSync } from '../stores/sync';
import { integrityCheck } from '../services/library';
import { snapshot, restoreBackup } from '../services/backup';
import { backupTables, type Snapshot } from '../models/types';
import { date, formatBytes, entity, deviceId } from '../utils/core';
import { formats } from '../services/scanner';
import Modal from '../components/common/Modal.vue';
import Icon from '../components/common/Icon.vue';
import FirebaseSync from '../components/common/FirebaseSync.vue';
const navigator = window.navigator;
const ui = useUI(),
  store = useLibrary(),
  sync = useSync(),
  snapshots = ref<Snapshot[]>([]),
  lastBackup = ref(0),
  estimate = ref<StorageEstimate>(),
  check = ref<string[] | null>(null),
  checking = ref(false),
  reset = ref(false),
  resetText = ref(''),
  importRules = ref({
    ignore: '.git, node_modules, .DS_Store',
    formats: formats.join(', '),
    metadata: true,
    foldersAsCategories: true,
    force: false,
  }),
  chunkMB = ref(Number(localStorage.getItem('pdl-chunk-mb')) || 4),
  cacheCount = ref(0);
async function load() {
  snapshots.value = await db.snapshots.orderBy('createdAt').reverse().toArray();
  lastBackup.value = ((await db.settings.get('lastBackup'))?.value as number) || 0;
  estimate.value = await navigator.storage?.estimate();
  cacheCount.value = await db.scanCache.count();
  const rules = await db.settings.get('importRules');
  if (rules) importRules.value = { ...importRules.value, ...(rules.value as any) };
}
onMounted(() => ui.run(load));
async function createSnapshot() {
  await snapshot();
  await load();
  ui.notify('数据库快照已创建');
}
async function restore(s: Snapshot) {
  if (
    await ui.confirm(
      '恢复数据库快照',
      `将完整恢复到 ${date(s.createdAt)} 的 ${s.data.data.books.length} 本书、${s.data.data.files.length} 个文件、${s.data.data.locations.length} 个存储位置。当前数据库会先另存快照。${sync.uid ? '下次 Firebase 同步会将恢复后的变化传到云端。' : ''}`,
    )
  ) {
    await restoreBackup(s.data, 'replace', 'incoming', [...backupTables], s.covers);
    await load();
    ui.notify('快照恢复完成');
  }
}
async function inspect() {
  checking.value = true;
  try {
    check.value = await integrityCheck();
  } finally {
    checking.value = false;
  }
}
async function clearAll() {
  if (resetText.value !== '清空书库') return;
  await snapshot('恢复初始状态前快照');
  if (sync.uid) await sync.logout();
  await db.transaction(
    'rw',
    [...backupTables.map((t) => db.table(t)), db.covers, db.bindings],
    async () => {
      for (const t of backupTables) await db.table(t).clear();
      await db.covers.clear();
      await db.bindings.clear();
      await db.devices.add({
        ...entity(),
        id: deviceId(),
        name: '此设备',
        type: '电脑',
        notes: '',
      });
    },
  );
  reset.value = false;
  resetText.value = '';
  ui.notify('书库已重置，重置前快照仍保留');
  await load();
}
async function saveRules() {
  await db.settings.put({
    key: 'importRules',
    value: JSON.parse(JSON.stringify(importRules.value)),
  });
  localStorage.setItem('pdl-chunk-mb', String(chunkMB.value));
  ui.notify('导入与性能设置已保存');
}
</script>
<template>
  <div class="page-heading">
    <div>
      <div class="eyebrow">MAKE IT YOURS</div>
      <h1>设置中心</h1>
      <p>让你的图书馆，符合自己的整理习惯。</p>
    </div>
    <RouterLink class="button" to="/history"><Icon name="History" />查看变更记录</RouterLink>
  </div>
  <div class="settings-layout">
    <FirebaseSync />
    <section class="panel">
      <div class="section-heading">
        <h2><Icon name="Sun" />外观与阅读</h2>
      </div>
      <div class="form-grid">
        <label
          >主题<select v-model="ui.prefs.theme" aria-label="主题">
            <option value="light">浅色</option>
            <option value="dark">深色</option>
            <option value="system">跟随系统</option>
          </select></label
        ><label
          >字体大小<select v-model.number="ui.prefs.fontSize">
            <option :value="13">13 px · 紧凑</option>
            <option :value="14">14 px · 标准</option>
            <option :value="16">16 px · 大字</option>
            <option :value="18">18 px · 更大</option>
          </select></label
        ><label
          >封面大小<input
            v-model.number="ui.prefs.coverSize"
            type="range"
            min="140"
            max="240"
            step="10"
          /><span class="muted small">{{ ui.prefs.coverSize }} px</span></label
        ><label
          >列表密度<select v-model="ui.prefs.density">
            <option value="comfortable">舒适</option>
            <option value="compact">紧凑</option>
          </select></label
        ><label
          >默认视图<select v-model="ui.prefs.view">
            <option value="grid">封面网格</option>
            <option value="list">详细列表</option>
            <option value="table">紧凑表格</option>
            <option value="group">分类分组</option>
          </select></label
        ><label
          >侧栏宽度<input v-model.number="ui.prefs.sidebar" type="range" min="210" max="350" /><span
            class="muted small"
            >{{ ui.prefs.sidebar }} px，也可拖动侧栏右边缘调整</span
          ></label
        >
      </div>
    </section>
    <section class="panel">
      <div class="section-heading">
        <h2><Icon name="ScanLine" />书库导入与性能</h2>
      </div>
      <div class="form-grid">
        <label class="span-2">默认忽略路径<input v-model="importRules.ignore" /></label
        ><label class="span-2">支持的文件格式<input v-model="importRules.formats" /></label
        ><label class="checkbox-label"
          ><input v-model="importRules.metadata" type="checkbox" />自动提取元数据与封面</label
        ><label class="checkbox-label"
          ><input v-model="importRules.foldersAsCategories" type="checkbox" />目录映射为分类</label
        ><label class="checkbox-label span-2"
          ><input v-model="importRules.force" type="checkbox" />默认强制完整校验</label
        ><label
          >SHA-256 分块大小<select v-model.number="chunkMB">
            <option v-for="n in [1, 2, 4, 8, 16]" :key="n" :value="n">{{ n }} MB</option>
          </select></label
        >
        <div class="muted small">
          逐文件扫描、单 Worker 哈希，限制并发内存占用。PDF / EPUB 超过 128 MB
          仅登记并完整校验指纹。
        </div>
      </div>
      <div class="button-row">
        <button class="button primary" @click="ui.run(saveRules)">保存设置</button
        ><button
          class="button"
          @click="
            ui.run(async () => {
              await db.scanCache.clear();
              await load();
            }, '扫描缓存已清理，下次重新计算指纹')
          "
        >
          清理 {{ cacheCount }} 条扫描缓存
        </button>
      </div>
      <p class="muted small">
        正文全文索引尚未接入；当前全局搜索覆盖元数据、文件指纹、路径与资源平台。
      </p>
    </section>
    <section class="panel">
      <div class="section-heading">
        <h2><Icon name="ShieldCheck" />数据安全</h2>
      </div>
      <p>
        最近外部备份：<strong>{{ date(lastBackup) }}</strong>
      </p>
      <div v-if="!lastBackup || lastBackup < Date.now() - 7 * 86400000" class="callout">
        建议现在导出一份完整备份。浏览器存储和数据库快照都不能替代独立备份。
      </div>
      <div class="button-row">
        <button class="button primary" @click="ui.backupOpen = true">备份与恢复</button
        ><button class="button" @click="ui.run(createSnapshot)">创建快照</button
        ><button class="button" :disabled="checking" @click="ui.run(inspect)">
          {{ checking ? '检查中…' : '数据库完整性检查' }}</button
        ><button
          class="button"
          @click="
            ui.run(async () => {
              const granted = await navigator.storage?.persist();
              ui.notify(granted ? '浏览器已允许持久存储' : '浏览器未授予持久存储，请继续定期备份');
            })
          "
        >
          申请持久存储
        </button>
      </div>
      <p v-if="estimate" class="muted small">
        此站点已用 {{ formatBytes(estimate.usage || 0) }} / 配额
        {{ formatBytes(estimate.quota || 0) }}（浏览器估算，包含应用缓存）
      </p>
      <div v-if="check" class="callout" :class="{ danger: check.length }">
        {{
          check.length
            ? check.join('；')
            : '数据库关联与指纹格式检查通过。此检查不重新读取原始文件。'
        }}
      </div>
      <h3>本地数据库快照</h3>
      <div v-for="s in snapshots" :key="s.id" class="snapshot-row">
        <div class="grow">
          <strong>{{ s.reason }}</strong><small
            >{{ date(s.createdAt) }} · {{ s.data.data.books.length }} 本书</small
          >
        </div>
        <button class="button small-button" @click="ui.run(() => restore(s))">恢复</button
        ><button
          class="icon-button"
          aria-label="删除快照"
          @click="
            ui.run(async () => {
              if (await ui.confirm('删除快照', '此快照将无法恢复，当前馆藏保持原样。')) {
                await db.snapshots.delete(s.id);
                await load();
              }
            })
          "
        >
          <Icon name="Trash2" :size="16" />
        </button>
      </div>
      <p v-if="!snapshots.length" class="muted small">尚无快照。覆盖恢复前会自动创建。</p>
      <button class="text-button text-danger" @click="reset = true">恢复初始状态</button>
    </section>
    <section class="panel">
      <div class="section-heading">
        <h2><Icon name="Cloud" />扩展与同步</h2>
      </div>
      <div class="integration-row">
        <Icon name="HardDrive" />
        <div class="grow">
          <strong>本地文件适配器</strong><small>读取已授权文件、按内容指纹重新关联</small>
        </div>
        <span class="badge green">已接入</span>
      </div>
      <div class="integration-row">
        <Icon name="Link" />
        <div class="grow">
          <strong>手动下载链接适配器</strong><small>支持自定义网盘、对象存储和文件服务器</small>
        </div>
        <span class="badge green">已接入</span>
      </div>
      <div class="integration-row">
        <Icon name="Cloud" />
        <div class="grow">
          <strong>云存储自动上传</strong
          ><small>统一适配器接口已预留，无需配置即可使用本地功能</small>
        </div>
        <span class="badge">暂未接入</span>
      </div>
      <h3>快捷键</h3>
      <p class="muted">
        Ctrl / ⌘ K：全局搜索<br />Ctrl / ⌘ I：导入书库<br />Shift + 勾选：范围选择<br />右键书籍：快捷操作<br />Esc：关闭对话框
      </p>
    </section>
  </div>
  <Modal v-if="reset" title="恢复初始状态" @close="reset = false"
    ><p class="text-danger">
      这将清空当前馆藏、文件索引、分类、资源与设置。系统会保留重置前快照，实际电子书文件不受影响。
      {{ sync.uid ? '当前 Firebase 账号会退出；云端数据保留，下次登录可重新下载。' : '' }}
    </p>
    <label>输入“清空书库”进行二次确认<input v-model="resetText" placeholder="清空书库" /></label
    ><template #footer
      ><button class="button" @click="reset = false">取消</button
      ><button class="button danger" :disabled="resetText !== '清空书库'" @click="ui.run(clearAll)">
        确认清空
      </button></template
    ></Modal
  >
</template>
