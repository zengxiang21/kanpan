import { useEffect, useState } from 'react';
import { fmtPrice, fmtPct, pctCls, fmtAmount } from '../lib/format.js';
import { api } from '../lib/api.js';

// 预设筛选：把「打板/半路/低吸」的选股条件固化成一键切换
// 数据来自全市场快照（涨幅/量比/换手），北交所(4/8开头)剔除——流动性差不做
const PRESETS = [
  { key: 'all', label: '全部', tip: '不做筛选', test: () => true },
  { key: 'dab', label: '打板候选', tip: '涨幅≥7% + 量比≥1.5：近板且放量，竞价/盘中可打', test: (s) => s.pct >= 7 && (s.volRatio ?? 0) >= 1.5 && !/^[48]/.test(s.code) },
  { key: 'banlu', label: '半路候选', tip: '涨幅5~9% + 量比≥2：放量突破途中，站上分时均价可上', test: (s) => s.pct >= 5 && s.pct < 9 && (s.volRatio ?? 0) >= 2 && !/^[48]/.test(s.code) },
  { key: 'dixi', label: '低吸候选', tip: '涨幅2~7% + 量比≥1.5：温和放量未板，回踩均线可低吸', test: (s) => s.pct >= 2 && s.pct < 7 && (s.volRatio ?? 0) >= 1.5 && !/^[48]/.test(s.code) },
];

function RankTable({ title, rows, keyName, onWatch, onOpenStock, lhb }) {
  return (
    <div className="panel rank-panel">
      <h3>{title}<span className="page-tag">{rows.length} 只</span></h3>
      <table className="tbl compact">
        <thead>
          <tr><th>名称</th><th>现价</th><th>涨幅</th><th>{keyName}</th><th>行业</th></tr>
        </thead>
        <tbody>
          {rows.map((s) => (
            <tr key={s.code} onClick={() => onWatch(s.code, s.name)} title="点击加入自选">
              <td className="name"><span className="name-link" onClick={(e) => { e.stopPropagation(); onOpenStock(s.code, s.name); }}>{s.name}{lhb.has(s.code) ? ' 🐉' : ''}<small>{s.code}</small></span></td>
              <td className={pctCls(s.pct)}>{fmtPrice(s.price)}</td>
              <td className={pctCls(s.pct)}>{fmtPct(s.pct)}</td>
              <td>{keyName === '量比' ? (s.volRatio ?? '-') : keyName === '换手' ? (s.turnover != null ? s.turnover.toFixed(2) + '%' : '-') : fmtAmount(s.amount)}</td>
              <td>{s.industry}</td>
            </tr>
          ))}
          {rows.length === 0 && <tr><td className="empty" colSpan={5}>当前条件下无个股</td></tr>}
        </tbody>
      </table>
    </div>
  );
}

// 连板候选分组表：一进二 / 高位晋级 / 弱转强
const LB_GROUPS = [
  { key: 'oneToTwo', title: '一进二候选（今日首板 → 明日冲 2 板）', tip: '首板质量决定一进二概率：封板早 + 封单大 + 板块有高度带队 = 超短胜率最高的一类' },
  { key: 'highPos', title: '高位晋级候选（2-4 板 → 空间还在）', tip: '3 板是空间与风险的平衡点；4 板以上只做最强，位置越高越要盯炸板' },
  { key: 'reversal', title: '弱转强候选（炸板回封 / 断板反包）', tip: '分歧转一致：今日曾炸板回封 = 筹码充分换手；昨日断板今日重新走强 = 反包预期' },
];

