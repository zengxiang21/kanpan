// 外盘暗盘与 7×24 夜盘实时面板（默认精简核心标的 + 卡片/列表/热力图三视图 + 价格变动刷新高亮）
import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../lib/api.js';
import { useFlash } from '../lib/useFlash.js';

const CATS = ['全部', 'AI算力', '存储', '光通信', '加密金融', '商业航天', '巨头'];
// 默认展示的核心主要标的（避免首屏铺开 30+ 只太冗长，可一键展开全部）
const CORE_SYMS = new Set(['NVDA', 'TSLA', 'AMD', 'AVGO', 'TSM', 'MU', 'AAPL', 'META']);
const VIEW_KEY = 'kanpan_usdark_view';

const fmtPct = (v) => (v == null ? '—' : `${v > 0 ? '+' : ''}${v}%`);
const pctCls = (v) => (v > 0 ? 'up' : v < 0 ? 'down' : 'muted');

// A 股红涨绿跌热力色阶：按暗盘涨跌幅映射背景色与边框色
function heatStyle(pct) {
  const v = Number(pct) || 0;
  if (v >= 8) return { bg: 'linear-gradient(135deg, #c62828, #e53935)', bd: 'rgba(255,138,128,.6)', fg: '#fff' };
  if (v >= 5) return { bg: 'linear-gradient(135deg, #a82020, #c62828)', bd: 'rgba(255,110,100,.5)', fg: '#fff' };
  if (v >= 2.5) return { bg: 'linear-gradient(135deg, #7f1d1d, #991b1b)', bd: 'rgba(248,81,73,.45)', fg: '#ffecec' };
  if (v > 0.2) return { bg: 'linear-gradient(135deg, #4b181b, #651d20)', bd: 'rgba(248,81,73,.32)', fg: '#ffd6d6' };
  if (v <= -8) return { bg: 'linear-gradient(135deg, #0d6847, #15803d)', bd: 'rgba(110,231,183,.55)', fg: '#fff' };
  if (v <= -5) return { bg: 'linear-gradient(135deg, #115e43, #166534)', bd: 'rgba(52,211,153,.45)', fg: '#fff' };
  if (v <= -2.5) return { bg: 'linear-gradient(135deg, #134e3a, #14532d)', bd: 'rgba(46,204,143,.4)', fg: '#dcfce7' };
  if (v < -0.2) return { bg: 'linear-gradient(135deg, #123429, #164032)', bd: 'rgba(46,204,143,.28)', fg: '#bbf7d0' };
  return { bg: '#21262d', bd: 'var(--border)', fg: 'var(--text)' };
}

function fmtUsdVlm(v) {
  if (!v || !Number.isFinite(v)) return '';
  if (v >= 1e8) return `$${(v / 1e8).toFixed(2)}亿`;
  if (v >= 1e4) return `$${(v / 1e4).toFixed(0)}万`;
  return `$${Math.round(v)}`;
}

function fmtClock(ts) {
  if (!ts) return '';
  try {
    return new Date(ts).toLocaleTimeString('zh-CN', { hour12: false });
  } catch {
    return '';
  }
}

// 顶部 4 核心指数/龙头卡（带价格变动红绿闪烁）
function DarkSummaryCard({ label, item, tag }) {
  const flash = useFlash(item.darkPrice, 1400);
  return (
    <div className={`usd-summary-card ${flash}`}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', fontSize: 11 }}>
        <span className="muted">{label}</span>
        <small className="muted">{tag}</small>
      </div>
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', marginTop: 3 }}>
        <span className={`bold ${pctCls(item.darkPct)}`} style={{ fontSize: 21, fontVariantNumeric: 'tabular-nums' }}>
          {fmtPct(item.darkPct)}
        </span>
        <span style={{ fontSize: 12, fontVariantNumeric: 'tabular-nums' }}>
          <b>${item.darkPrice}</b>
          <small className="muted"> (收 ${item.regClose})</small>
        </span>
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 11, marginTop: 4 }}>
        <span className="muted">
          正盘: <span className={pctCls(item.regPct)}>{fmtPct(item.regPct)}</span>
        </span>
        {item.recoverPct != null && (
          <span className="usd-recover-pill">
            已收复 {item.recoverPct}% 跌幅
          </span>
        )}
      </div>
    </div>
  );
}

