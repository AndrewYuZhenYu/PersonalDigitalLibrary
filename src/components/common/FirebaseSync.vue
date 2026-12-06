<script setup lang="ts">
import { onMounted, reactive, ref, watch } from 'vue';
import { useUI } from '../../stores/ui';
import { useSync } from '../../stores/sync';
import { date } from '../../utils/core';
import type { FirebaseConfig } from '../../services/firebase-client';
import { defaultFirebaseConfig } from '../../services/firebase-default';
import type { SyncResolution } from '../../services/sync-core';
import {
  inspectMissingCovers,
  restoreMissingCovers,
  type CoverRecoveryPlan,
} from '../../services/cover-recovery';
import Icon from './Icon.vue';

const ui = useUI();
const sync = useSync();
const form = reactive<FirebaseConfig>({
  apiKey: sync.config?.apiKey || '',
  authDomain: sync.config?.authDomain || '',
  projectId: sync.config?.projectId || '',
  appId: sync.config?.appId || '',
});
const email = ref('');
const password = ref('');
const choices = reactive<Record<string, 'local' | 'remote' | ''>>({});
const expanded = reactive<Record<string, boolean>>({});
const busy = ref(false);
const recovery = ref<CoverRecoveryPlan | null>(null);
const labels: Record<string, string> = {
  unconfigured: '未配置',
  'signed-out': '未登录',
  idle: '已连接',
  incomplete: '封面待恢复',
  syncing: '同步中',
  offline: '离线等待',
  conflict: '需要处理冲突',
  'account-mismatch': '需要确认账号',
  error: '同步失败',
};
onMounted(() => void sync.start());
watch(
  () => sync.config,
  (value) => {
    if (value) Object.assign(form, value);
  },
);
async function saveConfig() {
  busy.value = true;
  try {
    await sync.configure(form);
    ui.notify('Firebase 配置已保存在此浏览器');
  } finally {
    busy.value = false;
  }
}
async function useDefaultConfig() {
  busy.value = true;
  try {
    await sync.configure(defaultFirebaseConfig);
    Object.assign(form, defaultFirebaseConfig);
    ui.notify('已恢复预设 Firebase 项目');
  } finally {
    busy.value = false;
  }
}
async function authenticate(register = false) {
  if (!email.value.trim() || !password.value) throw new Error('请输入邮箱和密码');
  busy.value = true;
  try {
    await sync.login(email.value, password.value, register);
    password.value = '';
  } finally {
    busy.value = false;
  }
}
async function resetPassword() {
  if (!email.value.trim()) throw new Error('先输入账号邮箱');
  await sync.resetPassword(email.value);
  ui.notify('密码重置邮件已发送');
}
async function bindAccount() {
  if (
    await ui.confirm(
      '连接另一个 Firebase 账号',
      '当前本地书库会与这个账号的云端数据合并，并上传本地馆藏。旧账号的云端数据不会被清除。建议先导出一份备份。',
    )
  )
    await sync.bindCurrentAccount();
}
async function resolve() {
  if (sync.conflicts.some((conflict) => !choices[conflict.key])) {
    ui.notify('请为每条冲突选择保留的版本', true);
    return;
  }
  const resolutions: Record<string, SyncResolution> = {};
  for (const conflict of sync.conflicts)
    resolutions[conflict.key] = {
      choice: choices[conflict.key] as 'local' | 'remote',
      localHash: conflict.localHash,
      remoteHash: conflict.remoteHash,
    };
  await sync.sync(resolutions);
  if (sync.status === 'idle') for (const key of Object.keys(choices)) delete choices[key];
}
async function inspectCovers() {
  busy.value = true;
  try {
    recovery.value = await inspectMissingCovers();
  } finally {
    busy.value = false;
  }
}
async function recoverCovers() {
  if (!recovery.value?.candidates.length) return;
  busy.value = true;
  try {
    const count = await restoreMissingCovers(recovery.value);
    recovery.value = null;
    ui.notify(`已从本地历史找回 ${count} 张封面，正在重新同步`);
    await sync.sync();
  } finally {
    busy.value = false;
  }
}
</script>
<template>
  <section class="panel sync-panel">
    <div class="section-heading">
      <h2><Icon name="RefreshCw" />Firebase 多端同步</h2>
      <span class="badge" :class="{ green: sync.status === 'idle' }">{{
        labels[sync.status]
      }}</span>
    </div>
    <p class="muted small">
      同一 Firebase 账号的设备会同步书籍、版本、指纹、位置、分类、设备、书单及封面缩略图。
      本地电子书原文件、文件授权、扫描缓存与浏览器偏好不会上传。
    </p>
    <details :open="!sync.config">
      <summary>Firebase Web 项目配置</summary>
      <div class="form-grid sync-config">
        <label
          >apiKey<input v-model.trim="form.apiKey" autocomplete="off" placeholder="AIza…"
        /></label>
        <label
          >authDomain<input
            v-model.trim="form.authDomain"
            autocomplete="off"
            placeholder="项目.firebaseapp.com"
        /></label>
        <label
          >projectId<input
            v-model.trim="form.projectId"
            autocomplete="off"
            placeholder="Firebase 项目 ID"
        /></label>
        <label
          >appId<input v-model.trim="form.appId" autocomplete="off" placeholder="1:…:web:…"
        /></label>
      </div>
      <div class="button-row">
        <button
          class="button primary"
          :disabled="busy || sync.status === 'syncing'"
          @click="ui.run(saveConfig)"
        >
          保存并连接项目
        </button>
        <button
          class="button"
          :disabled="busy || sync.status === 'syncing'"
          @click="ui.run(useDefaultConfig)"
        >
          使用预设项目
        </button>
      </div>
      <p class="muted small">
        需在 Firebase 控制台启用“邮箱/密码”登录和 Cloud
        Firestore，并部署仓库内的安全规则。配置字段属于 Web 项目公开标识，不要填入服务账号私钥。
      </p>
    </details>
    <template v-if="sync.config">
      <div v-if="!sync.uid" class="sync-login">
        <div class="form-grid">
          <label>账号邮箱<input v-model.trim="email" type="email" autocomplete="username" /></label>
          <label
            >密码<input v-model="password" type="password" autocomplete="current-password"
          /></label>
        </div>
        <div class="button-row">
          <button
            class="button primary"
            :disabled="busy"
            @click="ui.run(() => authenticate(false))"
          >
            登录
          </button>
          <button class="button" :disabled="busy" @click="ui.run(() => authenticate(true))">
            注册
          </button>
          <button class="text-button" @click="ui.run(resetPassword)">忘记密码</button>
        </div>
      </div>
      <div v-else>
        <p>
          当前账号：<strong>{{ sync.email }}</strong>
        </p>
        <p class="muted small">
          最近完成馆藏同步：{{
            sync.lastSync ? date(sync.lastSync) : '尚未同步'
          }}。在线时每两分钟检查一次，其他设备提交后也会尝试同步。
        </p>
        <div v-if="sync.progress" class="callout sync-progress" role="status" aria-live="polite">
          <div class="sync-progress-label">
            <strong>{{ sync.progress }}</strong>
            <span v-if="sync.progressCounts?.total"
              >{{ Math.round((100 * sync.progressCounts.done) / sync.progressCounts.total) }}%</span
            >
          </div>
          <div
            v-if="sync.progressCounts?.total"
            class="progress-track"
            role="progressbar"
            :aria-label="sync.progress"
            :aria-valuenow="sync.progressCounts.done"
            :aria-valuemin="0"
            :aria-valuemax="sync.progressCounts.total"
          >
            <div
              :style="{ width: `${(100 * sync.progressCounts.done) / sync.progressCounts.total}%` }"
            />
          </div>
          <small v-else>正在处理，请保持页面打开</small>
        </div>
        <div
          v-if="sync.message"
          class="callout"
          :class="{
            danger: ['error', 'conflict', 'account-mismatch'].includes(sync.status),
            warning: sync.status === 'incomplete',
          }"
        >
          {{ sync.message }}
        </div>
        <div v-if="sync.status === 'incomplete'" class="cover-recovery">
          <button class="button" :disabled="busy" @click="ui.run(inspectCovers)">
            {{ busy ? '检查中…' : '检查本地可找回的封面' }}
          </button>
          <template v-if="recovery">
            <p class="muted small">
              本机缺少 {{ recovery.missing }} 张封面；从数据库快照或书籍变更记录中可找回
              <strong>{{ recovery.candidates.length }}</strong> 张。恢复只补入图片，不覆盖书籍资料。
            </p>
            <p v-if="recovery.candidates.length" class="muted small">
              例如：{{
                recovery.candidates
                  .slice(0, 5)
                  .map((item) => item.title)
                  .join('、')
              }}
            </p>
            <button
              v-if="recovery.candidates.length"
              class="button primary"
              :disabled="busy"
              @click="ui.run(recoverCovers)"
            >
              找回 {{ recovery.candidates.length }} 张并重新同步
            </button>
            <p v-if="recovery.missing > recovery.candidates.length" class="muted small">
              其余封面在本地历史中没有找到。如还保留原 EPUB/PDF
              文件，可重新扫描提取；也可为书籍重新选择封面图片。
            </p>
          </template>
        </div>
        <div class="button-row">
          <button
            v-if="sync.status === 'account-mismatch'"
            class="button primary"
            @click="ui.run(bindAccount)"
          >
            确认连接当前账号
          </button>
          <button
            v-else
            class="button primary"
            :disabled="sync.status === 'syncing'"
            @click="sync.sync()"
          >
            立即同步
          </button>
          <button
            class="button"
            :disabled="sync.status === 'syncing'"
            @click="ui.run(() => sync.logout())"
          >
            退出登录
          </button>
        </div>
      </div>
    </template>
    <div v-if="sync.conflicts.length" class="sync-conflicts">
      <h3>处理 {{ sync.conflicts.length }} 条冲突</h3>
      <p class="muted small">
        只有两端都修改过同一条记录才需要选择。云端选项会替换本机记录；本地选项会上传本机记录。
      </p>
      <div v-for="conflict in sync.conflicts" :key="conflict.key" class="sync-conflict-card">
        <div class="sync-conflict-row">
          <div class="grow">
            <strong>{{ sync.conflictTitle(conflict) }}</strong><small
              >{{ conflict.table }} · {{ conflict.id }}</small
            >
          </div>
          <select
            v-model="choices[conflict.key]"
            :aria-label="`冲突处理 ${sync.conflictTitle(conflict)}`"
          >
            <option value="">选择版本</option>
            <option value="local">保留本地</option>
            <option value="remote">采用云端</option>
          </select>
        </div>
        <button class="text-button" @click="expanded[conflict.key] = !expanded[conflict.key]">
          {{ expanded[conflict.key] ? '收起两端记录' : '比较两端记录' }}
        </button>
        <div v-if="expanded[conflict.key]" class="sync-conflict-compare">
          <div>
            <strong>本地版本</strong>
            <pre>{{ conflict.local ? JSON.stringify(conflict.local, null, 2) : '已永久删除' }}</pre>
          </div>
          <div>
            <strong>云端版本</strong>
            <pre>{{
              conflict.remote ? JSON.stringify(conflict.remote, null, 2) : '已永久删除'
            }}</pre>
          </div>
        </div>
      </div>
      <button class="button primary" @click="ui.run(resolve)">应用选择并继续同步</button>
    </div>
  </section>
</template>
