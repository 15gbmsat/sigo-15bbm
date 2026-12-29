'use strict';
const PREFIX='sigo-shell-'+self.registration.scope+'-';
const CACHE=PREFIX+'22.1';
const FILES=['index.html','app.js','style.css','manifest.webmanifest','apple-touch-icon.png','icon-192.png','icon-512.png','icon-maskable.png'];
const url=f=>new URL(f,self.registration.scope).href;
self.addEventListener('install',e=>e.waitUntil((async()=>{const cache=await caches.open(CACHE);try{for(const f of FILES){const r=await fetch(url(f),{cache:'reload'});if(!r.ok||new URL(r.url).origin!==self.location.origin)throw Error('Asset unavailable');await cache.put(url(f),r)}await self.skipWaiting()}catch(e){await caches.delete(CACHE);throw e}})()));
self.addEventListener('activate',e=>e.waitUntil((async()=>{await Promise.all((await caches.keys()).filter(k=>k.startsWith(PREFIX)&&k!==CACHE).map(k=>caches.delete(k)));await self.clients.claim()})()));
self.addEventListener('fetch',e=>{
 const req=e.request,u=new URL(req.url);if(req.method!=='GET'||u.origin!==self.location.origin)return;
 if(req.mode==='navigate'&&(u.pathname===new URL(self.registration.scope).pathname||u.pathname===new URL(url('index.html')).pathname)){e.respondWith((async()=>{const c=await caches.open(CACHE);return await c.match(url('index.html'))||fetch(req)})());return}
 const f=FILES.find(f=>url(f)===u.href);if(f)e.respondWith((async()=>{const c=await caches.open(CACHE);return await c.match(url(f))||fetch(req)})())
});
self.addEventListener('message',e=>{if(e.data==='SHELL_READY'&&e.ports[0])e.waitUntil((async()=>{const c=await caches.open(CACHE);e.ports[0].postMessage((await Promise.all(FILES.map(f=>c.match(url(f))))).every(Boolean))})())});