function LianbanTable({ group, rows, onWatch, onOpenStock }) {
  return (
    <div className="panel rank-panel">
      <h3>{group.title}<span className="page-tag">{rows.length} 只</span></h3>
      <table className="tbl compact">
        <thead>
          <tr><th>名称</th><th>类型</th><th>连板</th><th>首封</th><th>封单</th><th>换手</th><th>量比</th><th>评分</th><th>入选理由</th></tr>
        </thead>
        <tbody>
          {rows.map((s) => (
            <tr key={s.code + s.kind} onClick={() => onWatch(s.code, s.name)} title="点击加入自选">
              <td className="name">
                <span className="name-link" onClick={(e) => { e.stopPropagation(); onOpenStock(s.code, s.name); }}>{s.name}<small>{s.code}</small></span>
              </td>
              <td><span className="lb lb-warn">{s.kind}</span></td>
              <td className="bold">{s.lianban || 1} 板</td>
              <td className="muted">{s.firstSeal || '-'}</td>
              <td className={s.sealFundYi >= 1 ? 'up bold' : ''}>{s.sealFundYi != null ? s.sealFundYi + ' 亿' : '-'}</td>
              <td className="muted">{s.turnover != null ? s.turnover.toFixed(1) + '%' : '-'}</td>
              <td className={s.volRatio >= 3 ? 'up bold' : s.volRatio >= 1.5 ? 'up' : 'muted'} title={s.auctionVolPct != null ? `竞价强度 ${(s.auctionVolPct / 100).toFixed(2)}倍（竞价撮合量/5日全天均量）` : s.volTimes != null ? `量能倍数 ${s.volTimes}（快照量/5日均量，竞价期即竞价强度）` : ''}>
                {s.volRatio != null ? s.volRatio : s.volTimes != null ? s.volTimes + '倍' : '-'}
              </td>
              <td><span className={`lb ${s.score >= 80 ? 'lb-high' : ''}`}>{s.score}</span></td>
              <td className="muted reasons-cell">{(s.reasons || []).join(' · ')}</td>
            </tr>
          ))}
          {rows.length === 0 && <tr><td className="empty" colSpan={9}>本组暂无达标候选（评分 &lt;55 不输出）</td></tr>}
        </tbody>
      </table>
      <div className="hint">{group.tip}</div>
    </div>
  );
}