// 视图 1：单只标的卡片（带价格变动红绿闪烁）
function DarkStockCard({ s }) {
  const flash = useFlash(s.darkPrice, 1400);
  return (
    <div className={`usd-card ${flash}`}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 4 }}>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 5, minWidth: 0 }}>
          <b style={{ fontSize: 14, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{s.name}</b>
          {s.name !== s.sym && <small className="muted" style={{ fontSize: 10.5 }}>{s.sym}</small>}
        </div>
        <span
          className={`bold ${pctCls(s.darkPct)}`}
          style={{ fontSize: 15.5, fontVariantNumeric: 'tabular-nums', flex: 'none' }}
        >
          {fmtPct(s.darkPct)}
        </span>
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 11 }}>
        <span className="muted" style={{ fontVariantNumeric: 'tabular-nums' }}>
          暗盘 <b>${s.darkPrice}</b> <small>(收${s.regClose})</small>
        </span>
        {s.recoverPct != null ? (
          <span style={{ color: 'var(--up)', fontSize: 10.5, fontWeight: 600 }}>
            收复{s.recoverPct}%跌幅
          </span>
        ) : (
          <span className="muted" style={{ fontSize: 10 }}>{s.cat}</span>
        )}
      </div>
      <div className="muted" style={{ fontSize: 10.5, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={s.aMap}>
        映射A股：{s.aMap}
      </div>
    </div>
  );
}

// 视图 2：单只标的列表行（带价格变动红绿闪烁）
function DarkStockRow({ s }) {
  const flash = useFlash(s.darkPrice, 1400);
  return (
    <tr className={flash}>
      <td>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 5 }}>
          <b>{s.name}</b>
          {s.name !== s.sym && <small className="muted">{s.sym}</small>}
        </div>
        <div className="usd-mobile-map muted">{s.aMap}</div>
      </td>
      <td style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
        <span className={`bold ${pctCls(s.darkPct)}`} style={{ fontSize: 13.5 }}>{fmtPct(s.darkPct)}</span>
        {s.recoverPct != null && (
          <div style={{ fontSize: 10, color: 'var(--up)' }}>收复{s.recoverPct}%</div>
        )}
      </td>
      <td style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
        <div><b>${s.darkPrice}</b></div>
        <div className="muted" style={{ fontSize: 10.5 }}>收 ${s.regClose}</div>
      </td>
      <td style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }} className={pctCls(s.regPct)}>
        {fmtPct(s.regPct)}
      </td>
      <td style={{ whiteSpace: 'nowrap' }}>
        <span className="usd-cat-pill">{s.cat}</span>
      </td>
      <td className="usd-col-map muted" style={{ fontSize: 11 }}>{s.aMap}</td>
    </tr>
  );
}

// 视图 3：热力图单块（带价格变动红绿高亮边框/亮度脉冲）
function DarkHeatTile({ s, isBig, active, onClick }) {
  const flash = useFlash(s.darkPrice, 1400);
  const hs = heatStyle(s.darkPct);
  return (
    <button
      type="button"
      className={`usd-heat-tile ${isBig ? 'is-big' : ''} ${active ? 'is-active' : ''} ${flash}`}
      style={{ background: hs.bg, borderColor: active ? '#fff' : hs.bd, color: hs.fg }}
      title={`${s.name}(${s.sym}) 暗盘 ${fmtPct(s.darkPct)} · $${s.darkPrice} (收$${s.regClose}) · 映射A股：${s.aMap}`}
      onClick={onClick}
    >
      <div className="usd-ht-name">
        <span>{s.name}</span>
        {s.name !== s.sym && <small>{s.sym}</small>}
      </div>
      <div className="usd-ht-pct">{fmtPct(s.darkPct)}</div>
      <div className="usd-ht-sub">
        <span>${s.darkPrice}</span>
        {s.recoverPct != null && <span>收复{s.recoverPct}%</span>}
      </div>
    </button>
  );
}

