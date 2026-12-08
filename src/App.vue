<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, watch, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useLibrary } from './stores/library';
import { useUI } from './stores/ui';
import { useSync } from './stores/sync';
import { formatBytes } from './utils/core';
import Icon from './components/common/Icon.vue';
import Modal from './components/common/Modal.vue';
import CategoryNode from './components/categories/CategoryNode.vue';
import BookEditor from './components/books/BookEditor.vue';
import BookDetail from './components/books/BookDetail.vue';
import ImportWizard from './components/files/ImportWizard.vue';
import LinkImport from './components/resources/LinkImport.vue';
import BackupDialog from './components/common/BackupDialog.vue';
const store = useLibrary(),
  ui = useUI(),
  sync = useSync(),
  route = useRoute(),
  router = useRouter();
const search = ref<HTMLInputElement>();
const brandIcon = `${import.meta.env.BASE_URL}icons/brand-128.png`;
const updateAvailable = ref(false);
const roots = computed(() => store.categoryTree.children.get(null) || []);
const navigation = [
  { to: '/', label: '书库总览', icon: 'LayoutDashboard' },
  { to: '/library', label: '全部书籍', icon: 'Library' },
  { to: '/library?filter=recent', label: '最近添加', icon: 'Clock3' },
  { to: '/library?filter=favorite', label: '我的收藏', icon: 'Star' },
  { to: '/reading', label: '阅读与书单', icon: 'BookMarked' },
];
const tools = [
  { to: '/files', label: '文件管理', icon: 'Files' },
  { to: '/duplicates', label: '重复检测', icon: 'ScanLine' },
  { to: '/resources', label: '资源管理', icon: 'Cloud' },
  { to: '/devices', label: '设备管理', icon: 'Monitor' },
];
watch(
  () => ui.prefs,
  () => {
    localStorage.setItem('pdl-preferences', JSON.stringify(ui.prefs));
    const dark =
      ui.prefs.theme === 'dark' ||
      (ui.prefs.theme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    document.documentElement.style.fontSize = ui.prefs.fontSize + 'px';
    document.documentElement.dataset.density = ui.prefs.density;
  },
  { deep: true, immediate: true },
);
const themeMedia = matchMedia('(prefers-color-scheme: dark)');
function systemTheme() {
  if (ui.prefs.theme === 'system')
    document.documentElement.dataset.theme = themeMedia.matches ? 'dark' : 'light';
}
watch(
  () => route.fullPath,
  () => (ui.mobileNav = false),
);
function searchNow() {
  if (ui.query.trim() && route.path !== '/library') router.push('/library');
}
function shortcut(e: KeyboardEvent) {
  if ((e.ctrlKey || e.metaKey) && e.key === 'k') {
    e.preventDefault();
    search.value?.focus();
  }
  if ((e.ctrlKey || e.metaKey) && e.key === 'i') {
    e.preventDefault();
    ui.importOpen = true;
  }
}
function resize(e: PointerEvent) {
  const start = e.clientX,
    initial = ui.prefs.sidebar;
  const move = (ev: PointerEvent) =>
    (ui.prefs.sidebar = Math.max(210, Math.min(350, initial + ev.clientX - start)));
  const end = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', end);
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', end, { once: true });
}
onMounted(() => {
  store.init();
  void sync.start();
  window.addEventListener('keydown', shortcut);
  themeMedia.addEventListener('change', systemTheme);
  window.addEventListener('pdl-update', () => (updateAvailable.value = true));
});
onBeforeUnmount(() => {
  window.removeEventListener('keydown', shortcut);
  themeMedia.removeEventListener('change', systemTheme);
});
</script>
<template>
  <div
    class="app-shell"
    :class="{ 'sidebar-collapsed': ui.prefs.collapsed, 'nav-open': ui.mobileNav }"
    :style="{ '--sidebar-width': ui.prefs.sidebar + 'px' }"
  >
    <button
      v-if="ui.mobileNav"
      class="nav-overlay"
      aria-label="关闭导航"
      @click="ui.mobileNav = false"
    />
    <aside class="sidebar">
      <RouterLink class="brand" to="/" aria-label="藏书库 · 个人数字图书馆"
        ><div class="brand-icon"><img :src="brandIcon" alt="" width="52" height="52" /></div>
        <div class="brand-copy">
          <strong>藏书库<span>PERSONAL LIBRARY</span></strong>
        </div></RouterLink
      >
      <nav aria-label="主要导航">
        <RouterLink
          v-for="item in navigation"
          :key="item.to"
          :to="item.to"
          class="nav-link"
          :class="{ active: route.fullPath === item.to }"
          :title="item.label"
          ><Icon :name="item.icon" /><span>{{ item.label }}</span
          ><small v-if="item.to === '/library'">{{ store.stats.books }}</small></RouterLink
        >
        <div class="nav-section-label">
          <span>知识分类</span
          ><RouterLink to="/categories" aria-label="管理分类"
            ><Icon name="Plus" :size="16"
          /></RouterLink>
        </div>
        <div v-if="!ui.prefs.collapsed" class="sidebar-categories">
          <CategoryNode v-for="c in roots" :key="c.id" :category="c" /><RouterLink
            v-if="!roots.length"
            class="category-empty"
            to="/categories"
            ><Icon name="Folder" :size="16" />建立知识分类</RouterLink
          ><RouterLink to="/categories" class="manage-categories"
            >管理全部分类 <Icon name="ArrowUpRight" :size="13"
          /></RouterLink>
        </div>
        <div class="nav-section-label"><span>书库工具</span></div>
        <RouterLink
          v-for="item in tools"
          :key="item.to"
          :to="item.to"
          class="nav-link"
          :class="{ active: route.path === item.to }"
          :title="item.label"
          ><Icon :name="item.icon" /><span>{{ item.label }}</span></RouterLink
        >
      </nav>
      <div class="sidebar-bottom">
        <div class="local-note">
          <Icon name="ShieldCheck" :size="20" />
          <div>
            <strong>本地优先，私密安心</strong
            ><span>{{ sync.uid ? '馆藏元数据已连接 Firebase' : '馆藏数据保存在此浏览器' }}</span>
          </div>
        </div>
        <RouterLink class="nav-link" to="/trash" title="回收站"
          ><Icon name="Trash2" /><span>回收站</span></RouterLink
        ><RouterLink class="nav-link" to="/settings" title="设置中心"
          ><Icon name="Settings2" /><span>设置中心</span></RouterLink
        ><button
          class="collapse-button"
          @click="ui.prefs.collapsed = !ui.prefs.collapsed"
          :aria-label="ui.prefs.collapsed ? '展开导航' : '折叠导航'"
        >
          <Icon :name="ui.prefs.collapsed ? 'Menu' : 'PanelLeftClose'" /><span>收起侧栏</span
          ><small>v1.0</small>
        </button>
      </div>
      <div class="sidebar-resizer" @pointerdown="resize" />
    </aside>
    <div class="main-shell">
      <header class="topbar">
        <div class="breadcrumbs">
          <button
            class="icon-button mobile-menu"
            aria-label="打开导航"
            @click="ui.mobileNav = true"
          >
            <Icon name="Menu" /></button
          ><span>我的图书馆</span><Icon name="ChevronRight" :size="13" /><strong>{{
            route.meta.title
          }}</strong>
        </div>
        <div class="global-search">
          <Icon name="Search" :size="17" /><input
            ref="search"
            v-model="ui.query"
            aria-label="全局搜索"
            placeholder="搜索书名、作者、ISBN、文件…"
            @input="searchNow"
          /><button
            v-if="ui.query"
            class="icon-button"
            aria-label="清除搜索"
            @click="ui.query = ''"
          >
            <Icon name="X" :size="14" /></button
          ><kbd>Ctrl K</kbd>
        </div>
        <div class="top-actions">
          <a
            class="homepage-link"
            href="https://andrewyuzhenyu.github.io/"
            target="_blank"
            rel="noopener noreferrer"
            title="打开个人主页"
            aria-label="打开个人主页（新标签页）"
            ><Icon name="ExternalLink" :size="16" /><span>个人主页</span></a
          >
          <RouterLink
            class="local-status"
            to="/settings"
            :title="sync.progress || sync.message || '同步设置'"
            ><i />{{
              sync.uid
                ? sync.status === 'idle'
                  ? sync.lastSync
                    ? '云端已同步'
                    : '云端已连接'
                  : sync.status === 'syncing'
                    ? sync.progressCounts?.total
                      ? `同步 ${sync.progressCounts.done}/${sync.progressCounts.total}`
                      : '同步中…'
                    : '同步需处理'
                : '本地书库'
            }}</RouterLink
          ><button
            class="icon-button"
            aria-label="切换深色模式"
            @click="ui.prefs.theme = ui.prefs.theme === 'dark' ? 'light' : 'dark'"
          >
            <Icon :name="ui.prefs.theme === 'dark' ? 'Sun' : 'Moon'" /></button
          ><RouterLink class="avatar" to="/settings" title="书库设置" aria-label="书库设置"
            ><img :src="brandIcon" alt="" width="42" height="42"
          /></RouterLink>
        </div>
      </header>
      <div v-if="updateAvailable" class="update-banner">
        新版本已准备好。完成当前操作后刷新页面即可更新。<button @click="updateAvailable = false">
          稍后
        </button>
      </div>
      <main v-if="store.error" class="page">
        <div class="callout danger">数据库无法打开：{{ store.error }}。请检查浏览器存储权限。</div>
      </main>
      <main v-else-if="!store.ready" class="loading-page">正在打开本地图书馆…</main>
      <main v-else class="page"><RouterView /></main>
      <footer class="app-footer">
        <span><Icon name="ShieldCheck" :size="13" />数据保存在本地 · 不上传原始文件</span
        ><span
          >{{ formatBytes(store.stats.uniqueBytes) }} 馆藏文件 ·
          {{ store.stats.devices }} 台登记设备</span
        >
      </footer>
    </div>
  </div>
  <div class="toast-stack" aria-live="polite">
    <div v-for="toast in ui.toasts" :key="toast.id" class="toast" :class="{ error: toast.error }">
      <Icon :name="toast.error ? 'AlertCircle' : 'CheckCircle2'" /><span>{{ toast.text }}</span
      ><button
        v-if="toast.undo"
        class="text-button"
        @click="
          ui.run(toast.undo, '操作已撤销');
          ui.toasts = ui.toasts.filter((t) => t.id !== toast.id);
        "
      >
        撤销</button
      ><button
        class="icon-button"
        aria-label="关闭提示"
        @click="ui.toasts = ui.toasts.filter((t) => t.id !== toast.id)"
      >
        <Icon name="X" :size="14" />
      </button>
    </div>
  </div>
  <BookEditor
    v-if="ui.editorId !== null"
    :id="ui.editorId"
    @close="ui.editorId = null"
  /><BookDetail v-if="ui.detailId" :id="ui.detailId" @close="ui.detailId = null" /><ImportWizard
    v-if="ui.importOpen"
    @close="ui.importOpen = false"
  /><LinkImport v-if="ui.linksOpen" @close="ui.linksOpen = false" /><BackupDialog
    v-if="ui.backupOpen"
    @close="ui.backupOpen = false"
  /><Modal v-if="ui.confirmation" :title="ui.confirmation.title" @close="ui.resolveConfirm(false)"
    ><p class="confirm-message">{{ ui.confirmation.message }}</p>
    <template #footer
      ><button class="button" @click="ui.resolveConfirm(false)">取消</button
      ><button class="button primary" @click="ui.resolveConfirm(true)">确认操作</button></template
    ></Modal
  >
</template>
