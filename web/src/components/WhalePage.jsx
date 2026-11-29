// 🚨 早期异动雷达 v4（重点突出 S 级内幕/抢跑信号 + 证据徽章墙 + 6路快讯交叉验证 + 事后涨跌追踪）
import { useCallback, useEffect, useState } from 'react';
import { api, postApi, CLOUD } from '../lib/api.js';

function fmtUsd(v) {
  const n = Math.abs(Number(v) || 0);
  const s = Number(v) < 0 ? '-' : '';
  if (n >= 1e8) return `${s}$${(n / 1e8).toFixed(2)}亿`;
  if (n >= 1e6) return `${s}$${(n / 1e6).toFixed(2)}M`;
  if (n >= 1e4) return `${s}$${(n / 1e4).toFixed(1)}万`;
  return `${s}$${Math.round(n)}`;
}

function fmtClock(ts) {
  if (!ts) return '—';
  try {
    const d = new Date(ts);
    const diff = Math.floor((Date.now() - d.getTime()) / 1000);
    const hm = d.toLocaleTimeString('zh-CN', { hour12: false });
    if (diff >= 0 && diff < 60) return `${hm} (${diff}秒前)`;
    if (diff >= 60 && diff < 3600) return `${hm} (${Math.floor(diff / 60)}分前)`;
    return `${d.getMonth() + 1}/${d.getDate()} ${hm}`;
  } catch {
    return '—';
  }
}

function AnomalyCard({ a, spotlight = false, isRead = false, onToggleRead }) {
  const isS = a.grade === 'S';
  const score = a.score || (isS ? 82 : 64);
  const lc = a.liveCheck;
  return (
    <div className={`wh-v4-card grade-${a.grade} ${spotlight ? 'is-spotlight' : ''} ${isRead ? 'is-read' : ''}`}>
      <div className="wh-v4-top">
        <div className="wh-v4-badges-left">
          <span className={`wh-grade-badge grade-${a.grade}`}>
            {isS ? '🔴 S级 · 重点重磅' : '🟠 A级 · 早期异动'}
          </span>
          <span className="wh-score-pill" title="综合异动可信度评分（含钱包画像/时段/占比/无新闻抢跑加权）">
            评分 <b>{score}</b>
          </span>
          <span className="wh-kind-pill">{a.kindLabel}</span>
          {a.pushed && <span className="ct-pushed-tag">已推Bark</span>}
          {a.updates > 1 && <span className="eqn-merged-tag">已合并 {a.updates} 次更新</span>}
        </div>
        <div className="wh-v4-badges-right">
          <span className="muted" style={{ fontSize: 11 }}>{fmtClock(a.time)}</span>
          {onToggleRead && (
            <button type="button" className="mini" onClick={() => onToggleRead(a.id)} title={isRead ? '标为未读' : '标为已看'}>
              {isRead ? '已看 ✓' : '标已看'}
            </button>
          )}
        </div>
      </div>

      {/* 醒目主标题 + 实时结果验证 */}
      <div className="wh-v4-headline-row">
        <div className={`wh-v4-title ${isS ? 'is-s' : ''}`}>{a.headline}</div>
        {lc && (
          <div className={`wh-live-check ${lc.favorable ? 'is-good' : lc.adverse ? 'is-bad' : ''}`}>
            <span>发现 {lc.from} → 现 <b>{lc.to}</b></span>
            <b className="wh-lc-delta">{lc.chgText}</b>
          </div>
        )}
      </div>

      {/* 结构化证据徽章墙（2秒看懂为什么异常） */}
      {a.tags?.length > 0 && (
        <div className="wh-evid-row">
          {a.tags.map((t, i) => {
            const hi = t.includes('新钱包') || t.includes('无新闻') || t.includes('休市') || t.includes('单押') || t.includes('占24h') || t.includes('价未动');
            return (
              <span key={i} className={`wh-evid-tag ${hi ? 'is-hi' : ''}`}>{t}</span>
            );
          })}
        </div>
      )}

      {/* 核心解读 */}
      <div className="wh-v4-reason">{a.reason}</div>

      {/* 6 路极速快讯交叉验证条 */}
      {a.relatedNews?.length > 0 ? (
        <div className="wh-news-xref has-news">
          <span className="wh-nx-lbl">📰 关联快讯：</span>
          <span className="wh-nx-txt">
            {a.relatedNews[0].zh || a.relatedNews[0].en}
          </span>
          {a.relatedNews[0].url && (
            <a href={a.relatedNews[0].url} target="_blank" rel="noreferrer" className="wh-nx-link">原文 ↗</a>
          )}
        </div>
      ) : a.noNews ? (
        <div className="wh-news-xref no-news">
          <span>🤫 <b>近 45 分钟 6 路极速快讯未搜到相关报道</b> — 高度警惕提前抢跑 / 潜在内幕资金</span>
        </div>
      ) : null}

      <div className="wh-ac-foot">
        {a.aMap && <span className="wh-amap">A股映射: {a.aMap}</span>}
        {a.wallet && <span className="muted wh-wallet-lbl">钱包 {a.wallet.slice(0, 6)}…{a.wallet.slice(-4)}</span>}
        {a.url && (
          <a href={a.url} target="_blank" rel="noreferrer" className="mini wh-ext-link" style={{ marginLeft: 'auto' }}>
            核实链上 / 原事件 ↗
          </a>
        )}
      </div>
    </div>
  );
}

