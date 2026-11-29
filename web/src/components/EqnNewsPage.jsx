// ⚡ 多源竞速极速快讯（EQN + Synoptic + 币安/Bithumb官网直连 + SEC 8-K + 美股通稿 + TreeNews WS）
import { useCallback, useEffect, useState } from 'react';
import { api, postApi, CLOUD } from '../lib/api.js';

const CHANNELS = [
  { key: 'all', label: '🌐 全部竞速' },
  { key: 'macro_syn', label: '🏛 特朗普/白宫/宏观' },
  { key: 'us_direct', label: '🇺🇸 美股/SEC/通稿' },
  { key: 'listing', label: '🟡 币安/韩所直连' },
  { key: 'kol', label: '🌳 TreeNews/KOL' },
  { key: 'main', label: '⚡ 方程式主频道' },
  { key: 'hl', label: '💧 Hyperliquid' },
  { key: 'major', label: '🔥 加密大行情' },
  { key: 'oi', label: '📊 OI异动' },
];

const CH_NAME = {
  main: '方程式',
  tradfi: '美股宏观',
  tfmoves: '美股异动',
  binance: '币安公告',
  korea: '韩所监控',
  hl: 'Hyperliquid',
  major: '加密大行情',
  oi: 'OI异动',
  pricechange: '价格异动',
  elon: '马斯克',
  cz: 'CZ/何一',
  synoptic: 'Synoptic',
  trump: '特朗普',
  macro: '宏观/白宫',
  direct: '官网直连',
  sec: 'SEC 8-K',
  wire: '一手通稿',
  treenews: 'TreeNews',
};

const ENGINE_META = {
  eqn: { label: '⚡ EQN', cls: 'eng-eqn' },
  synoptic: { label: '🟣 Synoptic', cls: 'eng-synoptic' },
  direct: { label: '🟡 官网直连', cls: 'eng-direct' },
  sec: { label: '🏛 SEC 8-K', cls: 'eng-sec' },
  wire: { label: '📰 一手通稿', cls: 'eng-wire' },
  treenews: { label: '🌳 TreeNews', cls: 'eng-tree' },
};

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

