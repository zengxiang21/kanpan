// SSE 订阅：自动重连 + 首次快照兜底；GitHub Pages 云端模式读取每日静态快照
import { CLOUD } from './api.js';

export function connect(onData, onStatus) {
  if (CLOUD) {
    fetch('/cloud/data.json')
      .then((r) => r.json())
      .then((json) => {
        onData({ type: 'snapshot', tick: json.snapshot?.tick, pools: json.snapshot?.pools, updatedAt: json.generatedAt, tradingDay: json.tradingDay });
        onStatus?.(true);
      })
      .catch(() => onStatus?.(false));
    return () => {};
  }
  let es = null;
  let closed = false;

  const open = () => {
    if (closed) return;
    es = new EventSource('/api/stream');
    es.onopen = () => onStatus?.(true);
    es.addEventListener('data', (e) => {
      try {
        onData(JSON.parse(e.data));
      } catch {
        /* 忽略坏帧 */
      }
    });
    es.onerror = () => {
      onStatus?.(false);
      es.close();
      setTimeout(open, 3000);
    };
  };

  // 先拉一次快照，SSE 建立前也有数据可看。
  // 失败不能静默吞掉：重试 2 次，仍失败则上报，由 App 显示可见提示（避免整页长期「连接行情服务中…」）
  const loadSnapshot = (attempt = 0) => {
    if (closed) return;
    fetch('/api/snapshot')
      .then((r) => { if (!r.ok) throw new Error('snapshot HTTP ' + r.status); return r.json(); })
      .then((json) => onData({ type: 'snapshot', ...json }))
      .catch(() => {
        if (closed) return;
        if (attempt < 2) setTimeout(() => loadSnapshot(attempt + 1), 1500 * (attempt + 1));
        else onData({ type: 'snapshot-error' });
      });
  };
  loadSnapshot();

  open();
  return () => {
    closed = true;
    es?.close();
  };
}
