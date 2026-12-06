import { defineStore } from 'pinia';
import { ref, shallowRef } from 'vue';
import { db } from '../database/db';
import { createBackup, snapshot, validateBackup } from '../services/backup';
import {
  planSync,
  syncTables,
  type SyncConflict,
  type SyncResolution,
  type SyncTable,
} from '../services/sync-core';
import type { FirebaseClient, FirebaseConfig } from '../services/firebase-client';
import { defaultFirebaseConfig } from '../services/firebase-default';
import { errorMessage } from '../utils/core';

interface Checkpoint {
  cursorMs: number;
  hashes: Record<string, string>;
}
const CONFIG_KEY = 'pdl-firebase-config';
function savedConfig(): FirebaseConfig | null {
  try {
    const raw = localStorage.getItem(CONFIG_KEY);
    return raw ? (JSON.parse(raw) as FirebaseConfig) : defaultFirebaseConfig;
  } catch {
    return defaultFirebaseConfig;
  }
}
function title(record: Record<string, unknown> | null, id: string) {
  return String(record?.title || record?.name || record?.filename || id);
}
async function thumbnailDataUrl(blob: Blob): Promise<string> {
  let source = blob;
  try {
    const bitmap = await createImageBitmap(blob);
    const ratio = Math.min(1, 600 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * ratio));
    canvas.height = Math.max(1, Math.round(bitmap.height * ratio));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('无法处理封面');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    source = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        (result) => (result ? resolve(result) : reject(new Error('封面压缩失败'))),
        'image/jpeg',
        0.75,
      ),
    );
  } catch {
    if (blob.size > 500_000 || !['image/jpeg', 'image/png', 'image/webp'].includes(blob.type))
      throw new Error('封面无法转换为云端缩略图，请重新上传 JPG/PNG/WebP 封面');
  }
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(source);
  });
}

