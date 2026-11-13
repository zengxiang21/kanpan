// 形态选股：放量突破 / 缩量回踩 / 龙头回流（section 参数决定主视图）
// 2026-11-08 增：彪哥策略 8 则折叠面板（后端 /api/scan 的 data.biaoge[key]，原三策略不动）
import { useEffect, useState, useCallback } from 'react';
import { fmtPrice, fmtPct, pctCls, fmtCap } from '../lib/format.js';
import { api, CLOUD } from '../lib/api.js';

// 彪哥策略元信息：key → 名称/定位（与后端 scanBiaoge 的 key 一一对应）
const BIAOGE_META = [
  ['ma_bullish', '📈 均线多头', 'MA5>MA10>MA20 多头排列 + 站上MA20 + 量比≥1，顺势持股'],
  ['macd_golden', '⚡ MACD金叉', 'DIF 上穿 DEA（3日内金叉）+ 量比≥1，刚金叉/零轴上加分'],
  ['volume_breakout', '🔥 量能突破', '20日新高 + 站上布林上轨 + 量比≥1.5，放量真突破'],
  ['one_yang', '🌅 一阳穿三线', '三连缩量阴后大阳穿 MA5/10/20，短线转强信号'],
  ['momentum_quality', '💪 动量质量', '60日动量≥10% + 20日≥2% + RSI≤75，强趋势未超买'],
  ['rsi_reversal', '🛡️ RSI超卖反转', 'RSI14<35 + 今日收涨，超卖后反转初现'],
  ['box_breakout', '📦 箱体突破', '20日窄幅箱体（振幅≤15%）+ 放量突破箱顶'],
  ['limit_up_gene', '🧬 涨停基因', '20日内有涨停 + 站上MA10 + 今日未板，可接力候选'],
  ['etf_trend_takeoff', '📈 ETF趋势起飞', 'ETF 多头排列 + 站上MA20 + 20日动量为正，顺势持有'],
  ['etf_cold_rebound', '🛡️ ETF冷门反弹', 'ETF 60日回撤≥15% + 缩量收阳，超跌反转尝试'],
  ['etf_bottom_volume', '🔥 ETF底部放量', 'ETF 60日低位 + 放量≥1.8倍收涨，资金进场信号'],
  ['etf_momentum_rotation', '🔄 ETF动量轮动', '全 ETF 池按 20 日动量排名，轮动持有前 8'],
];