export default function Ranks({ tick, onWatch, onOpenStock }) {
  const [lhb, setLhb] = useState(new Set());
  const [tab, setTab] = useState('gainers');
  const [preset, setPreset] = useState('all');
  const [lianban, setLianban] = useState(null);
  const [firstban, setFirstban] = useState(null);
  useEffect(() => { fetch('/api/lhb').then((r) => r.json()).then((d) => setLhb(new Set(d.codes || []))).catch(() => {}); }, []);
  // 连板候选：涨停池实时打分，10 秒一刷（盘中封板数据持续变化）
  useEffect(() => {
    const load = () => api('lianban').then((d) => d && setLianban(d)).catch(() => {});
    load();
    const t = setInterval(load, 10_000);
    return () => clearInterval(t);
  }, []);
  // 首板优选：今日首板打分排序，10 秒一刷
  useEffect(() => {
    const load = () => api('firstban').then((d) => d && setFirstban(d)).catch(() => {});
    load();
    const t = setInterval(load, 10_000);
    return () => clearInterval(t);
  }, []);
  if (!tick) return <div className="empty">连接行情服务中…</div>;

  const volTitle = tick.volRankDegraded ? '换手榜（备源降级）' : '量比榜';
  const volKey = tick.volRankDegraded ? '换手' : '量比';
  const TABS = [
    { key: 'gainers', label: '涨幅榜', title: '涨幅榜', rows: tick.gainers || [], keyName: '量比' },
    { key: 'vol', label: volTitle, title: volTitle, rows: tick.volRatio || [], keyName: volKey },
    { key: 'amount', label: '成交额榜', title: '成交额榜', rows: tick.amountTop || [], keyName: '成交额' },
    { key: 'firstban', label: '🎯 首板优选', title: '首板优选', rows: [], keyName: '' },
    { key: 'lianban', label: '🔥 连板候选', title: '连板候选', rows: [], keyName: '' },
  ];
  const cur = TABS.find((t) => t.key === tab) || TABS[0];
  const p = PRESETS.find((x) => x.key === preset) || PRESETS[0];
  const filtered = cur.rows.filter(p.test);
  const isLb = tab === 'lianban';
  const isFb = tab === 'firstban';

  return (
    <div className="ranks">
      <div className="toolbar" style={{ flexWrap: 'wrap', gap: 6 }}>
        {TABS.map((t) => (
          <button key={t.key} className={`mini ${tab === t.key ? 'active-mini' : ''}`} onClick={() => setTab(t.key)}>{t.label}</button>
        ))}
        {!isLb && !isFb && <span className="flex-sp" />}
        {!isLb && !isFb && PRESETS.map((x) => (
          <button key={x.key} className={`mini ${preset === x.key ? 'active-mini' : ''}`} title={x.tip} onClick={() => setPreset(x.key)}>{x.label}</button>
        ))}
      </div>

      {isFb ? (
        <>
          <div className="hint" style={{ marginBottom: 8 }}>
            {firstban?.note || '首板优选加载中…'}
            {' '}点行加自选，点名称看 K 线；加自选后自动纳入大单监控。
          </div>
          {firstban?.top?.length > 0 && (
            <div className="fb-top">
              {firstban.top.map((s, i) => (
                <div className={`fb-card ${i === 0 ? 'fb-card1' : ''}`} key={s.code}>
                  <div className="fb-card-head">
                    <span className="fb-rank">{i === 0 ? '⭐' : i + 1}</span>
                    <span className="name-link" onClick={() => onOpenStock(s.code, s.name)}><b>{s.name}</b><small>{s.code}</small></span>
                    <span className="fb-score">{s.score} 分</span>
                  </div>
                  <div className="fb-card-meta">
                    {s.industry}{s.phase ? ` · ${s.phase}` : ''} · 首封 {s.firstSeal || '-'}{s.sealFundYi != null ? ` · 封单 ${s.sealFundYi}亿` : ''}{s.sealRatio != null ? ` · 封流比 ${s.sealRatio}%` : ''}{s.turnover != null ? ` · 换手 ${s.turnover.toFixed(1)}%` : ''}{s.floatCapYi != null ? ` · 流通 ${s.floatCapYi}亿` : ''}{s.volRatio != null ? ` · 量比 ${s.volRatio}` : ''}{s.zhaCount ? ` · 炸板${s.zhaCount}次` : ' · 未炸板'}
                  </div>
                  <div className="fb-card-reasons">{(s.reasons || []).map((r, j) => <em key={j}>{r}</em>)}</div>
                  <div className="fb-card-btns">
                    <button className="mini" onClick={() => onOpenStock(s.code, s.name)}>看详情</button>
                    <button className="mini" onClick={() => onWatch(s.code, s.name)}>+自选盯大单</button>
                  </div>
                </div>
              ))}
            </div>
          )}
          {firstban?.all?.length > 0 && (
            <div className="panel rank-panel">
              <h3>完整排序（评分 ≥50）<span className="page-tag">{firstban.all.length} 只 · 今日共 {firstban.firstBanTotal} 只首板</span></h3>
              <table className="tbl compact">
                <thead><tr><th>#</th><th>名称</th><th>评分</th><th>首封</th><th>封单</th><th>封流比</th><th>换手</th><th>量比</th><th>题材(阶段)</th><th>入选理由</th></tr></thead>
                <tbody>
                  {firstban.all.map((s, i) => (
                    <tr key={s.code} onClick={() => onWatch(s.code, s.name)} title="点击加入自选">
                      <td className="muted">{i + 1}</td>
                      <td className="name"><span className="name-link" onClick={(e) => { e.stopPropagation(); onOpenStock(s.code, s.name); }}>{s.name}<small>{s.code}</small></span></td>
                      <td><span className={`lb ${s.score >= 80 ? 'lb-high' : ''}`}>{s.score}</span></td>
                      <td className="muted">{s.firstSeal || '-'}</td>
                      <td className={s.sealFundYi >= 1 ? 'up bold' : ''}>{s.sealFundYi != null ? s.sealFundYi + '亿' : '-'}</td>
                      <td className="muted">{s.sealRatio != null ? s.sealRatio + '%' : '-'}</td>
                      <td className="muted">{s.turnover != null ? s.turnover.toFixed(1) + '%' : '-'}</td>
                      <td className={s.volRatio >= 3 ? 'up bold' : ''}>{s.volRatio != null ? s.volRatio : s.volTimes != null ? s.volTimes + '倍' : '-'}</td>
                      <td className="muted">{s.industry}{s.phase ? `·${s.phase}` : ''}</td>
                      <td className="muted reasons-cell">{(s.reasons || []).slice(0, 3).join(' · ')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      ) : isLb ? (
        <>
          <div className="hint" style={{ marginBottom: 8 }}>
            {lianban?.note || '连板候选中…'}
            {lianban?.industryTop?.length > 0 && (
              <> · 今日最强方向：{lianban.industryTop.map((d) => `${d.industry}(${d.count}家/${d.maxLianban}板)`).join('、')}</>
            )}
            {' '}点行加入自选，点名称看 K 线；加自选后自动纳入大单监控。
          </div>
          {lianban ? (
            LB_GROUPS.map((g) => (
              <LianbanTable key={g.key} group={g} rows={lianban[g.key] || []} onWatch={onWatch} onOpenStock={onOpenStock} />
            ))
          ) : (
            <div className="panel"><div className="empty">加载中…</div></div>
          )}
        </>
      ) : (
        <>
          <div className="hint" style={{ marginBottom: 8 }}>
            当前：{cur.title} · {p.label}（{p.tip}）· 命中 {filtered.length} 只。点行加入自选，点名称看 K 线；🐉 = 昨日龙虎榜。
          </div>
          <RankTable title={cur.title} rows={filtered} keyName={cur.keyName} onWatch={onWatch} onOpenStock={onOpenStock} lhb={lhb} />
        </>
      )}
    </div>
  );
}
