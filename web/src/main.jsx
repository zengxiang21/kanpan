import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import './styles.css';

// 服务重新构建后手机端若缓存了旧 index.html，切页懒加载旧 chunk 会触发 vite:preloadError；
// 自动硬刷新一次拉取最新资源，避免白屏/打不开（10 秒内只刷新一次防死循环）。
window.addEventListener('vite:preloadError', (ev) => {
  try {
    const k = 'kanpan.preloadReloadAt';
    const last = Number(sessionStorage.getItem(k) || 0);
    if (Date.now() - last > 10_000) {
      sessionStorage.setItem(k, String(Date.now()));
      ev.preventDefault();
      location.reload();
    }
  } catch { location.reload(); }
});

createRoot(document.getElementById('root')).render(<App />);
