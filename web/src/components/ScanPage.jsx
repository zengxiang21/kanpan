// 形态选股 v2：顶部策略 Tab 切换直达选股卡片，回测与信号档案折叠在下方，消除首屏 800px 噪音
import { useEffect, useState, useCallback } from 'react';
import { fmtPrice, fmtPct, pctCls, fmtCap } from '../lib/format.js';
import { api, CLOUD } from '../lib/api.js';

export const SCAN_MAX_N = 10;
const SCAN_N_KEY = 'scan-topn-v1';
const SCAN_VIEW_KEY = 'scan-view-v1';
const DEFAULT_TOPN = {
  fangliang: 6, oversoldVolYang: 6, bigYinRev: 6, vcp: 6, duiliang: 6, maClimb: 6,
  biaoge: 6, sequoia: 6, legacy: 6,
};

// 5 年完整牛熊回测（2022–2026）筛选出的 6 大核心策略
const CORE_STRATS = [
  { key: 'fangliang', btKey: 'difang', label: '📈 顺势底放量', desc: '60日低位 + 放量≥2.2× + 光头强收≥75%（大盘上涨≥60%时5年胜率56%/近4年全正，建议持3–5日）' },
  { key: 'oversoldVolYang', btKey: 'oversoldVolYang', label: '🌱 超跌首阳', desc: '前5日深跌≤-10% + 低位放量收光头阳（5年胜率64% / 5日均+4.32% / 牛熊双正，适合3–10日波段）' },
  { key: 'bigYinRev', btKey: 'bigYinRev', label: '🔥 低位大阴反包', desc: 'MA20<MA60 低位恐慌大跌≤-7% 次日放量吞没反包（5年胜率64% / 10日等权第1，精选狙击配止损）' },
  { key: 'vcp', btKey: 'vcp', label: '💎 VCP收缩', desc: '多头趋势振幅收敛(>12%→<9%) + 放量破10日高（5年5/5年年正收益，牛熊通吃）' },
  { key: 'duiliang', btKey: 'duiliang', label: '📦 堆量平台', desc: '爆量后量能上台阶≥5×不塌回 + 大阳锚定（5年3日等权第1，只做3–5日短线不恋战）' },
  { key: 'maClimb', btKey: 'maClimb', label: '🌿 均线小阳', desc: '沿多头均线连续小阳温和吸筹（5年5/5年年正收益，10日等权为大盘近2倍，建议持5–10日）' },
];

const LEGACY_META = [
  ['duiliangEarly', '起爆点(旧)', '早期爆量1~3天（5年长周期回测偏弱，仅作观察参考）'],
  ['huita', '缩量回踩(旧)', '近10日强势后缩量回踩MA5/10（信号较密、5年弹性偏低，仅作观察）'],
];

const BIAOGE_META = [
  ['ma_bullish', '均线多头', 'MA5>10>20 + 站上MA20 + 量比≥1'],
  ['macd_golden', 'MACD金叉', '3日内金叉 + 量比≥1'],
  ['volume_breakout', '量能突破', '20日新高 + 布林上轨 + 量比≥1.5'],
  ['one_yang', '一阳穿三线', '三连缩量阴后大阳穿MA5/10/20'],
  ['momentum_quality', '动量质量', '60日≥10% + 20日≥2% + RSI≤75'],
  ['rsi_reversal', 'RSI反转', 'RSI14<35 + 今日收涨'],
  ['box_breakout', '箱体突破', '20日窄箱体(≤15%) + 放量突破'],
  ['limit_up_gene', '涨停基因', '20日内有板 + 站MA10 + 未板'],
  ['etf_trend_takeoff', 'ETF趋势', 'ETF多头排列 + 20日正动量'],
  ['etf_cold_rebound', 'ETF超跌', '60日回撤≥15% + 缩量收阳'],
  ['etf_bottom_volume', 'ETF放量', '60日低位 + 放量≥1.8×收涨'],
  ['etf_momentum_rotation', 'ETF轮动', '全ETF池20日动量前8'],
];

const SEQUOIA_META = [
  ['rps', 'RPS强度', '120日涨幅前10% + 近新高'],
  ['turtle', '海龟突破', '破20日高 + 成交过亿 + 实体阳'],
  ['ma_volume', '均线放量', 'MA5金叉MA20 + 量>20日均1.5×'],
  ['htf', '高窄旗', '40日>60% 后10日窄幅缩量整理'],
  ['shakeout', '涨停洗盘', '昨板今放量收阴不破昨收'],
  ['limit_down', '跌停反包', '上升趋势中放量跌停错杀'],
];

