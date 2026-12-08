import { defineConfig, type Plugin } from 'vite';
import vue from '@vitejs/plugin-vue';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

function offlineShell(): Plugin {
  return {
    name: 'pdl-offline-shell',
    apply: 'build',
    generateBundle(_, bundle) {
      const paths = [
        ...new Set([
          './',
          './index.html',
          './manifest.webmanifest',
          './icons/brand-64.png',
          './icons/brand-128.png',
          './icons/icon-180.png',
          './icons/icon-192.png',
          './icons/icon-512.png',
          ...Object.keys(bundle)
            .filter((x) => !x.endsWith('.map'))
            .map((x) => './' + x),
        ]),
      ];
      const fingerprint = createHash('sha256')
        .update('cache-first-shell-v2')
        .update(JSON.stringify(paths));
      for (const asset of [
        'manifest.webmanifest',
        'icons/brand-64.png',
        'icons/brand-128.png',
        'icons/icon-180.png',
        'icons/icon-192.png',
        'icons/icon-512.png',
      ])
        fingerprint.update(readFileSync(resolve(process.cwd(), 'public', asset)));
      const version = fingerprint.digest('hex').slice(0, 12);
      this.emitFile({
        type: 'asset',
        fileName: 'sw.js',
        source: `
const CACHE='pdl-shell-${version}';
const ASSETS=${JSON.stringify(paths)};
self.addEventListener('install',event=>event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(ASSETS))));
self.addEventListener('message',event=>{if(event.data==='ACTIVATE')self.skipWaiting()});
self.addEventListener('activate',event=>event.waitUntil((async()=>{await self.clients.claim();const keys=(await caches.keys()).filter(k=>k.startsWith('pdl-shell-'));for(const key of keys.slice(0,-2))await caches.delete(key)})()));
self.addEventListener('fetch',event=>{const request=event.request;if(request.method!=='GET'||new URL(request.url).origin!==self.location.origin)return;event.respondWith((async()=>{const cache=await caches.open(CACHE);if(request.mode==='navigate'){const shell=await cache.match(new URL('./index.html',self.location).href,{ignoreVary:true});if(shell)return shell;try{return await fetch(request)}catch{return Response.error()}}return await cache.match(request,{ignoreVary:true})||fetch(request)})())});
`,
      });
    },
  };
}
export default defineConfig({
  optimizeDeps: {
    include: [
      'hash-wasm',
      'fuse.js',
      'pdfjs-dist',
      'read-excel-file/browser',
      'write-excel-file/browser',
      'firebase/app',
      'firebase/auth',
      'firebase/firestore',
    ],
  },
  base: process.env.BASE_PATH || './',
  plugins: [vue(), offlineShell()],
  worker: { format: 'es' },
  build: { chunkSizeWarningLimit: 1700 },
});