export default function EqnNewsPage() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [channel, setChannel] = useState('all');
  const [q, setQ] = useState('');
  const [onlyMatched, setOnlyMatched] = useState(false);
  const [showCfg, setShowCfg] = useState(false);
  const [cfgDraft, setCfgDraft] = useState(null);
  const [kwText, setKwText] = useState('');
  const [secText, setSecText] = useState('');
  const [synKeyInput, setSynKeyInput] = useState('');
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState('');

  const showToast = (msg) => {
    setToast(msg);
    setTimeout(() => setToast(''), 3500);
  };

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const qs = new URLSearchParams({ channel });
      if (q.trim()) qs.set('q', q.trim());
      if (onlyMatched) qs.set('matched', '1');
      const res = await api('eqn?' + qs.toString());
      if (res) {
        setData(res);
        setCfgDraft((prev) => {
          if (prev) return prev;
          if (res.config) {
            setKwText((res.config.keywords || []).join(', '));
            setSecText((res.config.secWatchlist || []).join(', '));
          }
          return res.config || null;
        });
      }
    } catch { /* ignore */ }
    setLoading(false);
  }, [channel, q, onlyMatched]);

  useEffect(() => {
    load(false);
    if (CLOUD) return;
    const t = setInterval(() => load(true), 4000);
    return () => clearInterval(t);
  }, [load]);

  const saveConfig = async () => {
    if (!cfgDraft) return;
    setSaving(true);
    try {
      const payload = {
        ...cfgDraft,
        keywordsText: kwText,
        secWatchlistText: secText,
      };
      if (synKeyInput.trim()) payload.synopticApiKey = synKeyInput.trim();
      const res = await postApi('eqn/config', payload);
      if (res?.ok && res.config) {
        setCfgDraft(res.config);
        setKwText((res.config.keywords || []).join(', '));
        setSecText((res.config.secWatchlist || []).join(', '));
        setSynKeyInput('');
        setData((prev) => (prev ? { ...prev, config: res.config } : prev));
        showToast('✓ 多源竞速快讯配置已生效');
      }
    } catch (e) {
      showToast('保存失败：' + e.message);
    }
    setSaving(false);
  };

  const togglePushChannel = (chKey) => {
    if (!cfgDraft) return;
    const set = new Set(cfgDraft.pushChannels || []);
    if (set.has(chKey)) set.delete(chKey);
    else set.add(chKey);
    setCfgDraft({ ...cfgDraft, pushChannels: [...set] });
  };

  const triggerTest = async () => {
    const res = await postApi('eqn/test-push', {});
    if (res?.ok) showToast('✓ 极速快讯测试通知已发送到 Bark');
    else showToast('推送失败：' + (res?.reason || JSON.stringify(res)));
  };

  if (CLOUD) {
    return (
      <div className="panel">
        <h3>⚡ 极速快讯（多源竞速）</h3>
        <div className="muted">毫秒级多源 WebSocket 与关键词 Bark 推送需要本地/Tailscale 服务运行。</div>
      </div>
    );
  }

  const st = data?.status || {};
  const eng = st.engines || {};
  const cfg = data?.config || {};
  const onlineCount = Object.values(eng).filter((e) => e?.ok).length;

  return (
    <div className="eqn-page">
      {/* 顶部多源竞速状态栏 */}
      <div className="panel wh-top-bar">
        <div className="wh-status-left">
          <span className={`wh-dot ${onlineCount > 0 ? 'is-on' : 'is-off'}`} />
          <b>6 路多源竞速（{onlineCount}/6 在线）</b>
          <span className="muted" style={{ fontSize: 11.5 }}>
            谁先到先出并去重合并 · 已收 {data?.totalCount || 0} 条 · 304省流 {st.rest304s || 0} 次
          </span>
        </div>
        <div className="wh-status-right">
          <button
            type="button"
            className={`wh-pill ${cfg.pushEnabled ? 'is-on' : ''}`}
            style={{ cursor: 'pointer' }}
            title="点击一键切换关键词 Bark 推送"
            onClick={async () => {
              const next = !cfg.pushEnabled;
              const res = await postApi('eqn/config', { pushEnabled: next });
              if (res?.ok && res.config) {
                setCfgDraft(res.config);
                setData((prev) => (prev ? { ...prev, config: res.config } : prev));
                showToast(next ? '✓ 已开启关键词极速快讯推送' : '✓ 已静音快讯 Bark 推送');
              }
            }}
          >
            {cfg.pushEnabled ? '🔔' : '🔕'} 关键词推送: {cfg.pushEnabled ? '开启' : '已静音'}
            {data?.pushStats ? ` (${data.pushStats.todayCount}/${data.pushStats.dailyMax})` : ''}
          </button>
          <button
            type="button"
            className={`mini ${showCfg ? 'active-mini' : ''}`}
            onClick={() => {
              if (!cfgDraft && data?.config) {
                setCfgDraft(data.config);
                setKwText((data.config.keywords || []).join(', '));
                setSecText((data.config.secWatchlist || []).join(', '));
              }
              setShowCfg((v) => !v);
            }}
          >
            ⚙ 数据源与推送设置
          </button>
          <button type="button" className="mini" onClick={() => load(false)}>
            ↻ 刷新
          </button>
        </div>
      </div>

      {/* 6 路引擎实时健康指示条 */}
      <div className="eqn-engines-bar">
        {[
          { k: 'eqn', name: '方程式 EQN', sub: st.wsConnected ? 'WS秒达+ETag' : 'ETag在线' },
          { k: 'synoptic', name: 'Synoptic', sub: eng.synoptic?.authRealtime ? 'Key 0秒实时' : '6路流WS' },
          { k: 'direct', name: '币安/Bithumb', sub: '0ms官网直连' },
          { k: 'sec', name: 'SEC 8-K', sub: `美股${(cfg.secWatchlist || []).length}只一手` },
          { k: 'wire', name: '美股通稿', sub: 'GNW+PRN' },
          { k: 'treenews', name: 'TreeNews', sub: '2000+ X/博客' },
        ].map((item) => {
          const e = eng[item.k] || {};
          return (
            <div key={item.k} className={`eqn-eng-chip ${e.ok ? 'is-ok' : 'is-wait'}`} title={e.note || ''}>
              <span className={`wh-dot ${e.ok ? 'is-on' : 'is-off'}`} />
              <b>{item.name}</b>
              <span className="muted">{item.sub}</span>
              {e.count > 0 && <span className="eqn-eng-cnt">{e.count}</span>}
            </div>
          );
        })}
      </div>

      {/* Synoptic 0 秒升级提示（仅当 Key 已填但官网尚未 Follow 任何流时温和提醒） */}
      {cfg.hasSynopticKey && eng.synoptic && !eng.synoptic.authRealtime && (
        <div className="eqn-syn-tip">
          🟣 <b>Synoptic Key ({cfg.synopticApiKeyMasked}) 已验证连通</b>：当前已自动走 Synoptic 6 路公开流（特朗普 / 白宫 / 关税 / CPI·PPI·非农 / 上新币 / 彭博路透）。
          如需从 10 秒延迟升到 <b>0 秒实时</b>，只需去 <a href="https://synoptic.com" target="_blank" rel="noreferrer">synoptic.com ↗</a> 给想看的流点一下 <b>Follow</b>，本机每 3 分钟会自动无缝切换。
        </div>
      )}

      {toast && <div className="wh-toast">{toast}</div>}

      {/* 可折叠数据源与关键词推送配置面板 */}
      {showCfg && cfgDraft && (
        <div className="panel wh-cfg-panel">
          <div className="wh-cfg-head">
            <b>⚡ 多源竞速快讯与 Bark 推送配置（仅命中才推，绝不刷屏）</b>
            <span className="muted" style={{ fontSize: 11.5 }}>
              中英文关键词用逗号或换行分隔，不区分大小写；同关键词冷却 {cfgDraft.cooldownSec} 秒
            </span>
          </div>

          <div className="wh-cfg-checks">
            <label>
              <input type="checkbox" checked={!!cfgDraft.pushEnabled} onChange={(e) => setCfgDraft({ ...cfgDraft, pushEnabled: e.target.checked })} />
              <span>开启关键词 Bark 推送</span>
            </label>
            <label>
              <input type="checkbox" checked={!!cfgDraft.allowNightPush} onChange={(e) => setCfgDraft({ ...cfgDraft, allowNightPush: e.target.checked })} />
              <span>夜间穿透静默</span>
            </label>
            <label>
              <input type="checkbox" checked={!!cfgDraft.pushExchangeListing} onChange={(e) => setCfgDraft({ ...cfgDraft, pushExchangeListing: e.target.checked })} />
              <span>币安/韩所上新直连自动推</span>
            </label>
            <label>
              <input type="checkbox" checked={!!cfgDraft.pushSecWatchlist} onChange={(e) => setCfgDraft({ ...cfgDraft, pushSecWatchlist: e.target.checked })} />
              <span>自选美股 SEC 8-K 突发自动推</span>
            </label>
            <label>
              <input type="checkbox" checked={!!cfgDraft.autoTranslateZh} onChange={(e) => setCfgDraft({ ...cfgDraft, autoTranslateZh: e.target.checked })} />
              <span>英文源自动翻译中文</span>
            </label>
          </div>

          <div className="wh-cfg-checks">
            <span className="muted" style={{ fontSize: 11.5 }}>启用增量源：</span>
            {[
              ['enableSynoptic', 'Synoptic(特朗普/白宫/CPI)'],
              ['enableDirectExchange', '币安/Bithumb官网直连'],
              ['enableSec8k', 'SEC EDGAR 8-K'],
              ['enableNewswires', 'GlobeNewswire/PRN通稿'],
              ['enableTreeNews', 'TreeNews WS'],
            ].map(([k, lbl]) => (
              <label key={k}>
                <input type="checkbox" checked={!!cfgDraft[k]} onChange={(e) => setCfgDraft({ ...cfgDraft, [k]: e.target.checked })} />
                <span>{lbl}</span>
              </label>
            ))}
          </div>

          <div className="eqn-cfg-chs">
            <span className="muted" style={{ fontSize: 11.5 }}>允许推送的频道：</span>
            {['main', 'synoptic', 'trump', 'macro', 'tradfi', 'tfmoves', 'direct', 'sec', 'wire', 'treenews', 'binance', 'korea', 'major', 'hl'].map((k) => {
              const on = (cfgDraft.pushChannels || []).includes(k);
              return (
                <button
                  key={k}
                  type="button"
                  className={`mini ${on ? 'active-mini' : ''}`}
                  onClick={() => togglePushChannel(k)}
                >
                  {on ? '✓ ' : ''}{CH_NAME[k] || k}
                </button>
              );
            })}
          </div>

          <label className="eqn-kw-box">
            <span>Bark 关注关键词（逗号分隔，自动不区分大小写）</span>
            <textarea
              rows={2}
              value={kwText}
              onChange={(e) => setKwText(e.target.value)}
              placeholder="NVDA, 英伟达, 黄仁勋, 美联储, CPI, 关税, 特朗普, 币安上线..."
            />
          </label>

          <label className="eqn-kw-box">
            <span>SEC 8-K & 美股通稿自选白名单（美股代码，逗号分隔）</span>
            <textarea
              rows={2}
              value={secText}
              onChange={(e) => setSecText(e.target.value)}
              placeholder="NVDA, TSLA, AMD, MU, META, AAPL, MSFT, AMZN, GOOGL, AVGO, PLTR, COIN, MSTR..."
            />
          </label>

          <div className="wh-cfg-inputs">
            <label style={{ flex: 2, minWidth: 240 }}>
              <span>
                Synoptic Reader API Key {cfgDraft.hasSynopticKey ? `(已配置 ${cfgDraft.synopticApiKeyMasked})` : '(选填)'}
              </span>
              <input
                type="password"
                value={synKeyInput}
                onChange={(e) => setSynKeyInput(e.target.value)}
                placeholder={cfgDraft.hasSynopticKey ? '留空保持当前 Key，或粘贴新 Key 替换' : '粘贴 Synoptic Reader Key'}
              />
            </label>
            <label>
              <span>每日推送上限 (条)</span>
              <input
                type="number"
                min="1"
                max="80"
                value={cfgDraft.dailyPushMax ?? 20}
                onChange={(e) => setCfgDraft({ ...cfgDraft, dailyPushMax: Number(e.target.value) })}
              />
            </label>
            <label>
              <span>同关键词冷却 (秒)</span>
              <input
                type="number"
                min="15"
                max="1800"
                step="30"
                value={cfgDraft.cooldownSec ?? 120}
                onChange={(e) => setCfgDraft({ ...cfgDraft, cooldownSec: Number(e.target.value) })}
              />
            </label>
          </div>

          <div className="wh-cfg-actions">
            <button type="button" className="btn-primary" disabled={saving} onClick={saveConfig}>
              {saving ? '保存中…' : '💾 保存多源与推送配置'}
            </button>
            <button type="button" className="mini" onClick={triggerTest}>
              🔔 发一条测试推送到 Bark
            </button>
          </div>
        </div>
      )}

      {/* 频道切换与搜索栏 */}
      <div className="sub-nav-bar eqn-ch-bar">
        {CHANNELS.map((c) => (
          <button
            key={c.key}
            type="button"
            className={`sub-nav-btn ${channel === c.key ? 'active' : ''}`}
            onClick={() => setChannel(c.key)}
          >
            {c.label}
          </button>
        ))}
      </div>

      <div className="eqn-search-strip">
        <input
          type="text"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="搜索快讯内容、币种、美股代码或来源（如 NVDA / 特朗普 / SEC / 币安 / CPI）…"
        />
        <label className="wh-sports-toggle" style={{ marginLeft: 0 }}>
          <input type="checkbox" checked={onlyMatched} onChange={(e) => setOnlyMatched(e.target.checked)} />
          <span>🎯 仅看命中关注关键词</span>
        </label>
      </div>

      {/* 实时多源竞速快讯流 */}
      <div className="panel">
        {loading && !data ? (
          <div className="muted" style={{ padding: '14px 0' }}>正在接入 6 路多源极速快讯实时流…</div>
        ) : !(data?.items?.length) ? (
          <div className="muted" style={{ padding: '14px 0' }}>当前筛选下暂无快讯。</div>
        ) : (
          <div className="eqn-feed">
            {data.items.map((item) => {
              const matched = item.matchedKeywords || [];
              const aiSum = item.ai?.summary?.zh || item.ai?.summary?.en || '';
              const em = ENGINE_META[item.engine || 'eqn'] || ENGINE_META.eqn;
              return (
                <div key={item.key} className={`eqn-item ${matched.length > 0 ? 'is-hit' : ''}`}>
                  <div className="eqn-item-head">
                    <span className="eqn-time">{fmtClock(item.time)}</span>
                    <span className={`eqn-eng-badge ${em.cls}`}>{em.label}</span>
                    {item.via && <span className="eqn-ws-tag">{item.via}</span>}
                    {(item.channels || []).filter((c) => c !== item.engine).slice(0, 2).map((ch) => (
                      <span key={ch} className={`eqn-ch-tag ch-${ch}`}>{CH_NAME[ch] || ch}</span>
                    ))}
                    {item.source && <span className="eqn-src">{item.source}</span>}
                    {item.alsoVia?.length > 0 && (
                      <span className="eqn-merged-tag" title="多源竞速去重合并">
                        +{(item.alsoVia || []).map((k) => ENGINE_META[k]?.label?.replace(/^[^\s]+\s/, '') || k).join('/')}
                      </span>
                    )}
                    {matched.length > 0 && (
                      <span className="eqn-hit-tag">🎯 {matched.slice(0, 3).join(' / ')}</span>
                    )}
                    {item.pushed && <span className="ct-pushed-tag">已推Bark</span>}
                    {item.coins?.length > 0 && (
                      <span className="eqn-coins">{item.coins.slice(0, 5).map((c) => `$${c}`).join(' ')}</span>
                    )}
                  </div>

                  <div className="eqn-body">
                    {item.zh ? (
                      <>
                        <div className="eqn-zh">
                          {item.zh}
                          {item.autoTranslated && <span className="eqn-tr-tag">机翻</span>}
                        </div>
                        {item.en && item.en !== item.zh && (
                          <div className="eqn-en">{item.en}</div>
                        )}
                      </>
                    ) : (
                      <div className="eqn-zh">{item.en}</div>
                    )}
                  </div>

                  {aiSum && (
                    <div className="eqn-ai">
                      <b>🤖 AI 摘要：</b>{aiSum}
                    </div>
                  )}

                  {(item.url || item.sourceUrl) && (
                    <div className="eqn-foot">
                      {item.sourceUrl && (
                        <a href={item.sourceUrl} target="_blank" rel="noreferrer">一手原文 ↗</a>
                      )}
                      {item.url && item.url !== item.sourceUrl && (
                        <a href={item.url} target="_blank" rel="noreferrer">聚合页 ↗</a>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