function loadJson(key, fallback) {
  try { const v = JSON.parse(localStorage.getItem(key) || 'null'); return v && typeof v === 'object' ? { ...fallback, ...v } : fallback; }
  catch { return fallback; }
}

function ScanToolbar({ total, n, setN, view, setView, hiCount }) {
  const max = Math.max(1, Math.min(SCAN_MAX_N, total || 1));
  return (
    <div className="scan-toolbar">
      <span className="muted" style={{ fontSize: 12 }}>
        命中 <b>{total}</b> 只{hiCount > 0 && <> · <b className="up">高分(≥80) {hiCount}</b></>}
      </span>
      <span className="muted" style={{ fontSize: 12, marginLeft: 8 }}>显示</span>
      <button className="mini" disabled={n <= 1} onClick={() => setN(n - 1)}>−</button>
      <b className="scan-toolbar-n">{Math.min(n, total || n)}</b>
      <button className="mini" disabled={n >= max} onClick={() => setN(n + 1)}>+</button>
      <span className="flex-sp" />
      <div className="scan-view-switch">
        <button className={`mini ${view === 'card' ? 'active-mini' : ''}`} onClick={() => setView('card')}>卡片</button>
        <button className={`mini ${view === 'list' ? 'active-mini' : ''}`} onClick={() => setView('list')}>列表</button>
      </div>
    </div>
  );
}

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
            <td><span className={`lb ${s.score >= 80 ? 'lb-high' : ''}`} title={(s.breakdown || []).map((b) => `${b.k} +${b.v}`).join(' ')}>{s.score}</span></td>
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

function ScanCards({ rows, onWatch, onOpenStock, emptyText }) {
  if (!rows.length) return <div className="empty">{emptyText}</div>;
  return (
    <div className="scan-cards">
      {rows.map((s) => (
        <div className="scan-card" key={s.code}>
          <div className="scan-card-head">
            <span className={`lb ${s.score >= 80 ? 'lb-high' : ''}`} title={(s.breakdown || []).map((b) => `${b.k} +${b.v}`).join(' ')}>{s.score}</span>
            <span className="name-link" onClick={() => onOpenStock(s.code, s.name)}>{s.name}</span>
            <span className={`bold ${pctCls(s.pct)}`}>{fmtPct(s.pct)}</span>
            <span className="flex-sp" />
            <button className="mini" onClick={() => onWatch(s.code, s.name)}>+自选</button>
          </div>
          <div className="scan-card-meta">
            <span>{fmtPrice(s.price)}</span>
            {s.volTimes != null && <span className={s.volTimes >= 2 ? 'up' : ''}>量{s.volTimes}×</span>}
            {s.turnover != null && <span>换{s.turnover.toFixed(1)}%</span>}
            <span>{fmtCap(s.floatCap)}</span>
          </div>
          <div className="scan-card-tags">
            {(s.reasons || []).slice(0, 4).map((r, j) => <em key={j}>{r}</em>)}
          </div>
        </div>
      ))}
    </div>
  );
}

