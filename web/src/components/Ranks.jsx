// 市场排行 v2：精简工具条与提示，保留涨幅/量比/成交额/首板优选/连板候选全能力
import { useEffect, useState } from 'react';
import { fmtPrice, fmtPct, pctCls, fmtAmount } from '../lib/format.js';
import { api } from '../lib/api.js';

const PRESETS = [
  { key: 'all', label: '全部', test: () => true },
  { key: 'dab', label: '打板', test: (s) => s.pct >= 7 && (s.volRatio ?? 0) >= 1.5 && !/^[489]/.test(s.code) },
  { key: 'banlu', label: '半路', test: (s) => s.pct >= 5 && s.pct < 9 && (s.volRatio ?? 0) >= 2 && !/^[489]/.test(s.code) },
  { key: 'dixi', label: '低吸', test: (s) => s.pct >= 2 && s.pct < 7 && (s.volRatio ?? 0) >= 1.5 && !/^[489]/.test(s.code) },
];

const LB_GROUPS = [
  { key: 'oneToTwo', title: '一进二候选（首板 → 冲2板）' },
  { key: 'highPos', title: '高位晋级（2-4板）' },
  { key: 'reversal', title: '弱转强 / 反包' },
];

function RankTable({ title, rows, keyName, onWatch, onOpenStock, lhb }) {
  return (
    <div className="panel rank-panel">
      <h3>{title}<span className="page-tag">{rows.length} 只 · 点名看K线，点行加自选</span></h3>
      <table className="tbl compact">
        <thead><tr><th>名称</th><th>现价</th><th>涨幅</th><th>{keyName}</th><th>行业</th></tr></thead>
        <tbody>
          {rows.map((s) => (
            <tr key={s.code} onClick={() => onWatch(s.code, s.name)} title="点击加入自选">
              <td className="name"><span className="name-link" onClick={(e) => { e.stopPropagation(); onOpenStock(s.code, s.name); }}>{s.name}{lhb.has(s.code) ? ' 🐉' : ''}<small> {s.code}</small></span></td>
              <td className={pctCls(s.pct)}>{fmtPrice(s.price)}</td>
              <td className={`bold ${pctCls(s.pct)}`}>{fmtPct(s.pct)}</td>
              <td>{keyName === '量比' ? (s.volRatio ?? '-') : keyName === '换手' ? (s.turnover != null ? s.turnover.toFixed(1) + '%' : '-') : fmtAmount(s.amount)}</td>
              <td className="muted">{s.industry}</td>
            </tr>
          ))}
          {rows.length === 0 && <tr><td className="empty" colSpan={5}>当前无符合条件标的</td></tr>}
        </tbody>
      </table>
    </div>
  );
}

function LianbanTable({ group, rows, onWatch, onOpenStock }) {
  return (
    <div className="panel rank-panel" style={{ marginBottom: 10 }}>
      <h3>{group.title}<span className="page-tag">{rows.length} 只</span></h3>
      <table className="tbl compact">
        <thead><tr><th>名称</th><th>类型</th><th>板</th><th>首封</th><th>封单</th><th>换手</th><th>量比</th><th>分</th><th>理由</th></tr></thead>
        <tbody>
          {rows.map((s) => (
            <tr key={s.code + s.kind} onClick={() => onWatch(s.code, s.name)}>
              <td className="name"><span className="name-link" onClick={(e) => { e.stopPropagation(); onOpenStock(s.code, s.name); }}>{s.name}<small> {s.code}</small></span></td>
              <td><span className="lb lb-warn">{s.kind}</span></td>
              <td className="bold">{s.lianban || 1}</td>
              <td className="muted">{s.firstSeal || '-'}</td>
              <td className={s.sealFundYi >= 1 ? 'up bold' : ''}>{s.sealFundYi != null ? `${s.sealFundYi}亿` : '-'}</td>
              <td className="muted">{s.turnover != null ? `${s.turnover.toFixed(1)}%` : '-'}</td>
              <td className={s.volRatio >= 3 ? 'up bold' : 'muted'}>{s.volRatio ?? (s.volTimes != null ? `${s.volTimes}×` : '-')}</td>
              <td><span className={`lb ${s.score >= 80 ? 'lb-high' : ''}`}>{s.score}</span></td>
              <td className="muted reasons-cell">{(s.reasons || []).slice(0, 3).join(' · ')}</td>
            </tr>
          ))}
          {rows.length === 0 && <tr><td className="empty" colSpan={9}>暂无达标候选</td></tr>}
        </tbody>
      </table>
    </div>
  );
}