function BiaogePanel({ biaoge, onWatch, onOpenStock, historyReady, topn = 3, setTopn, view = 'card', setView }) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState('ma_bullish');
  if (!biaoge) return null;
  const meta = BIAOGE_META.find(([k]) => k === active) || BIAOGE_META[0];
  const all = biaoge[active] || [];
  const rows = all.slice(0, Math.max(1, topn));
  const total = BIAOGE_META.reduce((s, [k]) => s + (biaoge[k]?.length || 0), 0);
  return (
    <div className="panel" style={{ marginBottom: 12 }}>
      <h3 style={{ cursor: 'pointer' }} onClick={() => setOpen(!open)}>
        彪哥策略 8 则<span className="page-tag">{total} 只命中 · 原三策略之外的趋势/量化补充</span>
        <button className="mini" onClick={(e) => { e.stopPropagation(); setOpen(!open); }}>{open ? '▲ 收起' : '▼ 展开'}</button>
      </h3>
      {open && (
        <>
          <div className="toolbar" style={{ flexWrap: 'wrap', gap: 5, marginBottom: 8 }}>
            {BIAOGE_META.map(([k, label]) => (
              <button key={k} className={`mini ${active === k ? 'active-mini' : ''}`} onClick={() => setActive(k)}>
                {label} <span className="muted">{biaoge[k]?.length || 0}</span>
              </button>
            ))}
          </div>
          <div className="st-tagline">
            <span>{meta[2]}</span>
            <span className="muted" style={{ fontSize: 10 }}>*参数参考 biaogecaijing 内置策略移植 · 仅技术面筛选，不构成投资建议</span>
          </div>
          <ScanToolbar total={all.length} n={Math.max(1, topn)} setN={setTopn} view={view} setView={setView} />
          {view === 'card' ? (
            <div className="scan-cards">
              {rows.map((s) => (
                <div className="scan-card" key={s.code}>
                  <div className="scan-card-head">
                    <span className={`lb ${s.score >= 80 ? 'lb-high' : ''}`} title={(s.breakdown || []).map((b) => `${b.k} +${b.v}`).join('　')}>{s.score}</span>
                    <span className="name-link" onClick={() => onOpenStock(s.code, s.name)}>{s.name}</span>
                    <span className={`bold ${pctCls(s.pct)}`}>{fmtPct(s.pct)}</span>
                    <span className="flex-sp" />
                    <button className="mini" onClick={() => onWatch(s.code, s.name)}>+自选</button>
                  </div>
                  <div className="scan-card-meta">
                    <span>{fmtPrice(s.price)}</span>
                    {s.volTimes != null && <span>量{s.volTimes}×</span>}
                    {s.turnover != null && <span>换手{s.turnover.toFixed(1)}%</span>}
                    <span>{fmtCap(s.floatCap)}</span>
                  </div>
                  <div className="scan-card-tags">
                    {(s.reasons || []).map((r, j) => <em key={j}>{r}</em>)}
                  </div>
                </div>
              ))}
              {rows.length === 0 && <div className="empty">当前无命中（历史库就绪后每 60 秒自动扫描）</div>}
            </div>
          ) : (
            <ScanList rows={rows} onWatch={onWatch} onOpenStock={onOpenStock} />
          )}
        </>
      )}
      {!open && total === 0 && historyReady && <div className="muted" style={{ fontSize: 11, padding: '2px 0' }}>暂无命中（60 秒自动扫描中）</div>}
    </div>
  );
}

function ScoreSummary({ rows, label }) {
  const hi = rows.filter((r) => r.score >= 80).length;
  const mid = rows.filter((r) => r.score >= 60 && r.score < 80).length;
  const lo = rows.length - hi - mid;
  return (
    <div className="hint" style={{ marginBottom: 6 }}>
      {label}共 {rows.length} 只 · <span className="up">高分(≥80) {hi}</span> · 中分(60-80) {mid} · 低分 {lo}
      —— 优先做高分；中分结合板块热度；低分观望。评分构成鼠标悬停评分可见。
    </div>
  );
}

// ---------- 2026-11-12：每个形态可调票数（1~10）+ 卡片/列表切换 ----------
export const SCAN_MAX_N = 10;
const SCAN_N_KEY = 'scan-topn-v1';     // { fangliang:3, huita:3, ... }
const SCAN_VIEW_KEY = 'scan-view-v1';  // 'card' | 'list'

const DEFAULT_TOPN = { fangliang: 3, huita: 3, maClimb: 3, duiliang: 6, duiliangEarly: 3, biaoge: 3 };

function loadJson(key, fallback) {
  try { const v = JSON.parse(localStorage.getItem(key) || 'null'); return v && typeof v === 'object' ? { ...fallback, ...v } : fallback; }
  catch { return fallback; }
}

/** 形态工具条：显示 N 只步进（1~10，受后端上限与候选总数约束）+ 卡片/列表切换 */
function ScanToolbar({ total, n, setN, view, setView }) {
  const max = Math.max(1, Math.min(SCAN_MAX_N, total));
  return (
    <div className="scan-toolbar">
      <span className="muted" style={{ fontSize: 12 }}>显示</span>
      <button className="mini" disabled={n <= 1} onClick={() => setN(n - 1)} title="少一只">−</button>
      <b className="scan-toolbar-n">{n}</b>
      <button className="mini" disabled={n >= max} onClick={() => setN(n + 1)} title="多一只">+</button>
      <span className="muted" style={{ fontSize: 12 }}>只（候选 {total} · 上限 {SCAN_MAX_N}）</span>
      <span className="flex-sp" />
      <div className="scan-view-switch">
        <button className={`mini ${view === 'card' ? 'active-mini' : ''}`} onClick={() => setView('card')}>卡片</button>
        <button className={`mini ${view === 'list' ? 'active-mini' : ''}`} onClick={() => setView('list')}>列表</button>
      </div>
    </div>
  );
}