export const useSync = defineStore('sync', () => {
  const config = ref<FirebaseConfig | null>(savedConfig());
  const email = ref('');
  const uid = ref('');
  const status = ref<
    | 'unconfigured'
    | 'signed-out'
    | 'idle'
    | 'syncing'
    | 'offline'
    | 'conflict'
    | 'account-mismatch'
    | 'error'
  >(config.value ? 'signed-out' : 'unconfigured');
  const message = ref('');
  const conflicts = ref<SyncConflict[]>([]);
  const lastSync = ref(0);
  const progress = ref('');
  const client = shallowRef<FirebaseClient | null>(null);
  let unsubscribeAuth: (() => void) | undefined;
  let unsubscribeSignal: (() => void) | undefined;
  let interval: number | undefined;
  let debounce: number | undefined;
  let starting: Promise<void> | null = null;
  let listenersAttached = false;
  let busy = false;

  function scope() {
    return config.value && uid.value ? `${config.value.projectId}:${uid.value}` : '';
  }
  function checkpointKey(account: string) {
    return `firebaseCheckpoint:${account}`;
  }
  async function checkpoint(account: string): Promise<Checkpoint> {
    const value = (await db.settings.get(checkpointKey(account)))?.value as Checkpoint | undefined;
    if (
      !value ||
      !Number.isFinite(value.cursorMs) ||
      !value.hashes ||
      typeof value.hashes !== 'object'
    )
      return { cursorMs: 0, hashes: {} };
    return value;
  }
  async function saveCheckpoint(account: string, value: Checkpoint) {
    await db.settings.put({ key: checkpointKey(account), value });
  }
  async function accountIsBound(account: string) {
    const bound = (await db.settings.get('firebaseBoundAccount'))?.value as string | undefined;
    if (bound && bound !== account) {
      status.value = 'account-mismatch';
      message.value =
        '此浏览器已连接过另一个 Firebase 账号。请确认是否要将当前本地书库复制到此账号。';
      return false;
    }
    if (!bound) await db.settings.put({ key: 'firebaseBoundAccount', value: account });
    return true;
  }
  async function bindCurrentAccount() {
    if (!uid.value) throw new Error('请先登录 Firebase');
    await db.settings.put({ key: 'firebaseBoundAccount', value: scope() });
    status.value = 'idle';
    message.value = '';
    await sync();
  }
  function schedule() {
    if (!uid.value || status.value === 'account-mismatch' || status.value === 'conflict') return;
    clearTimeout(debounce);
    debounce = window.setTimeout(() => void sync(), 1800);
  }
  function start(): Promise<void> {
    if (!config.value || client.value) return Promise.resolve();
    if (starting) return starting;
    starting = initialize().finally(() => (starting = null));
    return starting;
  }
  async function initialize() {
    try {
      const { FirebaseClient, validateFirebaseConfig } =
        await import('../services/firebase-client');
      config.value = validateFirebaseConfig(config.value);
      const instance = new FirebaseClient(config.value);
      client.value = instance;
      unsubscribeAuth = instance.onAuth((user) => {
        if (client.value !== instance) return;
        unsubscribeSignal?.();
        uid.value = user?.uid || '';
        email.value = user?.email || '';
        lastSync.value = 0;
        conflicts.value = [];
        status.value = user ? 'idle' : 'signed-out';
        if (user) {
          void db.settings
            .get(`firebaseLastSync:${scope()}`)
            .then((row) => {
              if (uid.value === user.uid) lastSync.value = Number(row?.value) || 0;
            })
            .catch(() => {});
          unsubscribeSignal = instance.listen(user.uid, schedule);
          schedule();
        }
      });
      if (!interval) interval = window.setInterval(schedule, 120_000);
      if (!listenersAttached) {
        window.addEventListener('online', schedule);
        window.addEventListener('focus', schedule);
        listenersAttached = true;
      }
    } catch (error) {
      status.value = 'error';
      message.value = errorMessage(error);
    }
  }
  async function configure(value: FirebaseConfig) {
    const { saveFirebaseConfig } = await import('../services/firebase-client');
    if (starting) await starting;
    const next = saveFirebaseConfig(value);
    unsubscribeAuth?.();
    unsubscribeSignal?.();
    if (client.value) await client.value.dispose();
    client.value = null;
    uid.value = '';
    email.value = '';
    config.value = next;
    status.value = 'signed-out';
    await start();
  }
  async function login(value: string, password: string, register = false) {
    if (!client.value) await start();
    if (!client.value) throw new Error(message.value || 'Firebase 尚未配置');
    if (register) await client.value.register(value.trim(), password);
    else await client.value.login(value.trim(), password);
  }
  async function resetPassword(value: string) {
    if (!client.value) throw new Error('请先配置 Firebase');
    await client.value.resetPassword(value.trim());
  }
  async function logout() {
    await client.value?.logout();
    status.value = 'signed-out';
    progress.value = '';
  }
  async function sync(resolutions: Record<string, SyncResolution> = {}) {
    if (!client.value || !uid.value || busy || status.value === 'account-mismatch') return;
    if (!navigator.onLine) {
      status.value = 'offline';
      message.value = '当前离线，本地修改会在恢复网络后重试';
      return;
    }
    busy = true;
    const currentUid = uid.value;
    const currentScope = scope();
    const currentClient = client.value;
    status.value = 'syncing';
    message.value = '';
    progress.value = '读取两端变更…';
    try {
      if (!(await accountIsBound(currentScope))) return;
      const point = await checkpoint(currentScope);
      const local = await createBackup();
      const cloud = await currentClient.readChanges(currentUid, point.cursorMs);
      if (scope() !== currentScope) return;
      const plan = await planSync(local.data, cloud.records, point.hashes, resolutions);
      if (plan.conflicts.length) {
        conflicts.value = plan.conflicts;
        status.value = 'conflict';
        message.value = `${plan.conflicts.length} 条记录在两端都被修改，请逐条选择版本后继续。`;
        return;
      }
      // Validate the complete resulting graph before changing any local table.
      const combined = structuredClone(local);
      for (const action of plan.pulls) {
        const rows = combined.data[action.table] as Record<string, unknown>[];
        const index = rows.findIndex((row) => row.id === action.id);
        if (index >= 0) rows.splice(index, 1);
        if (action.record) rows.push(action.record);
      }
      validateBackup(combined);
      if (plan.pulls.length && !point.cursorMs && local.data.books.length)
        await snapshot('首次 Firebase 合并前快照');
      progress.value = `接收 ${plan.pulls.length} 条云端记录…`;
      const original = new Map<string, unknown>();
      for (const action of [...plan.pulls, ...plan.pushes])
        original.set(
          action.key,
          (local.data[action.table] as Record<string, unknown>[]).find(
            (row) => row.id === action.id,
          ),
        );
      const next: Checkpoint = {
        cursorMs: cloud.cursorMs,
        hashes: { ...point.hashes, ...plan.acknowledged },
      };
      await db.transaction(
        'rw',
        [...syncTables.map((table) => db.table(table)), db.settings],
        async () => {
          if (scope() !== currentScope) throw new Error('登录账号已变化，请重新同步');
          for (const action of [...plan.pulls, ...plan.pushes]) {
            const current = await db.table(action.table).get(action.id);
            if (JSON.stringify(current) !== JSON.stringify(original.get(action.key)))
              throw new Error('本地记录在同步期间改变，请重新同步');
          }
          for (const action of plan.pulls) {
            if (action.record) await db.table(action.table).put(action.record);
            else await db.table(action.table).delete(action.id);
          }
          await db.settings.put({ key: checkpointKey(currentScope), value: next });
        },
      );
      if (scope() !== currentScope) throw new Error('登录账号已变化，请重新同步');
      let uploaded = 0;
      progress.value = `上传 0 / ${plan.pushes.length} 条记录…`;
      await currentClient.push(currentUid, plan.pushes, async (done, total) => {
        for (const action of plan.pushes.slice(uploaded, done))
          next.hashes[action.key] = action.hash;
        uploaded = done;
        await saveCheckpoint(currentScope, next);
        progress.value = `上传 ${done} / ${total} 条记录…`;
      });
      progress.value = '同步封面缩略图…';
      const coversUploaded = await syncCovers(currentClient, currentUid, currentScope);
      if (coversUploaded) await currentClient.announce(currentUid);
      conflicts.value = [];
      lastSync.value = Date.now();
      await db.settings.put({ key: `firebaseLastSync:${currentScope}`, value: lastSync.value });
      status.value = 'idle';
      progress.value = '';
      message.value = `已同步：接收 ${plan.pulls.length} 条，上传 ${plan.pushes.length} 条`;
    } catch (error) {
      status.value = 'error';
      message.value = errorMessage(error);
      progress.value = '';
    } finally {
      busy = false;
    }
  }
  async function syncCovers(currentClient: FirebaseClient, currentUid: string, account: string) {
    const key = `firebaseCovers:${account}`;
    const done = new Set(((await db.settings.get(key))?.value as string[]) || []);
    const ids = new Set(
      (await db.books.toArray()).map((book) => book.coverId).filter((id): id is string => !!id),
    );
    let uploaded = 0;
    for (const id of ids) {
      if (scope() !== account) throw new Error('登录账号已变化，请重新同步');
      const local = await db.covers.get(id);
      if (local && done.has(id)) continue;
      const remote = await currentClient.readCover(currentUid, id);
      if (remote && !local) {
        if (
          !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(remote) ||
          remote.length > 750_000
        )
          throw new Error(`云端封面格式无效：${id}`);
        const blob = await (await fetch(remote)).blob();
        await db.covers.put({ id, blob });
      } else if (!remote && local) {
        const dataUrl = await thumbnailDataUrl(local.blob);
        await currentClient.writeCover(currentUid, id, dataUrl);
        uploaded++;
      }
      if (remote || local) done.add(id);
    }
    await db.settings.put({ key, value: [...done] });
    return uploaded;
  }
  function conflictTitle(conflict: SyncConflict) {
    return title(conflict.local || conflict.remote, conflict.id);
  }
  return {
    config,
    email,
    uid,
    status,
    message,
    conflicts,
    lastSync,
    progress,
    start,
    configure,
    login,
    resetPassword,
    logout,
    sync,
    bindCurrentAccount,
    conflictTitle,
  };
});
