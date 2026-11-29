// 大盘云图 v2：精简工具条与KPI，点格子直看行业明细与涨停股
import { useEffect, useRef, useState } from 'react';
import { fmtPct } from '../lib/format.js';
import { api, CLOUD } from '../lib/api.js';

const clsOf = (g, picked) => `hm-cell hm-${g.bucket}${g.shade ? ` hm-s${g.shade > 0 ? 'p' : 'n'}` : ''}${g.unmapped ? ' hm-unmapped' : ''}${picked === g.industry ? ' hm-picked' : ''}`;
const SORTS = [{ key: 'heat', label: '热度' }, { key: 'avgPct', label: '涨幅' }, { key: 'limitUp', label: '涨停' }, { key: 'amount', label: '成交额' }];
const FILTERS = [{ key: 'all', label: '全部' }, { key: 'zt', label: '有涨停' }, { key: 'up', label: '全红' }, { key: 'down', label: '全绿' }];

export default function HeatmapPage({ onOpenStock }) {
  const [data, setData] = useState(null);
  const [sort, setSort] = useState('heat');
  const [filter, setFilter] = useState('all');
  const [picked, setPicked] = useState(null);
  const detailRef = useRef(null);

  useEffect(() => {
    if (!picked) return;
    const id = requestAnimationFrame(() => detailRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
    return () => cancelAnimationFrame(id);
  }, [picked]);

  useEffect(() => {
    let stop = false;
    const load = () => api('heatmap').then((d) => { if (!stop && d) setData(d); }).catch(() => {});
    load();
    if (CLOUD) return () => { stop = true; };
    const t = setInterval(load, 30_000);
    return () => { stop = true; clearInterval(t); };
  }, []);

  const groups = data?.groups || [];
  const meta = data?.meta || {};
  const shown = groups
    .filter((g) => (filter === 'zt' ? g.limitUp > 0 : filter === 'up' ? g.down === 0 && g.up > 0 : filter === 'down' ? g.up === 0 && g.down > 0 : true))
    .sort((a, b) => (b.unmapped ? 1 : 0) - (a.unmapped ? 1 : 0) || (b[sort] ?? 0) - (a[sort] ?? 0));

  const upCount = groups.filter((g) => g.avgPct > 0).length;
  const downCount = groups.filter((g) => g.avgPct < 0).length;
  const ztGroups = groups.filter((g) => g.limitUp > 0).length;

  if (!groups.length) return <div className="page"><h2 className="page-title">🗺 大盘云图</h2><div className="empty">等待全市场快照…</div></div>;

  return (
    <div className="page">
      <h2 className="page-title">
        🗺 大盘云图
        <span className="page-tag">涨跌 <b className="up">{meta.advancers ?? '-'}</b>/<b className="down">{meta.decliners ?? '-'}</b> · 板块红绿 {upCount}/{downCount} · 有板 {ztGroups}</span>
      </h2>

      <div className="toolbar" style={{ flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
        {SORTS.map((s) => <button key={s.key} className={`mini ${sort === s.key ? 'active-mini' : ''}`} onClick={() => setSort(s.key)}>{s.label}</button>)}
        <span className="flex-sp" />
        {FILTERS.map((f) => <button key={f.key} className={`mini ${filter === f.key ? 'active-mini' : ''}`} onClick={() => setFilter(f.key)}>{f.label}</button>)}
      </div>

      <div className="hm-grid">
        {shown.map((g) => (
          <button
            key={g.industry}
            className={clsOf(g, picked?.industry)}
            onClick={() => setPicked(picked?.industry === g.industry ? null : g)}
            title={`${g.industry}：均涨 ${g.avgPct > 0 ? '+' : ''}${g.avgPct}% · ${g.up}涨/${g.down}跌`}
          >
            <span className="hm-name">{g.industry}</span>
            <span className="hm-pct">{g.avgPct > 0 ? '+' : ''}{g.avgPct}<i>%</i></span>
            <span className="hm-sub"><span>{g.up}</span><span className="hm-sep">/</span><span>{g.down}</span></span>
            {g.limitUp > 0 && <em className="hm-badge">{g.limitUp}板</em>}
          </button>
        ))}
        {shown.length === 0 && <div className="empty">该筛选下没有行业</div>}
      </div>

      {picked && (
        <div className="panel hm-detail-panel" style={{ marginTop: 10 }} ref={detailRef}>
          <h3>
            {picked.industry}
            <span className="page-tag">{picked.count}只 · 均涨 {picked.avgPct > 0 ? '+' : ''}{picked.avgPct}% · 涨停 {picked.limitUp} · 成交 {(picked.amount / 1e8).toFixed(1)}亿</span>
          </h3>
          <div className="v2-strip" style={{ marginBottom: 8 }}>
            <span>领涨：{picked.leader ? <button className="link" onClick={() => onOpenStock?.(picked.leader.code, picked.leader.name)}>{picked.leader.name} <b className="up">{fmtPct(picked.leader.pct)}</b></button> : '-'}</span>
            <span>领跌：{picked.biggestFall ? <button className="link" onClick={() => onOpenStock?.(picked.biggestFall.code, picked.biggestFall.name)}>{picked.biggestFall.name} <b className="down">{fmtPct(picked.biggestFall.pct)}</b></button> : '-'}</span>
          </div>
          {(picked.ztList || []).length > 0 && (
            <div className="tianti-stocks">
              {picked.ztList.map((z) => (
                <button className="stock-chip" key={z.code} onClick={() => onOpenStock?.(z.code, z.name)}>
                  <div className="v2-chip-top"><b>{z.name}</b><span className={`lb ${z.lianban >= 3 ? 'lb-high' : ''}`}>{z.lianban}板</span></div>
                  <small className="chip-line2">封{z.sealFund}亿 · 首{z.firstSeal || '-'}{z.zhaCount > 0 ? ` · 炸${z.zhaCount}` : ''}</small>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