export default function UsDarkPanel({ compact = true }) {
  const [data, setData] = useState(null);
  const [asc, setAsc] = useState(false); // false=降序(涨幅最高在前)，true=升序
  const [cat, setCat] = useState('全部');
  // 默认只展开核心主要标的（避免首屏太长），点击可展开全部
  const [expanded, setExpanded] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [view, setView] = useState(() => {
    try {
      const saved = localStorage.getItem(VIEW_KEY);
      if (saved === 'card' || saved === 'list' || saved === 'heatmap') return saved;
    } catch { /* ignore */ }
    return 'card';
  });
  const [pickedSym, setPickedSym] = useState(null);

  const switchView = (next) => {
    setView(next);
    try { localStorage.setItem(VIEW_KEY, next); } catch { /* ignore */ }
  };

  const loadData = useCallback((force = false) => {
    if (force) setRefreshing(true);
    return api(force ? 'usdark?force=1' : 'usdark')
      .then((r) => { if (r && !r.error) setData(r); })
      .catch(() => {})
      .finally(() => { if (force) setRefreshing(false); });
  }, []);

  useEffect(() => {
    loadData(false);
    const timer = setInterval(() => loadData(false), 10_000);
    return () => clearInterval(timer);
  }, [loadData]);

  // 每次数据刷新时间戳变化，顶栏时间徽标轻闪一下（让用户感知实时刷新在跑）
  const tickFlash = useFlash(data?.updatedAt, 1000);

  const stocks = data?.stocks || [];
  const sectors = data?.sectors || [];

  const filtered = useMemo(() => (
    stocks
      .filter((s) => cat === '全部' || s.cat === cat)
      .slice()
      .sort((a, b) => (asc ? a.darkPct - b.darkPct : b.darkPct - a.darkPct))
  ), [stocks, cat, asc]);

  // 未展开时：在「全部」下只展示 8 只核心龙头；选具体板块时最多展示前 6 只
  const displayList = useMemo(() => {
    if (expanded) return filtered;
    if (cat === '全部') {
      const core = filtered.filter((s) => CORE_SYMS.has(s.sym));
      return core.length ? core : filtered.slice(0, 8);
    }
    return filtered.slice(0, compact ? 6 : 8);
  }, [filtered, expanded, cat, compact]);

  // 热力图分组（基于当前 displayList，未展开时也精简只展示主要标的）
  const heatGroups = useMemo(() => {
    if (cat !== '全部') {
      const avg = displayList.length ? +(displayList.reduce((a, b) => a + b.darkPct, 0) / displayList.length).toFixed(2) : 0;
      return [{ cat, avgPct: avg, rows: displayList }];
    }
    const map = new Map();
    for (const s of displayList) {
      if (!map.has(s.cat)) map.set(s.cat, []);
      map.get(s.cat).push(s);
    }
    return [...map.entries()]
      .map(([gCat, rows]) => ({
        cat: gCat,
        avgPct: +(rows.reduce((a, b) => a + b.darkPct, 0) / rows.length).toFixed(2),
        rows,
      }))
      .sort((a, b) => (asc ? a.avgPct - b.avgPct : b.avgPct - a.avgPct));
  }, [displayList, cat, asc]);

  if (!data || !Array.isArray(data.stocks) || !data.stocks.length) {
    return null;
  }

  const { summary = {}, headline } = data;
  const qqq = summary.qqq;
  const spy = summary.spy;
  const nvda = summary.nvda;
  const soxl = summary.soxl;

  const hasMore = filtered.length > displayList.length || expanded;
  const pickedStock = pickedSym ? stocks.find((s) => s.sym === pickedSym) : null;

  return (
    <div className="panel" style={{ marginBottom: 12, border: '1px solid rgba(248, 81, 73, 0.35)', background: 'linear-gradient(180deg, rgba(248,81,73,0.06) 0%, var(--panel) 48%)' }}>
      {/* 顶栏：标题 + 刷新时间高亮 + 三视图切换 + 排序 + 展开 */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, marginBottom: 10 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <h3 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <span>📈 外盘暗盘数据</span>
            <span className="page-tag" style={{ background: 'rgba(248,81,73,0.15)', color: 'var(--up)', borderColor: 'rgba(248,81,73,0.35)' }}>
              7×24 · {summary.upCount || 0}涨 / {summary.downCount || 0}跌
            </span>
            <span className={`page-tag usd-time-tag ${tickFlash ? 'is-tick' : ''}`}>
              10秒实时 · {fmtClock(data.updatedAt)}
            </span>
          </h3>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <div className="sd-seg" role="tablist" aria-label="视图切换">
            {[
              { id: 'card', label: '卡片' },
              { id: 'list', label: '列表' },
              { id: 'heatmap', label: '热力图' },
            ].map((v) => (
              <button
                key={v.id}
                type="button"
                className={`sd-seg-btn usd-seg-btn ${view === v.id ? 'active' : ''}`}
                onClick={() => switchView(v.id)}
              >
                {v.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="mini"
            style={{ fontWeight: 700, padding: '4px 9px', borderRadius: 14 }}
            onClick={() => setAsc((v) => !v)}
          >
            {asc ? '↑ 升序' : '↓ 降序'}
          </button>
          <button
            type="button"
            className="mini"
            disabled={refreshing}
            title="立即强制刷新暗盘报价"
            onClick={() => loadData(true)}
          >
            {refreshing ? '刷新中…' : '↻ 刷新'}
          </button>
        </div>
      </div>

      {/* 顶部核心指数 & 英伟达 & 跌幅收复进度横幅 */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))',
          gap: 8,
          marginBottom: 10,
        }}
      >
        {[
          { label: '纳斯达克100 暗盘', item: qqq, tag: 'QQQ · 科技风向' },
          { label: '英伟达 暗盘', item: nvda, tag: 'NVDA · AI算力总龙头' },
          { label: '标普500 暗盘', item: spy, tag: 'SPY · 美股大盘' },
          { label: '三倍半导体 暗盘', item: soxl, tag: 'SOXL · 芯片弹性' },
        ].filter((x) => x.item).map(({ label, item, tag }) => (
          <DarkSummaryCard key={item.sym} label={label} item={item} tag={tag} />
        ))}
      </div>

      {/* 盘前传导结论条 */}
      {headline && (
        <div
          className="hint"
          style={{
            background: 'var(--panel2)',
            borderLeft: '3px solid var(--up)',
            padding: '7px 10px',
            borderRadius: 6,
            marginBottom: 10,
            fontSize: 12,
            color: 'var(--text)',
            lineHeight: 1.6,
          }}
        >
          {headline}
        </div>
      )}

      {/* 板块分类筛选条 + 展开/收起按钮 */}
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10, alignItems: 'center' }}>
        {CATS.map((c) => (
          <button
            key={c}
            type="button"
            className={`mini ${cat === c ? 'active' : ''}`}
            style={cat === c ? { background: 'var(--accent)', color: '#0d1117', borderColor: 'var(--accent)', fontWeight: 700 } : undefined}
            onClick={() => setCat(c)}
          >
            {c}
          </button>
        ))}
        <span className="muted" style={{ fontSize: 11, marginLeft: 'auto' }}>
          {expanded ? `已展示全部 ${filtered.length} 只` : `核心主要 ${displayList.length} / ${filtered.length} 只`}
          {sectors.length > 0 && ` · 领涨：${sectors.slice(0, 2).map((s) => `${s.cat}${s.avgPct > 0 ? '+' : ''}${s.avgPct}%`).join(' / ')}`}
        </span>
      </div>

      {/* 视图 1：卡片网格 */}
      {view === 'card' && (
        <div className="usd-card-grid">
          {displayList.map((s) => <DarkStockCard key={s.sym} s={s} />)}
        </div>
      )}

      {/* 视图 2：紧凑行情列表 */}
      {view === 'list' && (
        <div className="usd-table-wrap">
          <table className="tbl compact usd-table">
            <thead>
              <tr>
                <th>标的</th>
                <th style={{ textAlign: 'right' }}>暗盘涨跌</th>
                <th style={{ textAlign: 'right' }}>暗盘价 / 正盘收</th>
                <th style={{ textAlign: 'right' }}>正盘</th>
                <th>板块</th>
                <th className="usd-col-map">映射A股</th>
              </tr>
            </thead>
            <tbody>
              {displayList.map((s) => <DarkStockRow key={s.sym} s={s} />)}
            </tbody>
          </table>
        </div>
      )}

      {/* 视图 3：板块红绿热力图 */}
      {view === 'heatmap' && (
        <div className="usd-heat-wrap">
          {pickedStock && (
            <div className="usd-heat-detail">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <b>{pickedStock.name}</b>
                <span className="muted">{pickedStock.sym} · {pickedStock.cat}</span>
                <span className={`bold ${pctCls(pickedStock.darkPct)}`}>{fmtPct(pickedStock.darkPct)}</span>
                <span style={{ fontSize: 11.5 }}>暗盘 <b>${pickedStock.darkPrice}</b> / 正盘收 ${pickedStock.regClose}（正盘 <span className={pctCls(pickedStock.regPct)}>{fmtPct(pickedStock.regPct)}</span>）</span>
                {pickedStock.recoverPct != null && (
                  <span className="up" style={{ fontSize: 11, fontWeight: 700 }}>已收复 {pickedStock.recoverPct}% 跌幅</span>
                )}
                {pickedStock.vlmUsd && <span className="muted" style={{ fontSize: 11 }}>24h量 {fmtUsdVlm(pickedStock.vlmUsd)}</span>}
                <button type="button" className="mini" style={{ marginLeft: 'auto', padding: '1px 7px' }} onClick={() => setPickedSym(null)}>✕</button>
              </div>
              <div className="muted" style={{ fontSize: 11.5, marginTop: 3 }}>
                映射A股：{pickedStock.aMap} <span style={{ marginLeft: 8 }}>数据源：{pickedStock.source}</span>
              </div>
            </div>
          )}

          <div className="usd-heat-groups">
            {heatGroups.map((g) => (
              <div key={g.cat} className="usd-heat-group">
                <div className="usd-heat-group-head">
                  <b>{g.cat}</b>
                  <span className={`bold ${pctCls(g.avgPct)}`}>{fmtPct(g.avgPct)}</span>
                  <small className="muted">{g.rows.length}只</small>
                </div>
                <div className="usd-heat-grid">
                  {g.rows.map((s) => {
                    const isBig = g.rows.length >= 3 && (s.sym === 'NVDA' || s.sym === 'TSLA' || Math.abs(s.darkPct) >= 9 || (s.vlmUsd || 0) >= 8e7);
                    const active = pickedSym === s.sym;
                    return (
                      <DarkHeatTile
                        key={s.sym}
                        s={s}
                        isBig={isBig}
                        active={active}
                        onClick={() => setPickedSym((prev) => (prev === s.sym ? null : s.sym))}
                      />
                    );
                  })}
                </div>
              </div>
            ))}
          </div>

          <div className="usd-heat-legend">
            <span className="muted">色阶（红涨绿跌）：</span>
            {[
              { label: '≤-8%', v: -9 },
              { label: '-5%', v: -5 },
              { label: '-2%', v: -3 },
              { label: '平', v: 0 },
              { label: '+2%', v: 3 },
              { label: '+5%', v: 5 },
              { label: '≥+8%', v: 9 },
            ].map((x) => {
              const hs = heatStyle(x.v);
              return (
                <span key={x.label} className="usd-legend-chip" style={{ background: hs.bg, color: hs.fg }}>
                  {x.label}
                </span>
              );
            })}
            <span className="muted" style={{ marginLeft: 'auto' }}>点击任意色块查看A股映射详情</span>
          </div>
        </div>
      )}

      {hasMore && filtered.length > 0 && (
        <div style={{ textAlign: 'center', marginTop: 8 }}>
          <button type="button" className="mini" onClick={() => setExpanded((v) => !v)}>
            {expanded ? `▲ 收起，只看主要标的` : `▼ 展开全部 ${filtered.length} 只暗盘标的`}
          </button>
        </div>
      )}

      <div className="hint" style={{ fontSize: 10.5, marginTop: 8 }}>
        {data.note}
      </div>
    </div>
  );
}
