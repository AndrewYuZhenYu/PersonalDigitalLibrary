import { createApp } from 'vue';
import { createPinia } from 'pinia';
import App from './App.vue';
import { router } from './router';
import './styles/main.css';
createApp(App).use(createPinia()).use(router).mount('#app');
// Cache only public application assets. Activate updates when the user leaves.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register(`${import.meta.env.BASE_URL}sw.js`)
      .then((registration) => {
        registration.addEventListener('updatefound', () => {
          const next = registration.installing;
          next?.addEventListener('statechange', () => {
            if (next.state === 'installed' && navigator.serviceWorker.controller)
              window.dispatchEvent(new Event('pdl-update'));
          });
        });
        window.addEventListener('beforeunload', () =>
          registration.waiting?.postMessage('ACTIVATE'),
        );
      })
      .catch((error) => console.warn('离线缓存未启用', error));
  });
}