/** 列表视图：与卡片同字段，改表格，一屏看更多 */
function ScanList({ rows, onWatch, onOpenStock }) {
  if (!rows.length) return null;
  return (
    <table className="tbl compact scan-tbl">
      <thead>
        <tr><th>评分</th><th>名称</th><th>现价</th><th>涨幅</th><th>量能</th><th>换手</th><th>流通</th><th>命中点</th><th></th></tr>
      </thead>
      <tbody>
        {rows.map((s) => (
          <tr key={s.code}>
            <td><span className={`lb ${s.score >= 80 ? 'lb-high' : ''}`} title={(s.breakdown || []).map((b) => `${b.k} +${b.v}`).join('　')}>{s.score}</span></td>
            <td className="name"><span className="name-link" onClick={() => onOpenStock(s.code, s.name)}>{s.name}<small>{s.code}</small></span></td>
            <td className="bold">{fmtPrice(s.price)}</td>
            <td className={`bold ${pctCls(s.pct)}`}>{fmtPct(s.pct)}</td>
            <td className={s.volTimes >= 2 ? 'up' : ''}>{s.volTimes != null ? s.volTimes + '×' : '-'}</td>
            <td>{s.turnover != null ? s.turnover.toFixed(1) + '%' : '-'}</td>
            <td>{fmtCap(s.floatCap)}</td>
            <td className="muted reasons-cell">{(s.reasons || []).join(' · ')}</td>
            <td><button className="mini" onClick={() => onWatch(s.code, s.name)}>+自选</button></td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/**
 * 一个形态的结果区：工具条 + 卡片/列表。
 * rows 传服务端给的完整候选（已按分数排序），内部按 n 截断。
 */
function ScanResults({ rows, topn, setTopn, view, setView, onWatch, onOpenStock, emptyText }) {
  if (!rows.length) return <div className="empty">{emptyText}</div>;
  const shown = rows.slice(0, topn);
  return (
    <>
      <ScanToolbar total={rows.length} n={topn} setN={setTopn} view={view} setView={setView} />
      {view === 'card'
        ? <ScanCards rows={shown} onWatch={onWatch} onOpenStock={onOpenStock} emptyText={emptyText} />
        : <ScanList rows={shown} onWatch={onWatch} onOpenStock={onOpenStock} />}
    </>
  );
}

// 紧凑卡片网格（2026-11-08 替换长表格）：一行一只，横排关键数字，命中点做成标签，节省纵向空间
// 默认展示前 3 张，其余折叠；多于 3 只时显示「展开 N 只」按钮，点击展开全部
function ScanCards({ rows, onWatch, onOpenStock, emptyText }) {
  const [expanded, setExpanded] = useState(false);
  if (!rows.length) return <div className="empty">{emptyText}</div>;
  const shown = expanded ? rows : rows.slice(0, 3);
  const hidden = rows.length - shown.length;
  return (
    <div className="scan-cards">
      {shown.map((s) => (
        <div className="scan-card" key={s.code}>
          <div className="scan-card-head">
            <span className={`lb ${s.score >= 80 ? 'lb-high' : ''}`} title={(s.breakdown || []).map((b) => `${b.k} +${b.v}`).join('　')}>
              {s.score}
            </span>
            <span className="name-link" onClick={() => onOpenStock(s.code, s.name)}>{s.name}</span>
            <span className={`bold ${pctCls(s.pct)}`}>{fmtPct(s.pct)}</span>
            <span className="flex-sp" />
            <button className="mini" onClick={() => onWatch(s.code, s.name)}>+自选</button>
          </div>
          <div className="scan-card-meta">
            <span>{fmtPrice(s.price)}</span>
            {s.volTimes != null && <span className={s.volTimes >= 2 ? 'up' : ''}>量{s.volTimes}×</span>}
            {s.turnover != null && <span>换手{s.turnover.toFixed(1)}%</span>}
            <span>{fmtCap(s.floatCap)}</span>
          </div>
          <div className="scan-card-tags">
            {(s.reasons || []).map((r, j) => <em key={j}>{r}</em>)}
          </div>
        </div>
      ))}
      {rows.length > 3 && (
        <button className="mini expand-btn" onClick={() => setExpanded((v) => !v)}>
          {expanded ? '▲ 收起' : `展开其余 ${hidden} 只`}
        </button>
      )}
    </div>
  );
}

export default function ScanPage({ tick, onWatch, onOpenStock, section = 'scan' }) {
  const [data, setData] = useState(null);
  const [sig, setSig] = useState(null);
  const [bt, setBt] = useState(null);
  const [loading, setLoading] = useState(false);
  const [auto, setAuto] = useState(true);
  const [ageMin, setAgeMin] = useState(1); // 起爆点爆量天数范围（可手动调）
  const [ageMax, setAgeMax] = useState(3);
  // 2026-11-12：每个形态各自「显示几只」（1~10）+ 全局卡片/列表视图，均持久化到 localStorage
  const [topn, setTopn] = useState(() => loadJson(SCAN_N_KEY, DEFAULT_TOPN));
  const [view, setView] = useState(() => { try { return localStorage.getItem(SCAN_VIEW_KEY) === 'list' ? 'list' : 'card'; } catch { return 'card'; } });
  useEffect(() => { try { localStorage.setItem(SCAN_N_KEY, JSON.stringify(topn)); } catch { /* 忽略 */ } }, [topn]);
  useEffect(() => { try { localStorage.setItem(SCAN_VIEW_KEY, view); } catch { /* 忽略 */ } }, [view]);
  // 候选数变化时把越界的 N 收回来（例如上一轮 8 只、这轮只有 4 只候选）
  useEffect(() => {
    if (!data) return;
    setTopn((cur) => {
      const next = { ...cur };
      let changed = false;
      for (const k of Object.keys(DEFAULT_TOPN)) {
        if (k === 'biaoge') continue;
        const cap = Math.max(1, Math.min(SCAN_MAX_N, (data[k] || []).length));
        if (next[k] > cap) { next[k] = cap; changed = true; }
      }
      return changed ? next : cur;
    });
  }, [data]);
  const setN = (k, v) => setTopn((cur) => ({ ...cur, [k]: Math.max(1, Math.min(SCAN_MAX_N, v)) }));

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await api('scan?ageMin=' + ageMin + '&ageMax=' + ageMax));
    } catch { /* 保留旧数据 */ }
    setLoading(false);
  }, [ageMin, ageMax]);

  useEffect(() => {
    load();
    if (!auto) return;
    const t = setInterval(load, 60_000);
    return () => clearInterval(t);
  }, [load, auto]);

  useEffect(() => {
    api('backtest').then(setBt).catch(() => {});
  }, [data?.meta?.historyCount, data?.meta?.lastBarDate]);

  // 信号闭环统计（次日收益/胜率）
  useEffect(() => {
    const load = () => api('signals/stats').then((d) => d && !d.error && setSig(d)).catch(() => {});
    load();
    if (CLOUD) return;
    const t = setInterval(load, 5 * 60_000);
    return () => clearInterval(t);
  }, []);

  const meta = data?.meta;
  const historyReady = meta?.historyReady;

  return (
    <div className="page">
      <h2 className="page-title">
        {section === 'reflow' ? '龙头回流预期' : '形态选股扫描器'}
        <span className="page-tag">{loading ? '扫描中…' : `快照 ${meta?.snapshotCount || 0} 只`}</span>
        <label className="auto-label"><input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} /> 60秒自动扫描</label>
        <button className="mini" onClick={load}>立即扫描</button>
      </h2>

      {!historyReady && (
        <div className="hint warm-hint" style={{ marginBottom: 10 }}>
          日线历史库{'下载中 ' + (meta ? `${meta.downloadDone}/${meta.downloadTotal}` : '') + '（首次约 3~10 分钟，完成后扫描才有结果）'}
        </div>
      )}
      {historyReady && (
        <div className="hint" style={{ marginBottom: 10 }}>
          历史库 {meta.historyCount} 只 · 最新bar {meta.lastBarDate} · 基于最新全市场快照实时计算
        </div>
      )}

      {/* 策略回测只放形态选股页（2026-11-07 用户反馈：与龙头回流页重复）；回流页给指引 */}
      {section !== 'reflow' ? (
      <div className="panel" style={{ marginBottom: 12 }}>
        <h3>策略回测（本地历史库重放 · 信号次日开盘买入）</h3>
        {bt && (bt.difang?.count > 0 || bt.huita?.count > 0 || bt.maClimb?.count > 0) ? (
          <table className="tbl compact">
            <thead><tr><th>策略</th><th>触发次数</th><th>买入日均收益</th><th>第3日</th><th>第5日</th><th>3日内最大冲高</th><th>第3日胜率</th><th>盈亏比</th></tr></thead>
            <tbody>
              {[bt.difang, bt.huita, bt.maClimb, bt.duiliang, bt.duiliangEarly].filter(Boolean).map((s) => (
                <tr key={s.name}>
                  <td className="name">{s.name}</td>
                  <td>{s.count}</td>
                  <td className={s.r1 > 0 ? 'up' : 'down'}>{s.r1}%</td>
                  <td className={s.r3 > 0 ? 'up' : 'down'}>{s.r3}%</td>
                  <td className={s.r5 > 0 ? 'up' : 'down'}>{s.r5}%</td>
                  <td className="up">{s.max3}%</td>
                  <td>{s.win3 != null ? s.win3 + '%' : '-'}</td>
                  <td>{s.pl ?? '-'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <div className="empty">历史库下载完成后自动出回测（当前 {bt?.stockCount || 0} 只就绪）</div>}
        <div className="hint">回测口径：信号日收盘确认 → 次日开盘买入 → 第1/3/5日收盘卖出；含手续费未计。历史代表过去，不保证未来。</div>
      </div>
      ) : (
        <div className="hint" style={{ marginBottom: 12 }}>策略胜率回测与「形态选股」共用一套引擎，统一在形态选股页展示，此处不重复。</div>
      )}

      {/* 信号闭环：自己的信号 historically 赚不赚（回流页只看自己相关的信号行，2026-11-07 去重） */}
      <div className="panel" style={{ marginBottom: 12 }}>
        <h3>信号档案 · 次日收益统计<span className="page-tag">自己的信号自己验</span></h3>
        {(() => {
          const ALL = [['battle', '作战单定稿票'], ['auction', '竞价候选'], ['fangliang', '放量突破'], ['huita', '缩量回踩'], ['maClimb', '沿着均线小阳'], ['reflow', '龙头回流'], ['duiliang', '堆量·持续放量平台'], ['duiliangEarly', '刚开始堆量·起爆点']];
          const rows = section === 'reflow' ? ALL.filter(([k]) => k === 'reflow') : ALL;
          if (!sig || !rows.some(([k]) => sig[k]?.stat)) return <div className="empty">信号样本积累中（定稿票/竞价候选/放量/回踩/回流 出信号后自动统计）</div>;
          return (
          <table className="tbl compact">
            <thead><tr><th>信号类型</th><th>样本数</th><th>覆盖天数</th><th>次日均收益</th><th>胜率</th><th>最好</th><th>最差</th></tr></thead>
            <tbody>
              {rows.map(([k, label]) => {
                const st = sig[k]?.stat;
                if (!st) return null;
                return (
                  <tr key={k}>
                    <td className="name">{label}</td>
                    <td>{st.count}</td>
                    <td>{st.days}</td>
                    <td className={st.avg > 0 ? 'up bold' : 'down bold'}>{st.avg > 0 ? '+' : ''}{st.avg}%</td>
                    <td className={st.winRate >= 50 ? 'up' : 'down'}>{st.winRate}%</td>
                    <td className="up">{st.best}%</td>
                    <td className="down">{st.worst}%</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          );
        })()}
        <div className="hint">{sig?.note}</div>
      </div>

      {section !== 'reflow' && (
        <>
          <div className="panel" style={{ marginBottom: 12 }}>
            <h3>底部放量 <span className="page-tag">低位启动 · 打板/半路助攻</span></h3>
            <div className="st-tagline">
              <span>低位首次放量 = 资金进场信号，量价配合确认有效突破；用于打板与半路的助攻仓，不单独开仓。</span>
              {bt?.difang && <span className="st-stats">历史胜率 <b>{bt.difang.win3}%</b> · 3日均收 <b className={bt.difang.r3 >= 0 ? 'up' : 'down'}>{bt.difang.r3}%</b> · 次日均收 <b className={bt.difang.r1 >= 0 ? 'up' : 'down'}>{bt.difang.r1}%</b> · 样本 {bt.difang.count}</span>}
              <span className="muted" style={{ fontSize: 10 }}>*历史回测，不代表未来收益</span>
            </div>
            <ScoreSummary rows={data?.fangliang || []} label="放量突破：" />
            <ScanResults rows={data?.fangliang || []} topn={topn.fangliang} setTopn={(v) => setN('fangliang', v)}
              view={view} setView={setView} onWatch={onWatch} onOpenStock={onOpenStock}
              emptyText={historyReady ? '当前无符合条件的标的' : '等待历史库就绪'} />
          </div>
          <div className="panel">
            <h3>缩量回踩 <span className="page-tag">强势股低吸</span></h3>
            <div className="st-tagline">
              <span>强势股回踩均线缩量企稳 = 低吸狙击位；博反弹修复，破位即走不恋战。</span>
              {bt?.huita && <span className="st-stats">历史胜率 <b>{bt.huita.win3}%</b> · 3日均收 <b className={bt.huita.r3 >= 0 ? 'up' : 'down'}>{bt.huita.r3}%</b> · 次日均收 <b className={bt.huita.r1 >= 0 ? 'up' : 'down'}>{bt.huita.r1}%</b> · 样本 {bt.huita.count}</span>}
              <span className="muted" style={{ fontSize: 10 }}>*历史回测，不代表未来收益</span>
            </div>
            <ScoreSummary rows={data?.huita || []} label="缩量回踩：" />
            <ScanResults rows={data?.huita || []} topn={topn.huita} setTopn={(v) => setN('huita', v)}
              view={view} setView={setView} onWatch={onWatch} onOpenStock={onOpenStock}
              emptyText={historyReady ? '当前无符合条件的标的' : '等待历史库就绪'} />
          </div>
          <div className="panel">
            <h3>沿着均线小阳 <span className="page-tag">趋势跟随 · 温和吸筹</span></h3>
            <div className="st-tagline">
              <span>连续小阳沿 MA 上行 = 温和吸筹，主升浪前的潜伏形态；适合提前埋伏等放量。</span>
              {bt?.maClimb && <span className="st-stats">历史胜率 <b>{bt.maClimb.win3}%</b> · 3日均收 <b className={bt.maClimb.r3 >= 0 ? 'up' : 'down'}>{bt.maClimb.r3}%</b> · 次日均收 <b className={bt.maClimb.r1 >= 0 ? 'up' : 'down'}>{bt.maClimb.r1}%</b> · 样本 {bt.maClimb.count}</span>}
              <span className="muted" style={{ fontSize: 10 }}>*历史回测，不代表未来收益</span>
            </div>
            <ScoreSummary rows={data?.maClimb || []} label="沿着均线小阳：" />
            <ScanResults rows={data?.maClimb || []} topn={topn.maClimb} setTopn={(v) => setN('maClimb', v)}
              view={view} setView={setView} onWatch={onWatch} onOpenStock={onOpenStock}
              emptyText={historyReady ? '当前无符合条件的标的' : '等待历史库就绪'} />
          </div>
          <div className="panel">
            <h3>堆量 · 持续放量平台 <span className="page-tag">高换手持续 · 资金高位换手</span></h3>
            <div className="st-tagline">
              <span>某日爆巨量后量能上台阶并维持住、高换手持续不缩回 = 资金持续高位换手；可能是主力接力/洗盘，也可能是派发出货——务必结合位置（越高越警惕）与趋势判断，破位即走。</span>
              {bt?.duiliang && <span className="st-stats">历史胜率 <b>{bt.duiliang.win3}%</b> · 3日均收 <b className={bt.duiliang.r3 >= 0 ? 'up' : 'down'}>{bt.duiliang.r3}%</b> · 次日均收 <b className={bt.duiliang.r1 >= 0 ? 'up' : 'down'}>{bt.duiliang.r1}%</b> · 样本 {bt.duiliang.count}</span>}
              <span className="muted" style={{ fontSize: 10 }}>*历史回测，不代表未来收益</span>
            </div>
            <ScoreSummary rows={data?.duiliang || []} label="堆量平台：" />
            <ScanResults rows={data?.duiliang || []} topn={topn.duiliang} setTopn={(v) => setN('duiliang', v)}
              view={view} setView={setView} onWatch={onWatch} onOpenStock={onOpenStock}
              emptyText={historyReady ? '当前无符合条件的标的' : '等待历史库就绪'} />
          </div>
          <div className="panel" style={{ borderColor: 'var(--up)' }}>
            <h3>刚开始堆量 · 起爆点 <span className="page-tag">爆量 {ageMin}~{ageMax} 天</span></h3>
            <div className="st-tagline">
              <span>爆量刚上台阶、爆量日够猛（≥3 倍）、且没缩回去 = 起爆黄金窗口。爆量太久容易接盘派发，天数范围可手动调；适合起爆后回踩不破爆量日低点时分批介入，冲高主动止盈。</span>
              {bt?.duiliangEarly && <span className="st-stats">历史胜率 <b>{bt.duiliangEarly.win3}%</b> · 3日均收 <b className={bt.duiliangEarly.r3 >= 0 ? 'up' : 'down'}>{bt.duiliangEarly.r3}%</b> · 3日max冲高 <b>{bt.duiliangEarly.max3}%</b> · 样本 {bt.duiliangEarly.count}</span>}
              <span className="muted" style={{ fontSize: 10 }}>*回测为默认2-3天口径，仅作参考</span>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '8px 0', flexWrap: 'wrap' }}>
              <span className="muted" style={{ fontSize: 12 }}>爆量天数</span>
              <input type="number" min="1" max="30" value={ageMin} aria-label="最小爆量天数"
                onChange={(e) => setAgeMin(Math.max(1, Math.min(30, Number(e.target.value) || 1)))}
                style={{ width: 54, padding: '3px 6px', borderRadius: 6, border: '1px solid rgba(140,140,140,0.5)', background: 'transparent', color: 'inherit' }} />
              <span className="muted">~</span>
              <input type="number" min="1" max="30" value={ageMax} aria-label="最大爆量天数"
                onChange={(e) => setAgeMax(Math.max(1, Math.min(30, Number(e.target.value) || 1)))}
                style={{ width: 54, padding: '3px 6px', borderRadius: 6, border: '1px solid rgba(140,140,140,0.5)', background: 'transparent', color: 'inherit' }} />
              <span className="muted" style={{ fontSize: 12 }}>天</span>
              {[[1, 2], [1, 3], [1, 5], [1, 7]].map(([lo, hi]) => {
                const on = ageMin === lo && ageMax === hi;
                return (
                  <button key={lo + '-' + hi} onClick={() => { setAgeMin(lo); setAgeMax(hi); }}
                    style={{ fontSize: 11, padding: '3px 9px', borderRadius: 6, cursor: 'pointer',
                      border: '1px solid ' + (on ? 'var(--up)' : 'rgba(140,140,140,0.5)'),
                      background: on ? 'var(--up)' : 'transparent', color: on ? '#fff' : 'inherit' }}>
                    {lo}-{hi}天
                  </button>
                );
              })}
              <span className="muted" style={{ fontSize: 11 }}>改动即重扫全市场</span>
            </div>
            <ScoreSummary rows={data?.duiliangEarly || []} label="起爆点：" />
            <ScanResults rows={data?.duiliangEarly || []} topn={topn.duiliangEarly} setTopn={(v) => setN('duiliangEarly', v)}
              view={view} setView={setView} onWatch={onWatch} onOpenStock={onOpenStock}
              emptyText={historyReady ? '当前无刚起爆标的（起爆点稀有，宁缺毋滥）' : '等待历史库就绪'} />
          </div>
          {/* 彪哥策略 8 则：折叠面板（趋势/量化补充，原三策略不动） */}
          <BiaogePanel biaoge={data?.biaoge} onWatch={onWatch} onOpenStock={onOpenStock} historyReady={historyReady}
            topn={topn.biaoge} setTopn={(v) => setN('biaoge', v)} view={view} setView={setView} />
        </>
      )}

      {section === 'reflow' && (
        <div className="panel">
          <h3>回流候选 <span className="page-tag">断板龙头 · 二波博弈</span></h3>
            <div className="st-tagline">
              <span>题材龙头断板 1~3 天缩量企稳 = 二波博弈位；次日竞价高开即回流确认，低开放弃。</span>
              <span className="st-stats muted">回测样本积累中</span>
            </div>
          <table className="tbl">
            <thead>
              <tr><th>评分</th><th>名称</th><th>现价</th><th>涨幅</th><th>断板</th><th>昨日高度</th><th>量能倍数</th><th>命中点</th><th></th></tr>
            </thead>
            <tbody>
              {(data?.reflow || []).length === 0 && (
                <tr><td colSpan={9} className="empty">{historyReady ? '当前无回流候选（或历史库刚就绪，等下一轮扫描）' : '等待历史库就绪'}</td></tr>
              )}
              {(data?.reflow || []).map((s) => (
                <tr key={s.code}>
                  <td><span className={`lb ${s.score >= 75 ? 'lb-high' : ''}`}>{s.score}</span></td>
                  <td className="name"><span className="name-link" onClick={() => onOpenStock(s.code, s.name)}>{s.name}<small>{s.code}</small></span></td>
                  <td className={pctCls(s.pct)}>{fmtPrice(s.price)}</td>
                  <td className={`bold ${pctCls(s.pct)}`}>{fmtPct(s.pct)}</td>
                  <td>第 {s.gapDays} 天</td>
                  <td>{s.prevLianban ? s.prevLianban + '板' : '-'}</td>
                  <td>{s.volTimes != null ? s.volTimes + '×' : '-'}</td>
                  <td className="muted reasons-cell">{(s.reasons || []).join(' · ')}</td>
                  <td><button className="mini" onClick={() => onWatch(s.code, s.name)}>+自选</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
