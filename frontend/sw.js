/**
 * Offline-Resilient Service Worker (v2 - Network-First Strategy).
 * Always fetches fresh app code, mpf_universe.json, and market_factors_latest.json when online,
 * updating cache seamlessly and falling back to cache only when offline.
 */
const CACHE_NAME = 'hk-mpf-quant-pwa-v5';
const APP_SHELL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icons/icon.svg',
  './styles/main.css',
  './data/mpf_universe.json',
  './data/market_factors_latest.json',
  './data/scoring_backtest_2y.json',
  './data/monthly_rebalance_backtest_2y.json',
  './src/constants.js',
  './src/clock.js',
  './src/storage.js',
  './src/charts.js',
  './src/engines/lookthrough.js',
  './src/engines/rebalance.js',
  './src/engines/shock.js',
  './src/engines/scoring.js',
  './src/tabs/dashboard.js',
  './src/tabs/holdings.js',
  './src/tabs/rebalance.js',
  './src/tabs/rapidResponse.js',
  './src/tabs/scoring.js',
  './src/app.js'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;

  // Network-First: ensures latest daily NAVs, market factors, and UI code load immediately on reload
  event.respondWith(
    fetch(event.request, { cache: 'no-cache' })
      .then((response) => {
        if (response && response.status === 200 && response.type === 'basic') {
          const clone = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
        }
        return response;
      })
      .catch(() => caches.match(event.request))
  );
});