export default function WhalePage() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [showAdv, setShowAdv] = useState(false);
  const [cfgDraft, setCfgDraft] = useState(null);
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState('');
  const [filter, setFilter] = useState('all'); // all | s | no_news | polymarket | us | crypto
  const [rawTab, setRawTab] = useState('pm');
  const [readIds, setReadIds] = useState(() => {
    try { return new Set(JSON.parse(localStorage.getItem('wh_read_ids') || '[]')); } catch { return new Set(); }
  });

  const toggleRead = (id) => {
    setReadIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      try { localStorage.setItem('wh_read_ids', JSON.stringify([...next].slice(-120))); } catch { /* ignore */ }
      return next;
    });
  };

  const showToast = (msg) => {
    setToast(msg);
    setTimeout(() => setToast(''), 3500);
  };

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await api('whales');
      if (res) {
        setData(res);
        setCfgDraft((prev) => prev || res.config || null);
      }
    } catch { /* ignore */ }
    setLoading(false);
  }, []);

  useEffect(() => {
    load(false);
    if (CLOUD) return;
    const t = setInterval(() => load(true), 15_000);
    return () => clearInterval(t);
  }, [load]);

  const quickToggle = async (patch, msg) => {
    const res = await postApi('whales/config', patch);
    if (res?.ok && res.config) {
      setCfgDraft(res.config);
      setData((prev) => (prev ? { ...prev, config: res.config } : prev));
      if (msg) showToast(msg);
    }
  };

  const saveAdv = async () => {
    if (!cfgDraft) return;
    setSaving(true);
    const res = await postApi('whales/config', cfgDraft);
    if (res?.ok && res.config) {
      setCfgDraft(res.config);
      setData((prev) => (prev ? { ...prev, config: res.config } : prev));
      showToast('✓ v4 雷达门槛已保存');
    }
    setSaving(false);
  };

  const triggerTest = async () => {
    const res = await postApi('whales/test-push', {});
    if (res?.ok) showToast('✓ 测试告警已发送到 Bark');
    else showToast('推送失败：' + (res?.reason || JSON.stringify(res)));
  };

  if (CLOUD) {
    return (
      <div className="panel">
        <h3>🚨 早期异动雷达 v4</h3>
        <div className="muted">24h 内幕画像、美股休市暗盘与手机 Bark 提醒需要本地/Tailscale 服务运行。</div>
      </div>
    );
  }

  const ws = data?.ws || {};
  const cfg = data?.config || {};
  const tel = data?.telemetry || {};
  const usSess = data?.usSession || {};
  const allAnoms = data?.anomalies || [];

  const cutoff24h = Date.now() - 24 * 3600_000;
  const sSpotlight = allAnoms.filter((a) => a.grade === 'S' && (a.time || 0) >= cutoff24h);
  // 严格按时间倒序排列（最新在最前），S 级直接保留醒目红边框高亮，不再在顶部重复置顶打乱时间线
  const filteredAnoms = [...allAnoms]
    .sort((a, b) => (b.time || 0) - (a.time || 0))
    .filter((a) => {
      if (filter === 's') return a.grade === 'S';
      if (filter === 'no_news') return !!a.noNews;
      if (filter === 'polymarket') return a.cat === 'polymarket';
      if (filter === 'us') return a.cat === 'us';
      if (filter === 'crypto') return a.cat === 'crypto';
      return true;
    });

  return (
    <div className="wh-page">
      {/* 顶部雷达巡航总览卡 */}
      <div className={`panel wh-radar-hero ${sSpotlight.length > 0 ? 'has-alert' : 'is-calm'}`}>
        <div className="wh-rh-top">
          <div className="wh-rh-title">
            <span className={`wh-dot ${ws.connected ? 'is-on' : 'is-off'}`} />
            <b>
              {sSpotlight.length > 0
                ? `🔴 发现 ${sSpotlight.length} 条 S 级重磅异动（优先查看）`
                : (data?.recentAnomalyCount > 0
                  ? `🟠 近 24h 有 ${data.recentAnomalyCount} 条 A 级观察异动 · 无 S 级紧急信号`
                  : '🟢 市场安静 · 暂无真内幕/真拐点异动')}
            </b>
          </div>
          <div className="wh-status-right">
            <button
              type="button"
              className={`wh-pill ${cfg.pushEnabled ? 'is-on' : ''}`}
              style={{ cursor: 'pointer' }}
              onClick={() => quickToggle({ pushEnabled: !cfg.pushEnabled }, !cfg.pushEnabled ? '✓ 已开启早期异动 Bark 推送' : '✓ 已静音 Bark 推送')}
            >
              {cfg.pushEnabled ? '🔔' : '🔕'} Bark: {cfg.pushEnabled ? '巡航中' : '静音'}
              {data?.pushStats ? ` (${data.pushStats.todayCount}/${data.pushStats.dailyMax})` : ''}
            </button>
            <button type="button" className="mini" onClick={triggerTest}>🔔 测试</button>
            <button type="button" className="mini" onClick={() => setShowAdv((v) => !v)}>
              {showAdv ? '收起门槛' : '⚙ 门槛'}
            </button>
          </div>
        </div>

        {/* 精炼状态仪表条 */}
        <div className="wh-v4-telemetry">
          <span className="wh-tel-pill">🕵️ PM 高价值盘 <b>{tel.pmMonitoredCount || 0}</b> 个（已踢体育/推文/币价赌盘）</span>
          <span className={`wh-tel-pill ${usSess.isClosed ? 'is-focus' : ''}`}>{usSess.label || '美股暗盘监控'}（{tel.usCoinsCount || 10}只个股）</span>
          <span className="wh-tel-pill">🪙 币圈 <b>{tel.cryptoCoinsCount || 14}</b> 币（验真实保证金+OI）</span>
          <span className="wh-tel-pill">⚡ 联动 6 路极速快讯判无新闻抢跑</span>
        </div>

        {/* 极简三开关 */}
        <div className="wh-simple-toggles">
          <label className={`wh-st-chip ${cfg.pushPolymarket ? 'is-on' : ''}`}>
            <input type="checkbox" checked={!!cfg.pushPolymarket} onChange={(e) => quickToggle({ pushPolymarket: e.target.checked })} />
            <span>🕵️ PM 内幕新号 & 高价值赔率暴动</span>
          </label>
          <label className={`wh-st-chip ${cfg.pushUs ? 'is-on' : ''}`}>
            <input type="checkbox" checked={!!cfg.pushUs} onChange={(e) => quickToggle({ pushUs: e.target.checked })} />
            <span>🌙 美股休市突袭 & 盘中共振</span>
          </label>
          <label className={`wh-st-chip ${cfg.pushCrypto ? 'is-on' : ''}`}>
            <input type="checkbox" checked={!!cfg.pushCrypto} onChange={(e) => quickToggle({ pushCrypto: e.target.checked })} />
            <span>🪙 币圈真保证金巨鲸 & OI 潜伏</span>
          </label>
        </div>
      </div>

      {toast && <div className="wh-toast">{toast}</div>}

      {/* 高级门槛微调（平时收起） */}
      {showAdv && cfgDraft && (
        <div className="panel wh-cfg-panel">
          <div className="wh-cfg-inputs">
            <label>
              <span>PM 冷门/内幕门槛 ($)</span>
              <input type="number" step="5000" min="15000" value={cfgDraft.pmPushUsd ?? 35000} onChange={(e) => setCfgDraft({ ...cfgDraft, pmPushUsd: Number(e.target.value) })} />
            </label>
            <label>
              <span>美股休市突袭门槛 ($)</span>
              <input type="number" step="500000" min="500000" value={cfgDraft.usPushUsd ?? 1500000} onChange={(e) => setCfgDraft({ ...cfgDraft, usPushUsd: Number(e.target.value) })} />
            </label>
            <label>
              <span>币圈名义建仓门槛 ($)</span>
              <input type="number" step="1000000" min="2000000" value={cfgDraft.cryptoPushUsd ?? 8000000} onChange={(e) => setCfgDraft({ ...cfgDraft, cryptoPushUsd: Number(e.target.value) })} />
            </label>
            <label>
              <span>币圈最低真实保证金 ($)</span>
              <input type="number" step="200000" min="300000" value={cfgDraft.cryptoMinMarginUsd ?? 1200000} onChange={(e) => setCfgDraft({ ...cfgDraft, cryptoMinMarginUsd: Number(e.target.value) })} />
            </label>
            <label>
              <span>每日最多推 (条)</span>
              <input type="number" min="1" max="200" value={cfgDraft.dailyPushMax ?? 100} onChange={(e) => setCfgDraft({ ...cfgDraft, dailyPushMax: Number(e.target.value) })} />
            </label>
            <label>
              <span>同标的冷却 (分)</span>
              <input type="number" step="15" min="15" max="240" value={cfgDraft.pushCooldownMin ?? 60} onChange={(e) => setCfgDraft({ ...cfgDraft, pushCooldownMin: Number(e.target.value) })} />
            </label>
          </div>
          <div className="wh-cfg-actions">
            <button type="button" className="btn-primary" disabled={saving} onClick={saveAdv}>
              {saving ? '保存中…' : '💾 保存门槛'}
            </button>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12 }}>
              <input type="checkbox" checked={!!cfgDraft.allowNightPush} onChange={(e) => setCfgDraft({ ...cfgDraft, allowNightPush: e.target.checked })} />
              <span>22:30 后外盘重磅照推</span>
            </label>
          </div>
        </div>
      )}

      {/* 全量异动流（纯时间倒序，S 级红框高亮，不再在顶部重复置顶打乱时间顺序） */}
      <div className="panel">
        <div className="wh-sec-head">
          <h3>🚨 早期异动记录（按时间最新排序）</h3>
          <span className="muted" style={{ fontSize: 11.5 }}>
            已后台过滤 {Number(ws.tradesSeen || 0).toLocaleString()} 笔常规成交 · 同事件 2h 自动合并
          </span>
        </div>

        <div className="sub-nav-bar" style={{ marginBottom: 10 }}>
          {[
            { k: 'all', lbl: `全部 (${allAnoms.length})` },
            { k: 's', lbl: `🔴 仅 S 级 (${allAnoms.filter((x) => x.grade === 'S').length})` },
            { k: 'no_news', lbl: `🤫 无新闻抢跑 (${allAnoms.filter((x) => x.noNews).length})` },
            { k: 'polymarket', lbl: `🕵️ Polymarket (${allAnoms.filter((x) => x.cat === 'polymarket').length})` },
            { k: 'us', lbl: `🇺🇸 美股暗盘 (${allAnoms.filter((x) => x.cat === 'us').length})` },
            { k: 'crypto', lbl: `🪙 币圈 (${allAnoms.filter((x) => x.cat === 'crypto').length})` },
          ].map((t) => (
            <button key={t.k} type="button" className={`sub-nav-btn ${filter === t.k ? 'active' : ''}`} onClick={() => setFilter(t.k)}>
              {t.lbl}
            </button>
          ))}
        </div>

        {loading && !data ? (
          <div className="muted" style={{ padding: '14px 0' }}>正在连接早期异动雷达 v4…</div>
        ) : filteredAnoms.length === 0 ? (
          <div className="wh-empty-calm">
            <div style={{ fontSize: 14, fontWeight: 700, marginBottom: 6 }}>✅ 当前无真异动（已彻底屏蔽垃圾盘与做市噪音）</div>
            <div className="wh-v4-rules-grid">
              <div className="wh-rule-box">
                <b>🕵️ Polymarket 真内幕</b>
                <span>自动查钱包历史：新号首押 + 高集中度单押 + 吃穿盘口，已踢体育/推文数/当日币价盘</span>
              </div>
              <div className="wh-rule-box">
                <b>🌙 美股暗盘真拐点</b>
                <span>盘前/盘后/周末休市突袭重点告警；盘中需高OI占比或多钱包同向共振</span>
              </div>
              <div className="wh-rule-box">
                <b>🪙 币圈真启动</b>
                <span>校验真实投入保证金（剔除40x高频刷单）+ 14币「价未动·OI先暴增」潜伏</span>
              </div>
              <div className="wh-rule-box">
                <b>🤫 6路快讯交叉验证</b>
                <span>全网无新闻直接标「疑似抢跑」；有新闻自动挂出催化剂，并追踪事后涨跌</span>
              </div>
            </div>
          </div>
        ) : (
          <div className="wh-anom-list">
            {filteredAnoms.map((a) => (
              <AnomalyCard key={a.id} a={a} isRead={readIds.has(a.id)} onToggleRead={toggleRead} />
            ))}
          </div>
        )}
      </div>

      {/* 原始底表折叠区 */}
      <details className="panel">
        <summary style={{ cursor: 'pointer', fontSize: 12.5, color: 'var(--muted)' }}>
          🔍 查看后台观测盘（高价值 Polymarket 热门 / 14币+美股 OI 监控 / 原始大单底表 —— 平时无需展开）
        </summary>
        <div className="sub-nav-bar" style={{ marginTop: 10 }}>
          <button type="button" className={`sub-nav-btn ${rawTab === 'pm' ? 'active' : ''}`} onClick={() => setRawTab('pm')}>
            🕵️ PM 高价值盘 ({data?.pmHotEvents?.length || 0})
          </button>
          <button type="button" className={`sub-nav-btn ${rawTab === 'oi' ? 'active' : ''}`} onClick={() => setRawTab('oi')}>
            📊 OI 持仓监控 ({data?.oiBoard?.length || 0})
          </button>
          <button type="button" className={`sub-nav-btn ${rawTab === 'feed' ? 'active' : ''}`} onClick={() => setRawTab('feed')}>
            🧾 原始大单 ({data?.events?.length || 0})
          </button>
        </div>

        {rawTab === 'pm' && (
          <div className="wh-pm-grid">
            {(data?.pmHotEvents || []).map((e) => (
              <a key={e.id} href={e.url} target="_blank" rel="noreferrer" className="wh-pm-card">
                <div className="wh-pm-card-title">{e.title}</div>
                <div className="wh-pm-card-meta">
                  <span>24h成交 <b>{fmtUsd(e.vol24h)}</b></span>
                  <span>流动性 {fmtUsd(e.liquidity)}</span>
                </div>
                {e.markets?.length > 0 && (
                  <div className="wh-pm-mkts">
                    {e.markets.map((m, idx) => (
                      <div key={idx} className="wh-pm-mkt-row">
                        <div className="wh-pm-mkt-lbl">
                          <span className="wh-pm-mkt-q">{m.q || m.outcome0}</span>
                          <b>{m.yesPct}%</b>
                        </div>
                        <div className="wh-pm-bar">
                          <span style={{ width: `${Math.max(2, Math.min(100, m.yesPct))}%` }} />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </a>
            ))}
          </div>
        )}

        {rawTab === 'oi' && (
          <div className="usd-table-wrap">
            <table className="tbl usd-table">
              <thead>
                <tr>
                  <th>标的</th>
                  <th>现价</th>
                  <th>24h</th>
                  <th>总持仓(OI)</th>
                  <th>15m OI变化</th>
                  <th>年化费率</th>
                </tr>
              </thead>
              <tbody>
                {(data?.oiBoard || []).map((r) => (
                  <tr key={r.coin}>
                    <td><b>{r.name}</b> <span className="muted" style={{ fontSize: 11 }}>{r.sym}</span></td>
                    <td>${r.px}</td>
                    <td className={r.chg24h >= 0 ? 'up' : 'down'}>{r.chg24h != null ? `${r.chg24h >= 0 ? '+' : ''}${r.chg24h}%` : '—'}</td>
                    <td><b>{fmtUsd(r.oiUsd)}</b></td>
                    <td className={r.oiDelta15mUsd > 0 ? 'up' : r.oiDelta15mUsd < 0 ? 'down' : 'muted'}>
                      {r.oiDelta15mUsd !== 0 ? `${r.oiDelta15mUsd > 0 ? '+' : ''}${fmtUsd(r.oiDelta15mUsd)} (${r.oiDelta15mPct > 0 ? '+' : ''}${r.oiDelta15mPct}%)` : '—'}
                    </td>
                    <td>{r.fundingAnn >= 0 ? '+' : ''}{r.fundingAnn}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {rawTab === 'feed' && (
          <div className="usd-table-wrap">
            <table className="tbl usd-table">
              <thead>
                <tr>
                  <th>时间</th>
                  <th>来源</th>
                  <th>标的 / 事件</th>
                  <th>动作</th>
                  <th>金额</th>
                </tr>
              </thead>
              <tbody>
                {(data?.events || []).slice(0, 30).map((ev) => (
                  <tr key={ev.id}>
                    <td style={{ whiteSpace: 'nowrap', fontSize: 11 }}>{fmtClock(ev.time)}</td>
                    <td className="muted" style={{ fontSize: 11 }}>{ev.source}</td>
                    <td>{ev.name}</td>
                    <td className={ev.side === 'BUY' ? 'up' : 'down'}>{ev.actionLabel}</td>
                    <td><b>{fmtUsd(ev.usd)}</b></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </details>
    </div>
  );
}
