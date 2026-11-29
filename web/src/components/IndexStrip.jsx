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

export default function IndexStrip({ tick }) {
  const indices = tick?.indices || [];
  const [open, setOpen] = useState(null); // {sym, name}
  return (
    <>
      <div className="index-strip">
        {indices.map((i) => <IdxCard key={i.code + i.name} i={i} onOpen={setOpen} />)}
      </div>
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