export default function Ranks({ tick, onWatch, onOpenStock }) {
  const [lhb, setLhb] = useState(new Set());
  const [tab, setTab] = useState('gainers');
  const [preset, setPreset] = useState('all');
  const [lianban, setLianban] = useState(null);
  const [firstban, setFirstban] = useState(null);

  useEffect(() => {
    fetch('/api/lhb').then((r) => r.json()).then((d) => setLhb(new Set(d.codes || []))).catch(() => {});
    const loadLb = () => api('lianban').then((d) => d && setLianban(d)).catch(() => {});
    const loadFb = () => api('firstban').then((d) => d && setFirstban(d)).catch(() => {});
    loadLb(); loadFb();
    const t = setInterval(() => { loadLb(); loadFb(); }, 10_000);
    return () => clearInterval(t);
  }, []);

  if (!tick) return <div className="empty">连接行情服务中…</div>;

  const volTitle = tick.volRankDegraded ? '换手榜' : '量比榜';
  const volKey = tick.volRankDegraded ? '换手' : '量比';
  const TABS = [
    { key: 'gainers', label: '涨幅榜', rows: tick.gainers || [], keyName: '量比' },
    { key: 'vol', label: volTitle, rows: tick.volRatio || [], keyName: volKey },
    { key: 'amount', label: '成交额', rows: tick.amountTop || [], keyName: '成交额' },
    { key: 'firstban', label: '🎯 首板优选', rows: [] },
    { key: 'lianban', label: '🔥 连板候选', rows: [] },
  ];
  const cur = TABS.find((t) => t.key === tab) || TABS[0];
  const p = PRESETS.find((x) => x.key === preset) || PRESETS[0];
  const filtered = cur.rows.filter(p.test);
  const isSpecial = tab === 'lianban' || tab === 'firstban';

  return (
    <div className="ranks">
      <div className="toolbar" style={{ flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
        {TABS.map((t) => (
          <button key={t.key} className={`mini ${tab === t.key ? 'active-mini' : ''}`} onClick={() => setTab(t.key)}>{t.label}</button>
        ))}
        {!isSpecial && <span className="flex-sp" />}
        {!isSpecial && PRESETS.map((x) => (
          <button key={x.key} className={`mini ${preset === x.key ? 'active-mini' : ''}`} onClick={() => setPreset(x.key)}>{x.label}</button>
        ))}
      </div>

      {tab === 'firstban' ? (
        <>
          {firstban?.top?.length > 0 && (
            <div className="fb-top" style={{ marginBottom: 10 }}>
              {firstban.top.map((s, i) => (
                <div className={`fb-card ${i === 0 ? 'fb-card1' : ''}`} key={s.code}>
                  <div className="fb-card-head">
                    <span className="fb-rank">{i === 0 ? '⭐' : i + 1}</span>
                    <span className="name-link" onClick={() => onOpenStock(s.code, s.name)}><b>{s.name}</b><small> {s.code}</small></span>
                    <span className="fb-score">{s.score}分</span>
                  </div>
                  <div className="fb-card-meta">
                    {s.industry} · 首{s.firstSeal || '-'}{s.sealFundYi != null ? ` · 封${s.sealFundYi}亿` : ''}{s.turnover != null ? ` · 换${s.turnover.toFixed(1)}%` : ''}
                  </div>
                  <div className="fb-card-reasons">{(s.reasons || []).slice(0, 3).map((r, j) => <em key={j}>{r}</em>)}</div>
                  <div className="fb-card-btns">
                    <button className="mini" onClick={() => onOpenStock(s.code, s.name)}>详情</button>
                    <button className="mini" onClick={() => onWatch(s.code, s.name)}>+自选</button>
                  </div>
                </div>
              ))}
            </div>
          )}
          {firstban?.all?.length > 0 && (
            <div className="panel rank-panel">
              <h3>全部首板排序<span className="page-tag">{firstban.all.length} 只达标 / 共 {firstban.firstBanTotal} 只</span></h3>
              <table className="tbl compact">
                <thead><tr><th>#</th><th>名称</th><th>分</th><th>首封</th><th>封单</th><th>换手</th><th>题材</th><th>理由</th></tr></thead>
                <tbody>
                  {firstban.all.map((s, i) => (
                    <tr key={s.code} onClick={() => onWatch(s.code, s.name)}>
                      <td className="muted">{i + 1}</td>
                      <td className="name"><span className="name-link" onClick={(e) => { e.stopPropagation(); onOpenStock(s.code, s.name); }}>{s.name}<small> {s.code}</small></span></td>
                      <td><span className={`lb ${s.score >= 80 ? 'lb-high' : ''}`}>{s.score}</span></td>
                      <td className="muted">{s.firstSeal || '-'}</td>
                      <td className={s.sealFundYi >= 1 ? 'up bold' : ''}>{s.sealFundYi != null ? `${s.sealFundYi}亿` : '-'}</td>
                      <td className="muted">{s.turnover != null ? `${s.turnover.toFixed(1)}%` : '-'}</td>
                      <td className="muted">{s.industry}</td>
                      <td className="muted reasons-cell">{(s.reasons || []).slice(0, 3).join(' · ')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      ) : tab === 'lianban' ? (
        <>
          {lianban?.industryTop?.length > 0 && (
            <div className="v2-strip" style={{ marginBottom: 10 }}>
              <span>最强方向：{lianban.industryTop.map((d) => `${d.industry}(${d.count}家/${d.maxLianban}板)`).join(' · ')}</span>
            </div>
          )}
          {lianban ? LB_GROUPS.map((g) => (
            <LianbanTable key={g.key} group={g} rows={lianban[g.key] || []} onWatch={onWatch} onOpenStock={onOpenStock} />
          )) : <div className="empty">加载中…</div>}
        </>
      ) : (
        <RankTable title={cur.label} rows={filtered} keyName={cur.keyName} onWatch={onWatch} onOpenStock={onOpenStock} lhb={lhb} />
      )}
    </div>
  );
}
