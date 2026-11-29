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
  if (!strip) return null;
  const cffex = strip.cffex || [];
  if (!cffex.length && !strip.a50 && !strip.btc) return null;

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
    <div style={{
      display: 'flex',
      flexWrap: 'wrap',
      alignItems: 'center',
      gap: 6,
      marginBottom: 10,
      padding: '5px 8px',
      borderRadius: 8,
      background: 'rgba(255,255,255,.02)',
      border: '1px solid var(--border)',
    }}>
      <span className="muted" style={{ fontSize: 11, fontWeight: 600, marginRight: 2 }}>📡 领先雷达</span>
      {cffex.map((f) => {
        const hl = f.isLimitUp || f.isNearLimitUp ? 'up' : (f.isLimitDown || f.isNearLimitDown ? 'down' : (f.leadPct >= 1.2 && f.pct >= 1.2 ? 'lead' : null));
        return (
          <span
            key={f.code}
            style={chipStyle(hl)}
            title={`${f.name} · 现价 ${f.price} · 现货 ${f.spotPct != null ? fmtPct(f.spotPct) : '—'} · 抢跑差 ${f.leadPct != null ? (f.leadPct >= 0 ? '+' : '') + f.leadPct + '%' : '—'} · 点击看K线`}
            onClick={() => onOpenStock?.(f.code, f.name)}
          >
            <b>{f.short}</b>
            <span className={pctCls(f.pct)} style={{ fontWeight: 700 }}>{fmtPct(f.pct)}</span>
            {f.isLimitUp && <span style={{ fontSize: 10, padding: '0 4px', borderRadius: 4, background: 'var(--up)', color: '#fff', fontWeight: 700 }}>🔥涨停{f.sealLots ? `·${f.sealLots}手` : ''}</span>}
            {!f.isLimitUp && f.isNearLimitUp && <span style={{ fontSize: 10, padding: '0 4px', borderRadius: 4, background: 'rgba(239,68,68,.85)', color: '#fff', fontWeight: 700 }}>🚀逼近涨停</span>}
            {f.isLimitDown && <span style={{ fontSize: 10, padding: '0 4px', borderRadius: 4, background: 'var(--down)', color: '#fff', fontWeight: 700 }}>💥跌停</span>}
            {!f.isLimitUp && !f.isNearLimitUp && f.leadPct != null && f.leadPct >= 1.2 && f.pct >= 1.2 && (
              <span style={{ fontSize: 10, color: '#f59e0b', fontWeight: 700 }}>⚡+{f.leadPct}%</span>
            )}
          </span>
        );
      })}
      {strip.a50 && (
        <span style={chipStyle(null)} title="富时中国A50期货 · 点击看K线" onClick={() => onOpenStock?.(strip.a50.code, strip.a50.name)}>
          <span className="muted">A50</span>
          <b className={pctCls(strip.a50.pct)}>{fmtPct(strip.a50.pct)}</b>
        </span>
      )}
      {strip.tl && (
        <span style={chipStyle(null)} title="30年国债期货（急跌=资金冲股市）· 点击看K线" onClick={() => onOpenStock?.(strip.tl.code, strip.tl.name)}>
          <span className="muted">30Y债</span>
          <b className={pctCls(strip.tl.pct)}>{fmtPct(strip.tl.pct)}</b>
        </span>
      )}
      {strip.btc && (
        <span style={chipStyle(null)} title={`比特币 7×24 ($${strip.btc.price}) · 点击打开期指与币圈对标页`} onClick={() => onOpenPage?.('crossmarket')}>
          <span className="muted">BTC</span>
          <b className={pctCls(strip.btc.pct)}>{fmtPct(strip.btc.pct)}</b>
          <span className="muted" style={{ fontSize: 10.5 }}>${Math.round(strip.btc.price).toLocaleString()}</span>
        </span>
      )}
      <span style={{ flex: 1 }} />
      <button
        type="button"
        className="mini"
        style={{ fontSize: 11, padding: '2px 8px' }}
        onClick={() => onOpenPage?.('crossmarket')}
      >
        期指与币圈对标 →
      </button>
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
