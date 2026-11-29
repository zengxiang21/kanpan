import { useState } from 'react';
import { useFlash } from '../lib/useFlash.js';
import { fmtPrice, fmtPct, pctCls, fmtAmount } from '../lib/format.js';
import CandleChart from './CandleChart.jsx';

// 指数名/代码 → sina K 线 sym（上证指数与平安银行同码，按名称锁定）
const NAME_SYM = {
  '上证指数': 'sh000001', '深证成指': 'sz399001', '创业板指': 'sz399006', '科创50': 'sh000688',
};
const SHORT_NAME = {
  '上证指数': '上证', '深证成指': '深成指', '创业板指': '创业板', '科创50': '科创50',
};
const symOf = (i) => NAME_SYM[i.name] || (/^(sh|sz)/.test(String(i.code || '')) ? String(i.code) : (/^399/.test(i.code) ? 'sz' + i.code : 'sh' + i.code));

function IdxCard({ i, onOpen }) {
  const flash = useFlash(i.price);
  const sym = symOf(i);
  return (
    <div className={`idx-card ${flash}`} style={{ cursor: 'pointer' }} title={`${i.name} · 点击查看指数日K线`} onClick={() => onOpen({ sym, name: i.name })}>
      <div className="idx-row1">
        <span className="idx-name">{SHORT_NAME[i.name] || i.name}</span>
        <span className={`idx-pct ${pctCls(i.pct)}`}>{fmtPct(i.pct)}</span>
      </div>
      <div className="idx-row2">
        <span className={`idx-price ${pctCls(i.pct)}`}>{fmtPrice(i.price)}</span>
        <span className="idx-sub">
          <em className="up">{i.advancers ?? '-'}</em>/<em className="down">{i.decliners ?? '-'}</em> · {fmtAmount(i.amount).replace(/\.00/, '')}
        </span>
      </div>
    </div>
  );
}

