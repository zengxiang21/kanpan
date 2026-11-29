// 雷/利好跨模块气泡（2026-11-17）：共享 /api/riskcalendar 的 riskMap，各模块按 code 取气泡
// 用法：const riskMap = useRiskMap(); 然后 <RiskBubble code={code} riskMap={riskMap} />
// 气泡：🔴 重雷（sev2）/ 🟡 轻 / 🟢 利好；tooltip 列明细。数据 5 分钟共享缓存。
import { useEffect, useState } from 'react';

let cache = { at: 0, map: null, promise: null };

function load() {
  if (cache.map && Date.now() - cache.at < 5 * 60_000) return Promise.resolve(cache.map);
  if (cache.promise) return cache.promise;
  cache.promise = fetch('/api/riskcalendar?days=14')
    .then((r) => r.json())
    .then((d) => {
      cache.map = d?.riskMap || {};
      cache.at = Date.now();
      cache.promise = null;
      return cache.map;
    })
    .catch(() => { cache.promise = null; return {}; });
  return cache.promise;
}

export function useRiskMap() {
  const [map, setMap] = useState(cache.map || null);
  useEffect(() => {
    let stop = false;
    load().then((m) => { if (!stop) setMap(m); });
    const t = setInterval(() => load().then((m) => { if (!stop) setMap(m); }), 300_000);
    return () => { stop = true; clearInterval(t); };
  }, []);
  return map;
}

export function riskOf(riskMap, code) {
  return riskMap?.[code] || null;
}

/** 气泡组件：stock 行内一枚。sev2=🔴重雷 / sev1=🟡 / good=🟢利好；无风险不渲染 */
export function RiskBubble({ code, riskMap, size = 11 }) {
  const [tip, setTip] = useState(false);
  const r = riskOf(riskMap, code);
  if (!r) return null;
  const worst = r.items.find((x) => x.sev === 2) || r.items[0];
  const bad = r.bad;
  // 融资重仓类气泡显示「融资高危」，其余雷显示「雷」
  // 融资重仓类气泡显示「融资高危/融资重仓」，其余雷显示「雷」
  const label = bad ? (worst.kind?.includes('融资') ? (worst.sev >= 2 ? '融资高危' : '融资重仓') : '雷') : '利好';
  const cls = bad ? (r.worst >= 2 ? 'lb lb-high' : 'lb lb-warn') : 'lb lb-green';
  return (
    <span className={cls} style={{ cursor: 'help', fontSize: size, fontWeight: 700, padding: '1px 6px', borderRadius: 8 }}
      onClick={(e) => { e.stopPropagation(); setTip((v) => !v); }} title={r.label}>
      {bad ? '⚡' : '✨'}{label}{r.items.length > 1 ? `×${r.items.length}` : ''}
      {tip && (
        <span style={{ position: 'absolute', zIndex: 30, display: 'block', maxWidth: 260, textAlign: 'left',
          background: 'var(--panel)', border: '1px solid var(--border)', borderRadius: 6, padding: '6px 8px',
          fontSize: 10, color: 'var(--text)', boxShadow: '0 4px 12px rgba(0,0,0,.4)', whiteSpace: 'normal' }}>
          {r.items.map((x, i) => (
            <div key={i} style={{ marginBottom: 2 }}>
              <b className={x.dir === 'bad' ? 'down' : 'up'}>{x.kind}</b> {String(x.date).slice(5)} · <span className="muted">{x.detail}</span>
            </div>
          ))}
        </span>
      )}
    </span>
  );
}
