// 打板浮窗：全局悬浮的高频打板监控（左下角，与右下角警铃错开）
// 解决「打板监控需要高频看但得切页」的痛点：任何页面都能看到核心计数，
// 展开即见实时变化（新涨停/新炸板/封单骤减）+ 触板 + 高危，一键跳完整页。
import { useEffect, useRef, useState } from 'react';
import { api, CLOUD } from '../lib/api.js';

export default function BanFloat({ onOpenPage, onOpenStock }) {
  const [d, setD] = useState(null);
  const [open, setOpen] = useState(false);
  const prev = useRef({ zb: null, zt: null });
  const [flash, setFlash] = useState({ zb: 0, zt: 0 });

  useEffect(() => {
    let stop = false;
    const load = async () => {
      try {
        const j = await api('ban');
        if (!stop && j && !j.error) {
          const s = j.stats || {};
          // 计数上升 → 闪烁提示（炸板红闪/涨停绿闪）
          if (prev.current.zb != null && s.zbCount > prev.current.zb) {
            setFlash((f) => ({ ...f, zb: Date.now() }));
            setTimeout(() => setFlash((f) => ({ ...f, zb: 0 })), 4000);
          }
          if (prev.current.zt != null && s.ztCount > prev.current.zt) {
            setFlash((f) => ({ ...f, zt: Date.now() }));
            setTimeout(() => setFlash((f) => ({ ...f, zt: 0 })), 4000);
          }
          prev.current = { zb: s.zbCount, zt: s.ztCount };
          setD(j);
        }
      } catch { /* 下轮重试 */ }
    };
    load();
    if (CLOUD) return () => { stop = true; };
    const t = setInterval(load, 15_000);
    return () => { stop = true; clearInterval(t); };
  }, []);

  const s = d?.stats || {};
  const ch = d?.changes || {};
  const hasChange = (ch.newZt?.length || 0) + (ch.newZb?.length || 0) + (ch.sealDrop?.length || 0) > 0;

  return (
    <>
      <button
        className={`ban-float ${open ? 'ban-float-open' : ''}`}
        onClick={() => setOpen((o) => !o)}
        title="打板监控 · 高频浮窗（点击展开）"
      >
        🔥<span className="up">{s.ztCount ?? '-'}</span>
        <span className="ban-float-sep">/</span>
        <span className={`down ${flash.zb ? 'pulse' : ''}`}>💀{s.zbCount ?? '-'}</span>
        <span className="ban-float-h">{s.maxLianban ?? 0}板</span>
        {s.approachingCount > 0 && <span className="ban-float-ap">触板{s.approachingCount}</span>}
        {hasChange && <em className="ban-float-dot" />}
      </button>

      {open && (
        <div className="ban-float-panel">
          <div className="ban-float-head">
            <b>打板监控</b>
            <span className="muted">15 秒刷新 · 与完整页同源</span>
            <button className="mini" onClick={() => onOpenPage?.('ban')}>完整页 →</button>
          </div>

          <div className="ban-float-changes">
            {ch.newZt?.length > 0 && (
              <div className="up">▲ 新涨停 {ch.newZt.length} 只：{ch.newZt.slice(0, 4).map((x) => `${x.name}${x.lianban > 1 ? x.lianban + '板' : ''}`).join('、')}</div>
            )}
            {ch.newZb?.length > 0 && (
              <div className="down">▼ 新炸板 {ch.newZb.length} 只：{ch.newZb.slice(0, 4).map((x) => x.name).join('、')}</div>
            )}
            {ch.sealDrop?.length > 0 && (
              <div className="warn">⚠ 封单骤减：{ch.sealDrop.slice(0, 4).map((x) => `${x.name}-${x.dropPct}%`).join('、')}</div>
            )}
            {!hasChange && <div className="muted">本轮无新变化（计数上升时自动闪烁）</div>}
          </div>

          <div className="ban-float-sec">
            <span className="k">触板监控（逼近涨停未板）</span>
            <div className="ban-chips">
              {(d?.approaching || []).slice(0, 6).map((x) => (
                <button key={x.code} className="ban-chip up" onClick={() => onOpenStock?.(x.code, x.name)} title="点击看 K 线">
                  {x.name} <b>{x.pct}%</b>
                </button>
              ))}
              {!d?.approaching?.length && <span className="muted">暂无（盘中实时）</span>}
            </div>
          </div>

          <div className="ban-float-sec">
            <span className="k">炸板高危（持仓者盯）</span>
            <div className="ban-chips">
              {(d?.risk || []).slice(0, 6).map((x) => (
                <button key={x.code} className="ban-chip down" onClick={() => onOpenStock?.(x.code, x.name)} title="点击看 K 线">
                  {x.name} 炸{x.zhaCount}次
                </button>
              ))}
              {!d?.risk?.length && <span className="muted">暂无炸板</span>}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