export default function ScanPage({ onWatch, onOpenStock, section = 'scan' }) {
  const [data, setData] = useState(null);
  const [sig, setSig] = useState(null);
  const [bt, setBt] = useState(null);
  const [loading, setLoading] = useState(false);
  const [auto, setAuto] = useState(true);
  const [activeTab, setActiveTab] = useState('fangliang');
  const [subKey, setSubKey] = useState({ biaoge: 'ma_bullish', sequoia: 'rps', legacy: 'duiliangEarly' });
  const [ageMin, setAgeMin] = useState(1);
  const [ageMax, setAgeMax] = useState(3);
  const [topn, setTopn] = useState(() => loadJson(SCAN_N_KEY, DEFAULT_TOPN));
  const [view, setView] = useState(() => { try { return localStorage.getItem(SCAN_VIEW_KEY) === 'list' ? 'list' : 'card'; } catch { return 'card'; } });

  useEffect(() => { try { localStorage.setItem(SCAN_N_KEY, JSON.stringify(topn)); } catch {} }, [topn]);
  useEffect(() => { try { localStorage.setItem(SCAN_VIEW_KEY, view); } catch {} }, [view]);

  const setN = (k, v) => setTopn((cur) => ({ ...cur, [k]: Math.max(1, Math.min(SCAN_MAX_N, v)) }));

  const load = useCallback(async () => {
    setLoading(true);
    try { setData(await api(`scan?ageMin=${ageMin}&ageMax=${ageMax}`)); } catch {}
    setLoading(false);
  }, [ageMin, ageMax]);

  useEffect(() => {
    load();
    if (!auto) return;
    const t = setInterval(load, 60_000);
    return () => clearInterval(t);
  }, [load, auto]);

  useEffect(() => { api('backtest').then(setBt).catch(() => {}); }, [data?.meta?.historyCount, data?.meta?.lastBarDate]);
  useEffect(() => {
    const f = () => api('signals/stats').then((d) => d && !d.error && setSig(d)).catch(() => {});
    f();
    if (CLOUD) return;
    const t = setInterval(f, 300_000);
    return () => clearInterval(t);
  }, []);

  const meta = data?.meta;
  const historyReady = meta?.historyReady;
  const biaogeTotal = BIAOGE_META.reduce((s, [k]) => s + (data?.biaoge?.[k]?.length || 0), 0);
  const sequoiaTotal = SEQUOIA_META.reduce((s, [k]) => s + (data?.sequoia?.[k]?.length || 0), 0);
  const legacyTotal = LEGACY_META.reduce((s, [k]) => s + (data?.[k]?.length || 0), 0);

  if (section === 'reflow') {
    const reflowRows = data?.reflow || [];
    const rfStat = sig?.reflow?.stat;
    return (
      <div className="page">
        <h2 className="page-title">
          龙头回流预期
          <span className="page-tag">{loading ? '扫描中…' : `${reflowRows.length} 只候选`}</span>
          <label className="auto-label"><input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} /> 自动</label>
          <button className="mini" onClick={load}>刷新</button>
        </h2>

        <div className="panel" style={{ marginBottom: 10 }}>
          <div className="v2-strip" style={{ marginBottom: 8 }}>
            <span>断板 1~3 天缩量企稳 = 二波博弈位，次日竞价高开确认，低开放弃</span>
            {rfStat && <span>历史次日 <b>{rfStat.avg > 0 ? '+' : ''}{rfStat.avg}%</b> · 胜率 <b>{rfStat.winRate}%</b> ({rfStat.count}笔)</span>}
          </div>
          <table className="tbl compact">
            <thead>
              <tr><th>评分</th><th>名称</th><th>现价</th><th>涨幅</th><th>断板</th><th>昨高</th><th>量能</th><th>命中点</th><th></th></tr>
            </thead>
            <tbody>
              {reflowRows.length === 0 && (
                <tr><td colSpan={9} className="empty">{historyReady ? '当前无回流候选' : '等待历史库就绪'}</td></tr>
              )}
              {reflowRows.map((s) => (
                <tr key={s.code}>
                  <td><span className={`lb ${s.score >= 75 ? 'lb-high' : ''}`}>{s.score}</span></td>
                  <td className="name"><span className="name-link" onClick={() => onOpenStock(s.code, s.name)}>{s.name}<small>{s.code}</small></span></td>
                  <td>{fmtPrice(s.price)}</td>
                  <td className={`bold ${pctCls(s.pct)}`}>{fmtPct(s.pct)}</td>
                  <td>第{s.gapDays}天</td>
                  <td>{s.prevLianban ? `${s.prevLianban}板` : '-'}</td>
                  <td>{s.volTimes != null ? `${s.volTimes}×` : '-'}</td>
                  <td className="muted reasons-cell">{(s.reasons || []).join(' · ')}</td>
                  <td><button className="mini" onClick={() => onWatch(s.code, s.name)}>+自选</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  // 当前选中的策略数据
  const isCore = CORE_STRATS.some((s) => s.key === activeTab);
  const coreMeta = CORE_STRATS.find((s) => s.key === activeTab);
  const extList = activeTab === 'biaoge' ? BIAOGE_META : activeTab === 'sequoia' ? SEQUOIA_META : LEGACY_META;
  const activeExtKey = activeTab === 'biaoge' ? subKey.biaoge : activeTab === 'sequoia' ? subKey.sequoia : subKey.legacy;
  const extMeta = extList.find(([k]) => k === activeExtKey) || extList[0];
  const allRows = isCore
    ? (data?.[activeTab] || [])
    : activeTab === 'biaoge'
      ? (data?.biaoge?.[activeExtKey] || [])
      : activeTab === 'sequoia'
        ? (data?.sequoia?.[activeExtKey] || [])
        : (data?.[activeExtKey] || []);
  const nShow = topn[activeTab] || 6;
  const shownRows = allRows.slice(0, nShow);
  const curBt = isCore && coreMeta
    ? bt?.[coreMeta.btKey]
    : activeTab === 'legacy'
      ? bt?.[activeExtKey]
      : null;
  const emptyText = historyReady ? '当前无符合条件的标的' : '等待历史库就绪';

  return (
    <div className="page">
      <h2 className="page-title">
        形态选股
        <span className="page-tag">
          {loading ? '扫描中…' : historyReady ? `历史库 ${meta.historyCount} 只 · ${meta.lastBarDate}` : '历史库加载中'}
        </span>
        <label className="auto-label"><input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} /> 60秒自动</label>
        <button className="mini" onClick={load}>立即扫描</button>
      </h2>

      {!historyReady && meta && (
        <div className="v2-strip" style={{ marginBottom: 10 }}>
          历史库下载中 {meta.downloadDone}/{meta.downloadTotal}，完成后自动出结果
        </div>
      )}

      {meta?.regimeAdvice && (
        <div className="v2-strip" style={{ marginBottom: 10, borderColor: meta.marketMode === 'strong' ? 'var(--up)' : meta.marketMode === 'weak' ? 'var(--warn)' : undefined }}>
          <span>🌡️ <b>今日温度适配</b> · {meta.regimeAdvice}</span>
        </div>
      )}

      {/* ① 策略切换条（5 年牛熊实测优选 6 大核心策略 + 扩展量化 + 旧版参考） */}
      <div className="sub-nav-bar" style={{ marginBottom: 10 }}>
        {CORE_STRATS.map((st) => (
          <button key={st.key} className={`sub-nav-btn ${activeTab === st.key ? 'active' : ''}`} onClick={() => setActiveTab(st.key)}>
            {st.label} <span className="muted">{data?.[st.key]?.length ?? 0}</span>
          </button>
        ))}
        <button className={`sub-nav-btn ${activeTab === 'biaoge' ? 'active' : ''}`} onClick={() => setActiveTab('biaoge')}>
          ⚡ 趋势量化 <span className="muted">{biaogeTotal}</span>
        </button>
        <button className={`sub-nav-btn ${activeTab === 'sequoia' ? 'active' : ''}`} onClick={() => setActiveTab('sequoia')}>
          🏆 经典量化 <span className="muted">{sequoiaTotal}</span>
        </button>
        <button className={`sub-nav-btn ${activeTab === 'legacy' ? 'active' : ''}`} onClick={() => setActiveTab('legacy')}>
          🗂 旧版参考 <span className="muted">{legacyTotal}</span>
        </button>
      </div>

      {/* ② 当前策略选股主面板 */}
      <div className="panel" style={{ marginBottom: 10 }}>
        {!isCore && (
          <div className="toolbar" style={{ flexWrap: 'wrap', gap: 5, marginBottom: 8 }}>
            {extList.map(([k, label]) => {
              const cnt = (activeTab === 'biaoge' ? data?.biaoge?.[k] : activeTab === 'sequoia' ? data?.sequoia?.[k] : data?.[k])?.length || 0;
              return (
                <button key={k} className={`mini ${activeExtKey === k ? 'active-mini' : ''}`}
                  onClick={() => setSubKey((cur) => ({ ...cur, [activeTab]: k }))}>
                  {label} <span className="muted">{cnt}</span>
                </button>
              );
            })}
          </div>
        )}

        <div className="v2-strip" style={{ marginBottom: 8 }}>
          <span>{isCore ? coreMeta.desc : extMeta[2]}</span>
          {curBt && (
            <span>
              本地160日：3日 <b className={curBt.r3 >= 0 ? 'up' : 'down'}>{curBt.r3}%</b> · 5日 <b className={curBt.r5 >= 0 ? 'up' : 'down'}>{curBt.r5}%</b>
              {curBt.r10 != null && <> · 10日 <b className={curBt.r10 >= 0 ? 'up' : 'down'}>{curBt.r10}%</b></>}
              {' · '}胜率 <b>{curBt.win5 ?? curBt.win3}%</b> · 样本 {curBt.count}
            </span>
          )}
        </div>

        {activeTab === 'legacy' && activeExtKey === 'duiliangEarly' && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 8, flexWrap: 'wrap', fontSize: 12 }}>
            <span className="muted">爆量天数</span>
            <input type="number" min="1" max="30" value={ageMin} className="date-select" style={{ width: 52 }}
              onChange={(e) => setAgeMin(Math.max(1, Math.min(30, Number(e.target.value) || 1)))} />
            <span className="muted">~</span>
            <input type="number" min="1" max="30" value={ageMax} className="date-select" style={{ width: 52 }}
              onChange={(e) => setAgeMax(Math.max(1, Math.min(30, Number(e.target.value) || 1)))} />
            {[[1, 2], [1, 3], [1, 5], [1, 7]].map(([lo, hi]) => (
              <button key={lo + '-' + hi} className={`mini ${ageMin === lo && ageMax === hi ? 'active-mini' : ''}`}
                onClick={() => { setAgeMin(lo); setAgeMax(hi); }}>{lo}-{hi}天</button>
            ))}
          </div>
        )}

        <ScanToolbar total={allRows.length} n={nShow} setN={(v) => setN(activeTab, v)} view={view} setView={setView}
          hiCount={allRows.filter((r) => r.score >= 80).length} />

        {view === 'card'
          ? <ScanCards rows={shownRows} onWatch={onWatch} onOpenStock={onOpenStock} emptyText={emptyText} />
          : <ScanList rows={shownRows} onWatch={onWatch} onOpenStock={onOpenStock} />}
      </div>

      {/* ③ 策略回测 & 信号档案（折叠抽屉） */}
      <details className="panel v2-fold" style={{ marginBottom: 8 }}>
        <summary>📊 策略本地历史回测对比（6 大核心 + 旧版 + 全市场基线 · 次日开盘买入重放）</summary>
        <div style={{ marginTop: 8 }}>
          {bt && (bt.difang?.count > 0 || bt.maClimb?.count > 0 || bt.vcp?.count > 0) ? (
            <table className="tbl compact">
              <thead><tr><th>策略</th><th>次数</th><th>次日</th><th>3日</th><th>5日</th><th>10日</th><th>3日冲高</th><th>3日/5日胜率</th><th>盈亏比</th></tr></thead>
              <tbody>
                {[bt.difang, bt.oversoldVolYang, bt.bigYinRev, bt.vcp, bt.duiliang, bt.maClimb, bt.market, bt.duiliangEarly, bt.huita].filter(Boolean).map((s) => (
                  <tr key={s.name} style={s.name === '全市场基线' ? { background: 'rgba(255,255,255,0.03)' } : undefined}>
                    <td className="name">{s.name}</td><td>{s.count}</td>
                    <td className={s.r1 > 0 ? 'up' : 'down'}>{s.r1}%</td>
                    <td className={s.r3 > 0 ? 'up' : 'down'}>{s.r3}%</td>
                    <td className={s.r5 > 0 ? 'up' : 'down'}>{s.r5}%</td>
                    <td className={s.r10 != null ? (s.r10 > 0 ? 'up' : 'down') : 'muted'}>{s.r10 != null ? `${s.r10}%` : '-'}</td>
                    <td className="up">{s.max3}%</td>
                    <td>{s.win3 != null ? `${s.win3}%` : '-'}{s.win5 != null ? ` / ${s.win5}%` : ''}</td>
                    <td>{s.pl ?? '-'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : <div className="empty">历史库就绪后自动生成回测</div>}
        </div>
      </details>

      <details className="panel v2-fold">
        <summary>📈 实盘信号档案 · 次日收益统计</summary>
        <div style={{ marginTop: 8 }}>
          {(() => {
            const ALL = [
              ['battle', '作战单定稿'], ['auction', '竞价候选'],
              ['fangliang', '顺势底放量'], ['oversoldVolYang', '超跌首阳'], ['bigYinRev', '低位大阴反包'],
              ['vcp', 'VCP收缩'], ['duiliang', '堆量平台'], ['maClimb', '均线小阳'],
              ['reflow', '龙头回流'], ['duiliangEarly', '起爆点(旧)'], ['huita', '缩量回踩(旧)'],
            ];
            if (!sig || !ALL.some(([k]) => sig[k]?.stat)) return <div className="empty">样本积累中</div>;
            return (
              <table className="tbl compact">
                <thead><tr><th>类型</th><th>样本</th><th>天数</th><th>次日均收</th><th>胜率</th><th>最好</th><th>最差</th></tr></thead>
                <tbody>
                  {ALL.map(([k, label]) => {
                    const st = sig[k]?.stat;
                    if (!st) return null;
                    return (
                      <tr key={k}>
                        <td className="name">{label}</td><td>{st.count}</td><td>{st.days}</td>
                        <td className={st.avg > 0 ? 'up bold' : 'down bold'}>{st.avg > 0 ? '+' : ''}{st.avg}%</td>
                        <td className={st.winRate >= 50 ? 'up' : 'down'}>{st.winRate}%</td>
                        <td className="up">{st.best}%</td><td className="down">{st.worst}%</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            );
          })()}
        </div>
      </details>
    </div>
  );
}