function FuturesStripBar({ strip, onOpenStock, onOpenPage }) {
  const [mutedBanner, setMutedBanner] = useState(false);
  if (!strip) return null;
  const cffex = strip.cffex || [];
  if (!cffex.length && !strip.a50 && !strip.btc) return null;
  const plan = strip.etfPlan;
  const showBanner = !mutedBanner && plan?.hasAnomaly;
  const isHotBuy = plan?.status === 'hot_buy' || plan?.status === 'buy';
  const isAvoid = plan?.status === 'avoid';

  const chipStyle = (highlight) => ({
    display: 'inline-flex',
    alignItems: 'center',
    gap: 5,
    padding: '3px 8px',
    borderRadius: 6,
    fontSize: 11.5,
    cursor: 'pointer',
    whiteSpace: 'nowrap',
    border: highlight === 'up'
      ? '1px solid rgba(239,68,68,.75)'
      : highlight === 'lead'
        ? '1px solid rgba(245,158,11,.65)'
        : highlight === 'down'
          ? '1px solid rgba(34,197,94,.75)'
          : '1px solid var(--border)',
    background: highlight === 'up'
      ? 'rgba(239,68,68,.16)'
      : highlight === 'lead'
        ? 'rgba(245,158,11,.12)'
        : highlight === 'down'
          ? 'rgba(34,197,94,.14)'
          : 'var(--panel)',
  });

  return (
    <div style={{ marginBottom: 10 }}>
      <div style={{
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        gap: 6,
        padding: '5px 8px',
        borderRadius: showBanner ? '8px 8px 0 0' : 8,
        background: 'rgba(255,255,255,.02)',
        border: '1px solid var(--border)',
      }}>
        <span className="muted" style={{ fontSize: 11, fontWeight: 600, marginRight: 2 }}>📡 领先雷达</span>
        {cffex.map((f) => {
          const isFastUp = f.surge1m != null && f.surge1m >= 0.45;
          const hl = f.isLimitUp || f.isNearLimitUp || isFastUp ? 'up' : (f.isLimitDown || f.isNearLimitDown ? 'down' : (f.lagGap >= 1.2 && f.pct >= 1.2 ? 'lead' : null));
          return (
            <span
              key={f.code}
              style={chipStyle(hl)}
              title={`${f.name} · 现价 ${f.price} · 对标${f.etfName} ${f.etfPct != null ? fmtPct(f.etfPct) : '—'} · 未跟上差 ${f.lagGap != null ? (f.lagGap >= 0 ? '+' : '') + f.lagGap + '%' : '—'} · 点击看K线`}
              onClick={() => onOpenStock?.(f.code, f.name)}
            >
              <b>{f.short}</b>
              <span className={pctCls(f.pct)} style={{ fontWeight: 700 }}>{fmtPct(f.pct)}</span>
              {f.isLimitUp && <span style={{ fontSize: 10, padding: '0 4px', borderRadius: 4, background: 'var(--up)', color: '#fff', fontWeight: 700 }}>🔥涨停{f.sealLots ? `·${f.sealLots}手` : ''}</span>}
              {!f.isLimitUp && isFastUp && <span style={{ fontSize: 10, padding: '0 4px', borderRadius: 4, background: 'var(--up)', color: '#fff', fontWeight: 700 }}>⚡1分+{f.surge1m}%</span>}
              {!f.isLimitUp && !isFastUp && f.isNearLimitUp && <span style={{ fontSize: 10, padding: '0 4px', borderRadius: 4, background: 'rgba(239,68,68,.85)', color: '#fff', fontWeight: 700 }}>🚀逼近涨停</span>}
              {f.isLimitDown && <span style={{ fontSize: 10, padding: '0 4px', borderRadius: 4, background: 'var(--down)', color: '#fff', fontWeight: 700 }}>💥跌停</span>}
              {!f.isLimitUp && !isFastUp && !f.isNearLimitUp && f.lagGap != null && f.lagGap >= 1.2 && f.pct >= 1.2 && (
                <span style={{ fontSize: 10, color: '#f59e0b', fontWeight: 700 }}>差+{f.lagGap}%</span>
              )}
            </span>
          );
        })}
        {strip.a50 && (
          <span style={chipStyle(strip.a50.surge1m >= 0.4 ? 'up' : null)} title="富时中国A50期货 · 点击看K线" onClick={() => onOpenStock?.(strip.a50.code, strip.a50.name)}>
            <span className="muted">A50</span>
            <b className={pctCls(strip.a50.pct)}>{fmtPct(strip.a50.pct)}</b>
          </span>
        )}
        {strip.cnPerp && (
          <span
            style={chipStyle(strip.cnPerp.pct >= 3 ? 'lead' : strip.cnPerp.pct <= -3 ? 'down' : null)}
            title={`${strip.cnPerp.name} (${strip.cnPerp.src}) · 中国7×24币圈期货 · 点击看对标`}
            onClick={() => onOpenPage?.('crossmarket')}
          >
            <span>{strip.cnPerp.short}</span>
            <b className={pctCls(strip.cnPerp.pct)}>{fmtPct(strip.cnPerp.pct)}</b>
          </span>
        )}
        {strip.krPerp && (
          <span
            style={chipStyle(strip.krPerp.pct >= 2 ? 'lead' : strip.krPerp.pct <= -2 ? 'down' : null)}
            title={`${strip.krPerp.name} (${strip.krPerp.src}) · 大A常跟韩国强弱 · 点击看对标`}
            onClick={() => onOpenPage?.('crossmarket')}
          >
            <span>{strip.krPerp.short}</span>
            <b className={pctCls(strip.krPerp.pct)}>{fmtPct(strip.krPerp.pct)}</b>
          </span>
        )}
        {strip.usPerp && (
          <span
            style={chipStyle(strip.usPerp.pct >= 1.3 ? 'lead' : strip.usPerp.pct <= -1.3 ? 'down' : null)}
            title={`${strip.usPerp.name} (${strip.usPerp.src}) · 7×24纳指100 · 点击看对标`}
            onClick={() => onOpenPage?.('crossmarket')}
          >
            <span>{strip.usPerp.short}</span>
            <b className={pctCls(strip.usPerp.pct)}>{fmtPct(strip.usPerp.pct)}</b>
          </span>
        )}
        {strip.soxlPerp && (
          <span
            style={chipStyle(strip.soxlPerp.pct >= 4 ? 'up' : strip.soxlPerp.pct <= -4 ? 'down' : null)}
            title={`${strip.soxlPerp.name} (${strip.soxlPerp.src}) · 3倍半导体 · 点击看对标`}
            onClick={() => onOpenPage?.('crossmarket')}
          >
            <span>{strip.soxlPerp.short}</span>
            <b className={pctCls(strip.soxlPerp.pct)}>{fmtPct(strip.soxlPerp.pct)}</b>
          </span>
        )}
        <span style={{ flex: 1 }} />
        {mutedBanner && plan?.hasAnomaly && (
          <button type="button" className="mini" style={{ fontSize: 11, padding: '2px 7px', color: 'var(--up)' }} onClick={() => setMutedBanner(false)}>
            🚨 展开异动对标
          </button>
        )}
        <button
          type="button"
          className="mini"
          style={{ fontSize: 11, padding: '2px 8px' }}
          onClick={() => onOpenPage?.('crossmarket')}
        >
          期指与币圈对标 →
        </button>
      </div>

      {/* 期货异动第一时间全站提醒：直接展示对标买啥 ETF */}
      {showBanner && (
        <div style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          gap: 8,
          padding: '6px 10px',
          borderRadius: '0 0 8px 8px',
          border: `1px solid ${isHotBuy ? 'rgba(239,68,68,.55)' : isAvoid ? 'rgba(34,197,94,.55)' : 'rgba(245,158,11,.55)'}`,
          borderTop: 'none',
          background: isHotBuy ? 'rgba(239,68,68,.12)' : isAvoid ? 'rgba(34,197,94,.11)' : 'rgba(245,158,11,.10)',
          fontSize: 12,
        }}>
          <b style={{ color: isHotBuy ? 'var(--up)' : isAvoid ? 'var(--down)' : '#f59e0b' }}>
            {plan.title}
          </b>
          {(plan.buyBtns || []).map((b) => (
            <button
              key={`buy_${b.code}`}
              type="button"
              className="mini active-mini"
              style={{ fontSize: 11.5, padding: '2px 8px', fontWeight: 700 }}
              title={`${b.reason} · 点击直接看 ${b.name}(${b.code}) 分时与买点`}
              onClick={() => onOpenStock?.(b.code, b.name)}
            >
              🎯 买 {b.name}({b.code})
            </button>
          ))}
          {(plan.avoidBtns || []).map((b) => (
            <button
              key={`avoid_${b.code}`}
              type="button"
              className="mini"
              style={{ fontSize: 11.5, padding: '2px 8px', borderColor: 'rgba(34,197,94,.6)', color: 'var(--down)' }}
              title={`${b.reason} · 建议避险`}
              onClick={() => onOpenStock?.(b.code, b.name)}
            >
              🛑 避 {b.name}({b.code})
            </button>
          ))}
          <span style={{ flex: 1 }} />
          <button type="button" className="mini" style={{ fontSize: 10.5, padding: '1px 6px' }} onClick={() => setMutedBanner(true)} title="暂时收起横幅">
            收起
          </button>
        </div>
      )}
    </div>
  );
}

export default function IndexStrip({ tick, onOpenStock, onOpenPage }) {
  const indices = tick?.indices || [];
  const [open, setOpen] = useState(null); // {sym, name}
  return (
    <>
      <div className="index-strip">
        {indices.map((i) => <IdxCard key={i.code + i.name} i={i} onOpen={setOpen} />)}
      </div>
      <FuturesStripBar strip={tick?.futuresStrip} onOpenStock={onOpenStock} onOpenPage={onOpenPage} />
      {open && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 200, background: 'rgba(0,0,0,.65)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}
          onClick={() => setOpen(null)}>
          <div className="panel" style={{ width: 'min(880px, 96vw)', maxHeight: '92vh', overflow: 'auto', position: 'relative' }}
            onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8 }}>
              <b style={{ fontSize: 16 }}>📈 {open.name} · 指数日K</b>
              <span className="muted" style={{ fontSize: 11 }}>sina 日线 · {open.sym}</span>
              <span style={{ flex: 1 }} />
              <button className="mini" onClick={() => setOpen(null)}>关闭</button>
            </div>
            <CandleChart code={open.sym} name={open.name} src={`/api/indexkline?sym=${open.sym}`} />
          </div>
        </div>
      )}
    </>
  );
}
