import { createRouter, createWebHashHistory } from 'vue-router';
export const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    { path: '/', component: () => import('../views/Dashboard.vue'), meta: { title: '书库总览' } },
    {
      path: '/library',
      component: () => import('../views/Library.vue'),
      meta: { title: '全部书籍' },
    },
    {
      path: '/categories',
      component: () => import('../views/Categories.vue'),
      meta: { title: '分类管理' },
    },
    { path: '/files', component: () => import('../views/Files.vue'), meta: { title: '文件管理' } },
    {
      path: '/duplicates',
      component: () => import('../views/Duplicates.vue'),
      meta: { title: '重复检测' },
    },
    {
      path: '/resources',
      component: () => import('../views/Resources.vue'),
      meta: { title: '资源管理' },
    },
    {
      path: '/devices',
      component: () => import('../views/Devices.vue'),
      meta: { title: '设备管理' },
    },
    {
      path: '/reading',
      component: () => import('../views/Reading.vue'),
      meta: { title: '阅读与书单' },
    },
    { path: '/trash', component: () => import('../views/Trash.vue'), meta: { title: '回收站' } },
    {
      path: '/history',
      component: () => import('../views/History.vue'),
      meta: { title: '变更记录' },
    },
    {
      path: '/settings',
      component: () => import('../views/Settings.vue'),
      meta: { title: '设置中心' },
    },
    { path: '/:pathMatch(.*)*', redirect: '/' },
  ],
});
