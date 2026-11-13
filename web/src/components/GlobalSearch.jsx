// Ctrl+K 全局搜索：按功能名 / 原菜单名直达 page/tab。
// 老用户肌肉记忆（「操作手册」「盘前决策」等旧入口名）也能搜到，是入口收敛后的兜底路径。
import { useEffect, useMemo, useRef, useState } from 'react';
import { SEARCH_INDEX } from '../navigation.jsx';

export default function GlobalSearch({ open, onClose, onPick }) {
  const [q, setQ] = useState('');
  const inputRef = useRef(null);

  useEffect(() => {
    if (!open) { setQ(''); return; }
    const t = setTimeout(() => inputRef.current?.focus(), 30);
    return () => clearTimeout(t);
  }, [open]);

  const results = useMemo(() => {
    const key = q.trim().toLowerCase();
    const list = key
      ? SEARCH_INDEX.filter((x) => (x.label + ' ' + (x.sub || '')).toLowerCase().includes(key))
      : SEARCH_INDEX.slice(0, 12);
    const seen = new Set();
    return list.filter((x) => {
      const k = x.page + '/' + x.tab + '/' + x.label;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    }).slice(0, 20);
  }, [q]);

  if (!open) return null;

  return (
    <div className="search-mask" onMouseDown={onClose}>
      <div className="search-box" onMouseDown={(e) => e.stopPropagation()}>
        <input
          ref={inputRef}
          className="search-input"
          placeholder="搜索功能或页面，如「竞价」「操作手册」「龙头回流」…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') onClose();
            if (e.key === 'Enter' && results[0]) { onPick(results[0]); onClose(); }
          }}
        />
        <div className="search-results">
          {results.length === 0 && <div className="empty">没有匹配的功能</div>}
          {results.map((r, i) => (
            <button
              key={i}
              className="search-item"
              onClick={() => { onPick(r); onClose(); }}
            >
              <span className="search-item-label">{r.label}</span>
              <span className="search-item-sub">{r.sub}</span>
            </button>
          ))}
        </div>
        <div className="hint search-foot">Enter 打开第一项 · Esc 关闭 · 原菜单名也可搜到</div>
      </div>
    </div>
  );
}
