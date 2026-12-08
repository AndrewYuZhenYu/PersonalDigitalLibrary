import { defineStore } from 'pinia';
import { ref, reactive, watch } from 'vue';
import { liveQuery } from 'dexie';
import { db } from '../database/db';
import { errorMessage } from '../utils/core';
export const useUI = defineStore('ui', () => {
  const importOpen = ref(false),
    editorId = ref<string | null>(null),
    detailId = ref<string | null>(null),
    linksOpen = ref(false),
    backupOpen = ref(false),
    mobileNav = ref(false),
    query = ref('');
  const toasts = ref<
    Array<{ id: number; text: string; error: boolean; undo?: () => Promise<void> }>
  >([]);
  const confirmation = ref<{ title: string; message: string } | null>(null);
  let resolver: ((v: boolean) => void) | undefined;
  const prefs = reactive({
    theme: 'system',
    fontSize: 14,
    coverSize: 170,
    density: 'comfortable',
    view: 'grid',
    sidebar: 248,
    collapsed: false,
    sort: 'createdAt',
    ...JSON.parse(localStorage.getItem('pdl-preferences') || '{}'),
  });
  let preferencesLoaded = false;
  function validatePreferences(value: Record<string, unknown>) {
    if (['system', 'light', 'dark'].includes(String(value.theme)))
      prefs.theme = String(value.theme);
    for (const [key, min, max] of [
      ['fontSize', 12, 24],
      ['coverSize', 140, 240],
      ['sidebar', 210, 350],
    ] as const)
      if (typeof value[key] === 'number')
        prefs[key] = Math.max(min, Math.min(max, value[key] as number));
    if (['grid', 'list', 'table', 'group'].includes(String(value.view)))
      prefs.view = String(value.view);
    if (['comfortable', 'compact'].includes(String(value.density)))
      prefs.density = String(value.density);
    if (typeof value.collapsed === 'boolean') prefs.collapsed = value.collapsed;
    if (typeof value.sort === 'string') prefs.sort = value.sort;
  }
  liveQuery(() => db.settings.get('preferences')).subscribe({
    next: (row) => {
      if (row) validatePreferences(row.value as Record<string, unknown>);
      if (!preferencesLoaded && !row)
        db.settings
          .put({ key: 'preferences', value: JSON.parse(JSON.stringify(prefs)) })
          .catch(() => {});
      preferencesLoaded = true;
    },
    error: () => {},
  });
  watch(
    prefs,
    () => {
      if (preferencesLoaded)
        db.settings
          .put({ key: 'preferences', value: JSON.parse(JSON.stringify(prefs)) })
          .catch(() => {});
    },
    { deep: true },
  );
  function notify(text: string, error = false, undo?: () => Promise<void>) {
    const id = Date.now() + Math.random();
    toasts.value.push({ id, text, error, undo });
    setTimeout(() => {
      toasts.value = toasts.value.filter((t) => t.id !== id);
    }, 6500);
  }
  async function run<T>(work: () => Promise<T>, message?: string): Promise<T | undefined> {
    try {
      const result = await work();
      if (message) notify(message);
      return result;
    } catch (e) {
      notify(errorMessage(e), true);
      return undefined;
    }
  }
  function confirm(title: string, message: string): Promise<boolean> {
    confirmation.value = { title, message };
    return new Promise((r) => (resolver = r));
  }
  function resolveConfirm(value: boolean) {
    confirmation.value = null;
    resolver?.(value);
  }
  return {
    importOpen,
    editorId,
    detailId,
    linksOpen,
    backupOpen,
    mobileNav,
    query,
    prefs,
    toasts,
    notify,
    run,
    confirmation,
    confirm,
    resolveConfirm,
  };
});
