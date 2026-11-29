// 币圈板块 · 币安实盘跟单监控（默认监控熬鹰资本，24h 实时轮询 + 按你的资金自动生成保姆级操作卡 + 详尽新手操作手册）
import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, postApi, CLOUD } from '../lib/api.js';

const LOCAL_MODES = {
  cautious: { key: 'cautious', label: '🐣 胆小新手', scale: 0.25, leverage: 2, maxMarginPct: 0.12, minMarginUsd: 25, slPricePct: 0.08, maxSlipPct: 0.02 },
  steady:   { key: 'steady',   label: '🐢 稳健进阶', scale: 0.50, leverage: 3, maxMarginPct: 0.20, minMarginUsd: 40, slPricePct: 0.08, maxSlipPct: 0.02 },
  pro:      { key: 'pro',      label: '🦅 熟练大资金', scale: 1.00, leverage: 4, maxMarginPct: 0.30, minMarginUsd: 50, slPricePct: 0.07, maxSlipPct: 0.015 },
};

function fmtUsd(v) {
  const n = Math.abs(Number(v) || 0);
  const s = Number(v) < 0 ? '-' : '';
  if (n >= 1e8) return `${s}$${(n / 1e8).toFixed(2)}亿`;
  if (n >= 1e6) return `${s}$${(n / 1e6).toFixed(2)}M`;
  if (n >= 1e4) return `${s}$${(n / 1e4).toFixed(2)}万`;
  return `${s}$${Math.round(n)}`;
}

function fmtPx(px) {
  const n = Number(px);
  if (!Number.isFinite(n) || n === 0) return '—';
  if (n >= 1000) return n.toFixed(1);
  if (n >= 10) return n.toFixed(2);
  if (n >= 1) return n.toFixed(3);
  return n.toFixed(5);
}

function fmtTime(ts) {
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

// 与后端 server/src/copytrade.js 完全同口径的操作计划计算器（含推算止盈 TP1/TP2 + 止损 SL）
function computeOrderPlan(profile, { dir, avgPrice, effLev, baseAsset, tpSlStats = null }) {
  const fx = Number(profile?.fxRate || 7.25);
  const capRmb = Math.max(500, Number(profile?.capitalRmb || 10000));
  const capUsd = Math.round(capRmb / fx);
  const m = LOCAL_MODES[profile?.mode] || LOCAL_MODES.cautious;
  const lev = m.leverage;
  const investMode = profile?.investMode === 'auto' ? 'auto' : 'fixed';

  let marginUsd;
  let marginRmb;
  let notionalUsd;
  if (investMode === 'fixed') {
    marginRmb = Math.max(100, Math.round(Number(profile?.singleInvestRmb) || 1000));
    marginUsd = Math.max(10, Math.round(marginRmb / fx));
    notionalUsd = Math.round(marginUsd * lev);
  } else {
    const rawNotional = effLev != null && effLev > 0 ? capUsd * effLev * m.scale : capUsd * 0.15;
    const maxNotional = capUsd * m.maxMarginPct * lev;
    const minNotional = m.minMarginUsd * lev;
    notionalUsd = Math.round(Math.max(minNotional, Math.min(maxNotional, rawNotional)));
    marginUsd = Math.max(10, Math.round(notionalUsd / lev));
    marginRmb = Math.round(marginUsd * fx);
  }

  const px = Number(avgPrice || 0);
  const isLong = dir === '做多';
  const tp1Frac = tpSlStats?.tpMedPct > 0 ? Math.min(0.18, Math.max(0.02, tpSlStats.tpMedPct / 100)) : 0.03;
  const tp2Frac = tpSlStats?.tpP75Pct > 0 ? Math.min(0.30, Math.max(tp1Frac + 0.015, tpSlStats.tpP75Pct / 100)) : Math.max(0.06, tp1Frac * 1.8);
  const slFrac = tpSlStats?.slP75Pct > 0 ? Math.min(m.slPricePct, Math.max(0.025, tpSlStats.slP75Pct / 100)) : m.slPricePct;

  const maxChasePx = px > 0 ? (isLong ? px * (1 + m.maxSlipPct) : px * (1 - m.maxSlipPct)) : 0;
  const stopLossPx = px > 0 ? (isLong ? px * (1 - slFrac) : px * (1 + slFrac)) : 0;
  const tp1Px = px > 0 ? (isLong ? px * (1 + tp1Frac) : px * (1 - tp1Frac)) : 0;
  const tp2Px = px > 0 ? (isLong ? px * (1 + tp2Frac) : px * (1 - tp2Frac)) : 0;
  const maxLossUsd = Math.max(3, Math.round(notionalUsd * slFrac));
  const maxLossRmb = Math.round(maxLossUsd * fx);
  const tp1ProfitUsd = Math.max(2, Math.round(notionalUsd * tp1Frac));
  const tp1ProfitRmb = Math.round(tp1ProfitUsd * fx);
  const tp2ProfitUsd = Math.max(4, Math.round(notionalUsd * tp2Frac));
  const tp2ProfitRmb = Math.round(tp2ProfitUsd * fx);
  const maxLossPctOfTotal = capUsd > 0 ? +((maxLossUsd / capUsd) * 100).toFixed(1) : 0;
  const marginPctOfTotal = capRmb > 0 ? +((marginRmb / capRmb) * 100).toFixed(1) : 0;
  return {
    baseAsset,
    dir,
    modeLabel: m.label,
    investMode,
    marginMode: '逐仓',
    leverage: lev,
    marginUsd,
    marginRmb,
    notionalUsd,
    marginPctOfTotal,
    avgPrice: px,
    maxChasePx,
    stopLossPx,
    tp1Px,
    tp2Px,
    tp1Pct: +(tp1Frac * 100).toFixed(1),
    tp2Pct: +(tp2Frac * 100).toFixed(1),
    tp1ProfitUsd,
    tp1ProfitRmb,
    tp2ProfitUsd,
    tp2ProfitRmb,
    maxLossUsd,
    maxLossRmb,
    maxLossPctOfTotal,
    slPricePct: +(slFrac * 100).toFixed(1),
    maxSlipPct: +(m.maxSlipPct * 100).toFixed(1),
  };
}

export default function CopyTradePage() {
  const [data, setData] = useState(null);
  const [cryptoBoard, setCryptoBoard] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [toast, setToast] = useState('');
  const [subTabs, setSubTabs] = useState({}); // traderId -> 'orders' | 'history'
  const [manualTab, setManualTab] = useState('steps'); // steps | alerts | roadmap
  const [showDemo, setShowDemo] = useState(true);

  // 搜索 / 添加带单员抽屉
  const [showAdd, setShowAdd] = useState(false);
  const [searchQ, setSearchQ] = useState('');
  const [searchRes, setSearchRes] = useState([]);
  const [searching, setSearching] = useState(false);

  // 资金与胆量档案（后端持久化，同步控制页面建议与 Bark 推送数字）
  const [profile, setProfile] = useState({ capitalRmb: 10000, fxRate: 7.25, mode: 'cautious', investMode: 'fixed', singleInvestRmb: 1000 });
  const [rmbInput, setRmbInput] = useState('10000');
  const [singleInput, setSingleInput] = useState('1000');
  const [confirming, setConfirming] = useState(false);

  const showToast = (msg) => {
    setToast(msg);
    setTimeout(() => setToast(''), 3500);
  };

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const [ct, wh] = await Promise.all([
        api('copytrade'),
        api('whales').catch(() => null),
      ]);
      if (ct) {
        setData(ct);
        if (ct.profile && !silent) {
          setProfile(ct.profile);
          setRmbInput(String(ct.profile.capitalRmb || 10000));
          setSingleInput(String(ct.profile.singleInvestRmb || 1000));
        }
      }
      if (wh?.oiBoard) {
        setCryptoBoard(wh.oiBoard.filter((x) => x.cat === 'crypto'));
      }
    } catch { /* ignore */ }
    setLoading(false);
  }, []);

  useEffect(() => {
    load(false);
    if (CLOUD) return;
    const t = setInterval(() => load(true), 10_000);
    return () => clearInterval(t);
  }, [load]);

  const saveProfile = async (patch, msg) => {
    setConfirming(true);
    const optimistic = { ...profile, ...patch };
    setProfile(optimistic);
    if ('capitalRmb' in patch) setRmbInput(String(patch.capitalRmb));
    if ('singleInvestRmb' in patch) setSingleInput(String(patch.singleInvestRmb));
    try {
      const res = await postApi('copytrade/profile', patch);
      if (res?.ok && res.profile) {
        setProfile(res.profile);
        setRmbInput(String(res.profile.capitalRmb));
        setSingleInput(String(res.profile.singleInvestRmb));
        if (res.traders) setData(res);
        if (msg) showToast(msg);
      }
    } catch (e) {
      showToast('保存资金档案失败：' + e.message);
    }
    setConfirming(false);
  };

  const confirmPlan = () => {
    const cap = Math.max(500, Math.round(Number(rmbInput) || 10000));
    const single = Math.max(100, Math.round(Number(singleInput) || 1000));
    saveProfile(
      { capitalRmb: cap, singleInvestRmb: single, investMode: profile.investMode, mode: profile.mode },
      profile.investMode === 'fixed'
        ? `✓ 方案已确认：总本金 ¥${cap.toLocaleString()}，每单投入 ¥${single.toLocaleString()}（≈$${Math.round(single / 7.25)}U），逐仓 ${curMode.leverage}x`
        : `✓ 方案已确认：总本金 ¥${cap.toLocaleString()}，按熬鹰仓位自动换算（逐仓 ${curMode.leverage}x）`
    );
  };

  const forceRefresh = async () => {
    setRefreshing(true);
    try {
      const res = await postApi('copytrade/refresh', {});
      if (res?.traders) {
        setData(res);
        showToast('✓ 已强制同步币安最新成交与持仓');
      }
    } catch (e) {
      showToast('刷新失败：' + e.message);
    }
    setRefreshing(false);
  };

  const updateTrader = async (id, patch, msg) => {
    try {
      const res = await postApi('copytrade/watch', { id, ...patch });
      if (res?.ok && res.traders) {
        setData(res);
        if (msg) showToast(msg);
      } else {
        showToast('更新失败：' + (res?.error || '未知错误'));
      }
    } catch (e) {
      showToast('更新异常：' + e.message);
    }
  };

  const removeTrader = async (id, name) => {
    try {
      const r = await fetch(`/api/copytrade/watch/${encodeURIComponent(id)}`, { method: 'DELETE' });
      const res = await r.json();
      if (res?.ok && res.traders) {
        setData(res);
        showToast(`已移除监控：${name}`);
      }
    } catch (e) {
      showToast('移除失败：' + e.message);
    }
  };

  const doSearch = async (q = searchQ) => {
    setSearching(true);
    try {
      const res = await api('copytrade/search?q=' + encodeURIComponent(q.trim()));
      if (res?.ok) setSearchRes(res.list || []);
      else showToast('搜索失败：' + (res?.error || '币安接口暂不可达'));
    } catch (e) {
      showToast('搜索异常：' + e.message);
    }
    setSearching(false);
  };

  const triggerTestPush = async () => {
    const res = await postApi('copytrade/test-push', {});
    if (res?.ok) showToast('✓ 已发送熬鹰跟单测试通知到你的 Bark');
    else showToast('推送失败：' + (res?.reason || JSON.stringify(res)));
  };

  const watchedIds = useMemo(() => new Set((data?.traders || []).map((t) => String(t.id))), [data]);
  const capUsd = Math.round((Number(profile.capitalRmb) || 10000) / (Number(profile.fxRate) || 7.25));
  const curMode = LOCAL_MODES[profile.mode] || LOCAL_MODES.cautious;

  if (CLOUD) {
    return (
      <div className="panel">
        <h3>🦅 币安实盘跟单监控</h3>
        <div className="muted">币安跟单 20 秒实时轮询与 Bark 秒推需要本地/Tailscale 服务运行。</div>
      </div>
    );
  }

  return (
    <div className="ct-page">
      {/* 币圈核心行情速览条 */}
      {cryptoBoard.length > 0 && (
        <div className="ct-ticker-strip">
          {cryptoBoard.slice(0, 6).map((c) => (
            <div key={c.coin} className="ct-ticker-card">
              <div className="ct-tk-top">
                <b>{c.sym}</b>
                <span className={c.chg24h >= 0 ? 'up' : 'down'}>
                  {c.chg24h != null ? `${c.chg24h >= 0 ? '+' : ''}${c.chg24h}%` : '—'}
                </span>
              </div>
              <div className="ct-tk-px">${fmtPx(c.px)}</div>
              <div className="ct-tk-sub">
                <span>OI {fmtUsd(c.oiUsd)}</span>
                <span>费率 {c.fundingAnn >= 0 ? '+' : ''}{c.fundingAnn}%</span>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* 顶部 24h 实时监控状态条 */}
      <div className="panel wh-top-bar">
        <div className="wh-status-left">
          <span className={`wh-dot ${data?.poll?.lastPollAt ? 'is-on' : 'is-off'}`} />
          <b>24h 后台实时监控中</b>
          <span className="muted" style={{ fontSize: 11.5 }}>
            服务端每 {data?.poll?.intervalSec || 20} 秒扫币安订单流（关网页也会推 Bark）· 已巡检 {data?.poll?.pollCount || 0} 次 · 最近 {fmtTime(data?.poll?.lastPollAt)}
          </span>
        </div>
        <div className="wh-status-right">
          <button
            type="button"
            className={`mini ${showAdd ? 'active-mini' : ''}`}
            onClick={() => {
              const next = !showAdd;
              setShowAdd(next);
              if (next && searchRes.length === 0) doSearch('');
            }}
          >
            + 添加带单员
          </button>
          <button type="button" className="mini" onClick={triggerTestPush}>
            🔔 测试推送
          </button>
          <button type="button" className="mini" disabled={refreshing} onClick={forceRefresh}>
            {refreshing ? '同步中…' : '↻ 立即刷新'}
          </button>
        </div>
      </div>

      {toast && <div className="wh-toast">{toast}</div>}

      {/* 我的资金与单笔投入方案（可随时修改打算投多少 → 点击确认方案 → 网页与 Bark 推送同步按此执行） */}
      {(() => {
        const previewSingleRmb = Math.max(100, Math.round(Number(singleInput) || profile.singleInvestRmb || 1000));
        const previewCapRmb = Math.max(500, Math.round(Number(rmbInput) || profile.capitalRmb || 10000));
        const previewPlan = computeOrderPlan(
          { ...profile, capitalRmb: previewCapRmb, singleInvestRmb: previewSingleRmb },
          { dir: '做多', avgPrice: 100, effLev: 1.0, baseAsset: 'DEMO' }
        );
        const profit10Rmb = Math.round(previewPlan.marginRmb * curMode.leverage * 0.10);
        const profit20Rmb = Math.round(previewPlan.marginRmb * curMode.leverage * 0.20);
        const isHeavy = previewPlan.marginPctOfTotal > 30;

        return (
          <div className="panel ct-profile-panel">
            <div className="ct-prof-head">
              <div>
                <b>🛡️ 打算投多少？修改金额并确认你的跟单方案</b>
                <span className="muted" style={{ fontSize: 11.5, marginLeft: 8 }}>
                  确认后立刻同步到服务器——熬鹰一开仓，页面和手机 Bark 推送都按你确认的金额算好下单与止损
                </span>
              </div>
            </div>

            <div className="ct-prof-controls">
              {/* 第一行：总本金 */}
              <div className="ct-prof-rmb">
                <span className="ct-field-lbl">总本金 (¥)：</span>
                <input
                  type="number"
                  step="1000"
                  min="500"
                  value={rmbInput}
                  onChange={(e) => setRmbInput(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') confirmPlan(); }}
                />
                <span className="muted">≈ <b>${Math.round(previewCapRmb / 7.25)} U</b></span>
                <div className="ct-preset-btns">
                  {[
                    { v: 1000, lbl: '¥1千' },
                    { v: 10000, lbl: '¥1万' },
                    { v: 50000, lbl: '¥5万' },
                    { v: 100000, lbl: '¥10万' },
                  ].map((p) => (
                    <button
                      key={p.v}
                      type="button"
                      className={`mini ${previewCapRmb === p.v ? 'active-mini' : ''}`}
                      onClick={() => setRmbInput(String(p.v))}
                    >
                      {p.lbl}
                    </button>
                  ))}
                </div>
              </div>

              {/* 第二行：单笔打算投多少（核心可改项 + 一键确认方案） */}
              <div className="ct-prof-rmb ct-invest-row">
                <span className="ct-field-lbl"><b>打算每单投 (¥)：</b></span>
                <div className="sd-seg">
                  <button
                    type="button"
                    className={`sd-seg-btn usd-seg-btn ${profile.investMode !== 'auto' ? 'active' : ''}`}
                    onClick={() => setProfile((p) => ({ ...p, investMode: 'fixed' }))}
                  >
                    自己定金额
                  </button>
                  <button
                    type="button"
                    className={`sd-seg-btn usd-seg-btn ${profile.investMode === 'auto' ? 'active' : ''}`}
                    onClick={() => setProfile((p) => ({ ...p, investMode: 'auto' }))}
                  >
                    按熬鹰比例自动算
                  </button>
                </div>

                {profile.investMode !== 'auto' && (
                  <>
                    <input
                      type="number"
                      step="100"
                      min="100"
                      value={singleInput}
                      onChange={(e) => setSingleInput(e.target.value)}
                      onKeyDown={(e) => { if (e.key === 'Enter') confirmPlan(); }}
                    />
                    <span className="muted">≈ <b>${Math.max(10, Math.round(previewSingleRmb / 7.25))} U</b></span>
                    <div className="ct-preset-btns">
                      {[
                        { v: 300, lbl: '¥300试水' },
                        { v: 500, lbl: '¥500轻仓' },
                        { v: 1000, lbl: '¥1千标准' },
                        { v: 2000, lbl: '¥2千进阶' },
                        { v: 5000, lbl: '¥5千' },
                      ].map((p) => (
                        <button
                          key={p.v}
                          type="button"
                          className={`mini ${previewSingleRmb === p.v ? 'active-mini' : ''}`}
                          onClick={() => setSingleInput(String(p.v))}
                        >
                          {p.lbl}
                        </button>
                      ))}
                    </div>
                  </>
                )}

                <button
                  type="button"
                  className="ct-confirm-btn"
                  disabled={confirming}
                  onClick={confirmPlan}
                >
                  {confirming ? '保存中…' : '✓ 确认投入方案'}
                </button>
              </div>

              {/* 第三行：3 档胆量/杠杆 */}
              <div className="ct-mode-grid">
                {Object.values(LOCAL_MODES).map((m) => {
                  const active = profile.mode === m.key;
                  const estM = profile.investMode === 'fixed' ? Math.max(10, Math.round(previewSingleRmb / 7.25)) : Math.round((previewCapRmb / 7.25) * m.maxMarginPct);
                  const estLossRmb = Math.round(estM * m.leverage * m.slPricePct * 7.25);
                  return (
                    <button
                      key={m.key}
                      type="button"
                      className={`ct-mode-card ${active ? 'is-active' : ''}`}
                      onClick={() => saveProfile({ mode: m.key, capitalRmb: previewCapRmb, singleInvestRmb: previewSingleRmb, investMode: profile.investMode }, `✓ 已切换为「${m.label}」方案（逐仓 ${m.leverage}x）`)}
                    >
                      <div className="ct-mc-top">
                        <b>{m.label}</b>
                        <span>逐仓 {m.leverage}x</span>
                      </div>
                      <div className="ct-mc-sub">
                        {profile.investMode === 'fixed'
                          ? <>每单投 <b>¥{previewSingleRmb.toLocaleString()}</b> · 反向 {Math.round(m.slPricePct * 100)}% 止损最多亏 <b>≈¥{estLossRmb}</b></>
                          : <>按他仓位 {m.scale}x 自动算 · 保证金封顶 <b>${estM} U</b>（止损最多亏 ≈¥{estLossRmb}）</>}
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* 已确认方案实时测算结果条 */}
              <div className={`ct-plan-summary ${isHeavy ? 'is-warn' : ''}`}>
                <div className="ct-ps-main">
                  <b>📋 当前方案测算：</b>
                  {profile.investMode === 'fixed' ? (
                    <>
                      每单保证金 <b className="ct-hl">¥{previewPlan.marginRmb.toLocaleString()}（${previewPlan.marginUsd} U）</b>
                      （占总本金 <b>{previewPlan.marginPctOfTotal}%</b>） · <b>逐仓 {previewPlan.leverage}x</b>（合约仓位 ${previewPlan.notionalUsd} U）
                    </>
                  ) : (
                    <>按熬鹰每单仓位比例自动换算（逐仓 <b>{previewPlan.leverage}x</b>，单笔保证金封顶占总本金 {Math.round(curMode.maxMarginPct * 100)}%）</>
                  )}
                </div>
                <div className="ct-ps-nums">
                  <span>🛑 触发 {previewPlan.slPricePct}% 止损最多亏：<b className="down">-¥{previewPlan.maxLossRmb}（-${previewPlan.maxLossUsd} U，占总本金 {previewPlan.maxLossPctOfTotal}%）</b></span>
                  <span>📈 标的涨 10% 赚：<b className="up">+¥{profit10Rmb}</b></span>
                  <span>🚀 标的涨 20% 赚：<b className="up">+¥{profit20Rmb}</b></span>
                </div>
                {isHeavy && (
                  <div className="ct-ps-warn">
                    ⚠️ 提醒：你填的单笔投入已占总本金 {previewPlan.marginPctOfTotal}%（超过 30%），刚开始胆子小建议先把每单投入压到总本金的 5%~15%（如 ¥{Math.max(100, Math.round(previewCapRmb * 0.1 / 100) * 100)}）！
                  </div>
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {/* 添加/搜索币安带单员面板 */}
      {showAdd && (
        <div className="panel ct-search-panel">
          <div className="ct-search-bar">
            <input
              type="text"
              placeholder="输入币安带单员昵称（如：熬鹰、鎏渊）或直接粘贴 leadPortfolioId"
              value={searchQ}
              onChange={(e) => setSearchQ(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') doSearch(); }}
            />
            <button type="button" className="btn-primary" disabled={searching} onClick={() => doSearch()}>
              {searching ? '搜索中…' : '🔍 搜索'}
            </button>
            <button type="button" className="mini" disabled={searching} onClick={() => { setSearchQ(''); doSearch(''); }}>
              🔥 30日盈利榜
            </button>
          </div>
          {searchRes.length > 0 && (
            <div className="ct-search-list">
              {searchRes.map((r) => {
                const added = watchedIds.has(String(r.leadPortfolioId));
                return (
                  <div key={r.leadPortfolioId} className="ct-search-row">
                    <div className="ct-sr-info">
                      <b>{r.nickname}</b>
                      {r.badgeName && <span className="ct-badge">{r.badgeName}</span>}
                      <span className="muted" style={{ fontSize: 11 }}>ID: {r.leadPortfolioId}</span>
                    </div>
                    <div className="ct-sr-stats">
                      {r.roi != null && <span className={r.roi >= 0 ? 'up' : 'down'}>30D {r.roi >= 0 ? '+' : ''}{r.roi.toFixed(1)}%</span>}
                      {r.pnl != null && <span className={r.pnl >= 0 ? 'up' : 'down'}>盈亏 {fmtUsd(r.pnl)}</span>}
                      {r.aum > 0 && <span className="muted">资金 {fmtUsd(r.aum)}</span>}
                      {r.winRate > 0 && <span className="muted">胜率 {r.winRate.toFixed(0)}%</span>}
                    </div>
                    <button
                      type="button"
                      className={`mini ${added ? '' : 'active-mini'}`}
                      disabled={added}
                      onClick={() => updateTrader(r.leadPortfolioId, { nickname: r.nickname, enabled: true, pushReduceClose: true, pushOpenAdd: true }, `✓ 已加入监控：${r.nickname}（开仓/减仓/清仓秒推 Bark）`)}
                    >
                      {added ? '✓ 已监控' : '+ 监控跟单'}
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* 实时触发的调仓提醒时间线 */}
      {data?.alerts?.length > 0 && (
        <div className="panel">
          <div className="wh-sec-head">
            <h3>🚨 已捕获调仓提醒记录</h3>
            <span className="muted" style={{ fontSize: 11.5 }}>服务启动后实时抓到的最新开/减/平仓</span>
          </div>
          <div className="ct-alert-list">
            {data.alerts.slice(0, 10).map((a) => (
              <div key={a.id} className={`ct-alert-row ${a.actionType === 'reduce_close' ? 'is-reduce' : 'is-open'}`}>
                <span className={`ct-act-badge ${a.actionType === 'reduce_close' ? (a.isFullClose ? 'is-close' : 'is-reduce') : 'is-open'}`}>
                  {a.label}
                </span>
                <b>{a.nickname}</b>
                <b>{a.baseAsset}</b>
                <span>{fmtUsd(a.notional)} @ ${fmtPx(a.avgPrice)}</span>
                {a.actionType === 'reduce_close' && (
                  <span className={a.pnl >= 0 ? 'up' : 'down'}>
                    盈亏 {a.pnl >= 0 ? '+' : ''}{fmtUsd(a.pnl)}
                  </span>
                )}
                {a.pushed && <span className="ct-pushed-tag">已推Bark</span>}
                <span className="muted" style={{ marginLeft: 'auto', fontSize: 11 }}>{fmtTime(a.time)}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 被监控的带单员主卡片 */}
      {loading && !data ? (
        <div className="panel muted">正在从币安拉取熬鹰资本实时订单与业绩数据…</div>
      ) : (data?.traders || []).map((t) => {
        const curTab = subTabs[t.id] || 'orders';
        const perf = t.perf30d || {};
        const openPositions = t.positionShow ? (t.livePositions || []) : (t.estimatedPositions || []);
        const latestOrder = t.orders?.[0];
        // 找最近一笔开仓单，用于空仓时的“实战演练预览”
        const demoOpen = (t.orders || []).find((o) => o.actionType === 'open_add');
        const demoPlan = demoOpen
          ? computeOrderPlan(profile, { dir: demoOpen.dir, avgPrice: demoOpen.avgPrice, effLev: demoOpen.orderEffLev, baseAsset: demoOpen.baseAsset, tpSlStats: t.tpSlStats })
          : null;

        return (
          <div key={t.id} className="panel ct-trader-card">
            {/* 带单员头部 */}
            <div className="ct-trader-head">
              <div className="ct-trader-id">
                <div className="ct-trader-name-row">
                  <span className="ct-trader-name">🦅 {t.nickname}</span>
                  {t.badgeName && <span className="ct-badge">{t.badgeName}</span>}
                  <span className={`ct-vis-tag ${t.positionShow ? 'is-pub' : ''}`}>
                    {t.positionShow ? '公开持仓' : '隐藏持仓 · 订单流实时追踪'}
                  </span>
                  <a href={t.url} target="_blank" rel="noreferrer" className="mini wh-ext-link">
                    币安主页 ↗
                  </a>
                </div>
                {t.description && <div className="ct-trader-desc">{t.description}</div>}
              </div>

              <div className="ct-switches">
                <label className="ct-sw-pill is-hot">
                  <input
                    type="checkbox"
                    checked={!!t.pushReduceClose}
                    onChange={(e) => updateTrader(t.id, { pushReduceClose: e.target.checked }, e.target.checked ? `✓ ${t.nickname} 减仓/清仓将秒推 Bark` : `已关闭 ${t.nickname} 减仓推送`)}
                  />
                  <span>🚨 减仓/清仓秒推</span>
                </label>
                <label className="ct-sw-pill is-hot">
                  <input
                    type="checkbox"
                    checked={!!t.pushOpenAdd}
                    onChange={(e) => updateTrader(t.id, { pushOpenAdd: e.target.checked }, e.target.checked ? `✓ ${t.nickname} 开仓/加仓将秒推 Bark` : `已关闭 ${t.nickname} 开仓推送`)}
                  />
                  <span>🟢 开仓/加仓秒推</span>
                </label>
                {String(t.id) !== '5075281354358777856' && (
                  <button type="button" className="mini" onClick={() => removeTrader(t.id, t.nickname)}>移除</button>
                )}
              </div>
            </div>

            {(!t.pushOpenAdd || !t.pushReduceClose) && (
              <div className="v2-strip down" style={{ display: 'flex', alignItems: 'center', gap: 10, justifyContent: 'space-between', marginTop: 6 }}>
                <span>
                  ⚠️ <b>{t.nickname} 推送未全开</b>（当前：开仓{t.pushOpenAdd ? '✓已开' : '✗已关'} · 减/平仓{t.pushReduceClose ? '✓已开' : '✗已关'}），关闭项不会发送手机 Bark 通知！
                </span>
                <button
                  type="button"
                  className="mini active-mini"
                  onClick={() => updateTrader(t.id, { enabled: true, pushOpenAdd: true, pushReduceClose: true }, `✓ 已一键恢复 ${t.nickname} 开仓/减仓/清仓全量 Bark 秒推`)}
                >
                  🔔 一键恢复全开
                </button>
              </div>
            )}

            {t.lastErr && <div className="down" style={{ fontSize: 11.5 }}>最近同步异常：{t.lastErr}</div>}

            {/* 📡 实盘持仓实时看板（复刻并超越链讯社区实盘格式：含实时现价/标记价/保证金/实际杠杆/估算强平价/浮动收益/本轮已实现盈亏 + 变更Diff） */}
            {(() => {
              const ps = t.positionSummary || {};
              const lastR = t.lastCompletedRound;
              const diffs = t.positionDiffs || [];
              return (
                <div className={`ct-live-board ${openPositions.length > 0 ? 'is-active' : 'is-flat'}`}>
                  <div className="ct-lb-head">
                    <div className="ct-lb-title">
                      <span className={`wh-dot ${openPositions.length > 0 ? 'is-on' : 'is-off'}`} />
                      <b>📡 {t.nickname}当前全部持仓</b>
                      <span className={`ct-lb-cnt ${openPositions.length > 0 ? 'is-hot' : ''}`}>
                        持仓数量：{openPositions.length}
                      </span>
                    </div>
                    <span className="muted" style={{ fontSize: 11.5 }}>
                      币安直连每20秒更新 · {t.updatedAt ? new Date(t.updatedAt).toLocaleString('zh-CN', { hour12: false }) : '—'} UTC+8
                    </span>
                  </div>

                  {openPositions.length > 0 ? (
                    <>
                      <div className="ct-lb-pos-list">
                        {openPositions.map((p, idx) => {
                          const isLong = p.dir === '做多';
                          const upnl = Number(p.unrealizedPnl || 0);
                          const rpnl = Number(p.realizedPnl || 0);
                          return (
                            <div key={`${p.symbol}_${idx}`} className={`ct-lb-pos ${isLong ? 'is-long' : 'is-short'}`}>
                              <div className="ct-lb-pos-top">
                                <span className="ct-lb-sym">
                                  {idx + 1}. <b>{p.symbol}</b> 永续 | {p.marginMode || '全仓'} | {p.leverage || 2}x
                                </span>
                                <span className={`ct-act-badge ${isLong ? 'is-long' : 'is-short'}`}>
                                  方向：{p.dir} {isLong ? '🟩' : '🟥'}
                                </span>
                                <span className={`ct-lb-pnl-big ${upnl >= 0 ? 'up' : 'down'}`}>
                                  浮动收益：{upnl >= 0 ? '+' : ''}${Math.abs(upnl).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USDT
                                  {p.unrealizedRoiPct != null ? ` (${p.unrealizedRoiPct >= 0 ? '+' : ''}${p.unrealizedRoiPct}%)` : ''}
                                </span>
                              </div>
                              <div className="ct-lb-grid">
                                <div><span>持仓量</span><b>{p.qty} {p.baseAsset}</b></div>
                                <div><span>开仓均价</span><b>${fmtPx(p.entryPx || p.avgEntryPx)}</b></div>
                                <div><span>当前价格</span><b>${fmtPx(p.lastPx)}</b></div>
                                <div><span>标记价格</span><b>${fmtPx(p.markPx)}</b></div>
                                <div><span>保证金</span><b>${Number(p.marginUsed || 0).toLocaleString()} ({p.marginMode || '全仓'})</b></div>
                                <div><span>实际杠杆</span><b>{p.actualLev != null ? `${p.actualLev}x` : `${p.leverage || 2}x`}</b></div>
                                <div><span>估算强平价</span><b className="down">{p.estLiqPx != null ? `$${fmtPx(p.estLiqPx)}` : '—'}</b></div>
                                <div>
                                  <span>本轮已实现盈亏</span>
                                  <b className={rpnl >= 0 ? 'up' : 'down'}>
                                    {rpnl >= 0 ? '+' : ''}${Math.abs(rpnl).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                  </b>
                                </div>
                                {p.tpSl?.tp1Px && (
                                  <div>
                                    <span>🎯 推算止盈 (TP1 / TP2)</span>
                                    <b className="up">
                                      ${fmtPx(p.tpSl.tp1Px)} <small className="muted">(+{p.tpSl.tp1Pct}%)</small> / ${fmtPx(p.tpSl.tp2Px)} <small className="muted">(+{p.tpSl.tp2Pct}%)</small>
                                    </b>
                                  </div>
                                )}
                                {p.tpSl?.sl1Px && (
                                  <div>
                                    <span>🛑 推算止损 (常规 / 硬底)</span>
                                    <b className="down">
                                      ${fmtPx(p.tpSl.sl1Px)} <small className="muted">(-{p.tpSl.sl1Pct}%)</small> / ${fmtPx(p.tpSl.sl2Px)} <small className="muted">(-{p.tpSl.sl2Pct}%)</small>
                                    </b>
                                  </div>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>

                      {t.tpSlStats?.sampleCount > 0 && (
                        <div className="muted" style={{ fontSize: 11, marginTop: 6, lineHeight: 1.5 }}>
                          📌 <b>止盈止损说明</b>：币安不公开带单员未成交挂单，以上按 <b>{t.nickname}</b> 近 {t.tpSlStats.sampleCount} 笔实盘平仓统计推算——盈利中位 <b className="up">+{t.tpSlStats.tpMedPct}%</b>（75分位 +{t.tpSlStats.tpP75Pct}%），亏损中位 <b className="down">-{t.tpSlStats.slMedPct}%</b>（75分位 -{t.tpSlStats.slP75Pct}% · 最大 -{t.tpSlStats.slMaxPct}%），胜率 <b>{t.tpSlStats.winRatePct}%</b>{t.tpSlStats.rrRatio ? ` · 盈亏比 ${t.tpSlStats.rrRatio}` : ''}{t.tpSlStats.medHoldHours ? ` · 中位持仓 ${t.tpSlStats.medHoldHours}h` : ''}。
                        </div>
                      )}

                      <div className="ct-lb-summary">
                        <span>总保证金：<b>${Number(ps.totalMargin || t.marginBalance || 0).toLocaleString()} USDT</b></span>
                        {ps.totalActualLev != null && <span>总实际杠杆：<b>{ps.totalActualLev}x</b></span>}
                        <span>
                          总浮动收益：<b className={(ps.totalUnrealizedPnl || 0) >= 0 ? 'up' : 'down'}>
                            {(ps.totalUnrealizedPnl || 0) >= 0 ? '+' : ''}${Math.abs(ps.totalUnrealizedPnl || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USDT
                            {ps.totalUnrealizedRoiPct != null ? ` (${ps.totalUnrealizedRoiPct >= 0 ? '+' : ''}${ps.totalUnrealizedRoiPct}%)` : ''}
                          </b>
                        </span>
                        <span>
                          总已实现盈亏：<b className={(ps.totalRealizedPnl || 0) >= 0 ? 'up' : 'down'}>
                            {(ps.totalRealizedPnl || 0) >= 0 ? '+' : ''}${Math.abs(ps.totalRealizedPnl || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USDT
                          </b>
                        </span>
                      </div>
                    </>
                  ) : (
                    <div className="ct-lb-flat-box">
                      <div className="ct-lb-flat-head">
                        <span>⚪ 当前空仓观望（已平仓并提走利润，账户余保证金 ${Number(t.marginBalance || 0).toLocaleString()} USDT）</span>
                      </div>
                      {lastR && (
                        <div className="ct-lb-last-round">
                          <span className="muted">上一轮完整实盘：</span>
                          <b>{lastR.symbol} 永续 | {lastR.marginMode || '全仓'} | {lastR.leverage || 2}x</b>
                          <span className={`ct-act-badge ${lastR.dir === '做多' ? 'is-long' : 'is-short'}`}>{lastR.dir}</span>
                          <span>开仓 <b>${fmtPx(lastR.avgCost)}</b> → 清仓 <b>${fmtPx(lastR.avgClosePrice)}</b></span>
                          {lastR.curMarkPx && (
                            <span className="muted">（现标价 <b>${fmtPx(lastR.curMarkPx)}</b>）</span>
                          )}
                          <span className={lastR.pnl >= 0 ? 'up' : 'down'}>
                            <b>已实现 {lastR.pnl >= 0 ? '+' : ''}${Math.round(lastR.pnl).toLocaleString()} USDT ({lastR.roiPct >= 0 ? '+' : ''}{lastR.roiPct}%)</b>
                          </span>
                          <span className="muted" style={{ marginLeft: 'auto', fontSize: 11 }}>平仓 {fmtTime(lastR.closed)}</span>
                        </div>
                      )}
                    </div>
                  )}

                  {diffs.length > 0 && (
                    <details className="ct-lb-diffs">
                      <summary>✏️ 持仓变更前后对比记录（已捕获 {diffs.length} 次变动）</summary>
                      <div className="ct-lb-diff-list">
                        {diffs.slice(0, 6).map((d, i) => (
                          <div key={i} className="ct-lb-diff-row">
                            <span className="muted">{fmtTime(d.at)}</span>
                            <div className="ct-lb-diff-old">旧：{d.before}</div>
                            <div className="ct-lb-diff-new">新：{d.after}</div>
                          </div>
                        ))}
                      </div>
                    </details>
                  )}
                </div>
              );
            })()}

            {/* 🎯 实时动作指令卡（根据熬鹰当前是否持仓 + 你的资金档位，直接告诉你现在怎么按按钮） */}
            <div className={`ct-action-hero ${openPositions.length > 0 ? 'has-pos' : 'is-flat'}`}>
              {openPositions.length > 0 ? (
                <>
                  <div className="ct-ah-head">
                    <b>🎯 实时跟单指令（按你的 ¥{Number(profile.capitalRmb).toLocaleString()} · {curMode.label} 自动算好）</b>
                    <span className="ct-live-chip">实时监控触发 · 请对照执行</span>
                  </div>
                  <div className="ct-ah-list">
                    {openPositions.map((p, idx) => {
                      const entryPx = p.entryPx || p.avgEntryPx;
                      const markPx = Number(p.markPx || 0);
                      const plan = computeOrderPlan(profile, {
                        dir: p.dir,
                        avgPrice: entryPx,
                        effLev: p.effLev,
                        baseAsset: p.baseAsset,
                        tpSlStats: t.tpSlStats,
                      });
                      const isLong = p.dir === '做多';
                      // 若有实时标记价，自动判定是否已经跑偏超过允许滑点（老盈利仓绝不追！）
                      const movePct = markPx > 0 && entryPx > 0
                        ? ((isLong ? (markPx - entryPx) : (entryPx - markPx)) / entryPx) * 100
                        : null;
                      const tooLate = movePct != null && movePct > plan.maxSlipPct;
                      return (
                        <div key={`${p.symbol}_${idx}`} className="ct-step-card">
                          <div className="ct-sc-title">
                            <span className={`ct-act-badge ${isLong ? 'is-long' : 'is-short'}`}>
                              {isLong ? '买涨 · 开多' : '买跌 · 开空'} {p.baseAsset}USDT
                            </span>
                            <span className="muted" style={{ fontSize: 11.5 }}>
                              他持仓 {fmtUsd(p.notional || p.estNotional)}
                              {p.leverage ? ` · ${p.leverage}x` : ''}
                              {p.unrealizedPnl != null ? ` · 浮盈 ${p.unrealizedPnl >= 0 ? '+' : ''}${fmtUsd(p.unrealizedPnl)}` : ''}
                            </span>
                            {tooLate && (
                              <span className="ct-act-badge is-close" style={{ marginLeft: 'auto' }}>
                                ⛔ 旧仓已跑飞 +{movePct.toFixed(1)}% · 切勿追单
                              </span>
                            )}
                          </div>
                          {tooLate ? (
                            <div className="muted" style={{ fontSize: 12, lineHeight: 1.6 }}>
                              他开仓均价 <b>${fmtPx(entryPx)}</b>，当前现价已到 <b>${fmtPx(markPx)}</b>（方向已走出 <b>+{movePct.toFixed(1)}%</b>，超过 {plan.maxSlipPct}% 防追线）。
                              <b>这是他早就开好的老盈利单，新手千万别现在追进去接盘</b>——安心等手机 Bark 收到他的下一笔<b>全新开仓</b>推送再跟！
                            </div>
                          ) : (
                            <ol className="ct-steps">
                              <li>
                                打开币安 App → <b>合约</b> → 搜 <b>{p.baseAsset}USDT 永续</b> → 左上角改成 <b>「逐仓」</b> + <b>「{plan.leverage}x」</b>
                              </li>
                              <li>
                                核对现价：他均价 <b>${fmtPx(plan.avgPrice)}</b>
                                {markPx > 0 ? <>（现价 <b>${fmtPx(markPx)}</b>，偏离 {movePct >= 0 ? '+' : ''}{movePct.toFixed(2)}%）</> : null}
                                ，若{isLong ? '高于' : '低于'} <b className="down">${fmtPx(plan.maxChasePx)}</b>（超 {plan.maxSlipPct}%）→ <b>直接放弃不追！</b>
                              </li>
                              <li>
                                选「市价单」→ <b>投入保证金 <span className="ct-hl">${plan.marginUsd} U（约 ¥{plan.marginRmb}）</span></b>（实际仓位 ${plan.notionalUsd} U）→ 点 <b className={isLong ? 'up' : 'down'}>{isLong ? '买入/开多' : '卖出/开空'}</b>
                              </li>
                              <li>
                                下单后立刻点下方仓位里的「止盈止损」→
                                <b> 止盈触发价填 <span className="up">${fmtPx(plan.tp1Px)}</span></b>（+{plan.tp1Pct}% 约赚 <b>¥{plan.tp1ProfitRmb}</b>，趋势目标 <b>${fmtPx(plan.tp2Px)}</b> 约赚 ¥{plan.tp2ProfitRmb}）·
                                <b> 止损触发价填 <span className="down">${fmtPx(plan.stopLossPx)}</span></b>（-{plan.slPricePct}% 最多亏 <b>${plan.maxLossUsd} U ≈ ¥{plan.maxLossRmb}</b>，占总本金 {plan.maxLossPctOfTotal}%）
                              </li>
                              <li>
                                锁屏等手机 Bark 推送：收到 <b>减仓</b> 先平 50% 并把止损改到开仓价保本；收到 <b>清仓</b> 立刻一键全平！
                              </li>
                            </ol>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </>
              ) : (
                <>
                  <div className="ct-ah-head">
                    <b>😌 {t.nickname} 当前已空仓 → 你现在不需要任何操作，安心等手机 Bark 推送</b>
                    {demoPlan && (
                      <button type="button" className="mini" onClick={() => setShowDemo((v) => !v)}>
                        {showDemo ? '收起演练示例' : '👀 预览开仓时怎么操作'}
                      </button>
                    )}
                  </div>
                  <div className="muted" style={{ fontSize: 12 }}>
                    最近一笔已平仓：{latestOrder ? `${fmtTime(latestOrder.time)} ${latestOrder.baseAsset} ${latestOrder.label} (${fmtUsd(latestOrder.notional)} @ $${fmtPx(latestOrder.avgPrice)}${latestOrder.pnl ? `, 盈亏 ${latestOrder.pnl >= 0 ? '+' : ''}${fmtUsd(latestOrder.pnl)}` : ''})` : '—'}
                  </div>

                  {/* 空仓时用最近一笔实盘单做动态演练，让新手提前看懂等会开仓了页面会给出什么数字 */}
                  {showDemo && demoPlan && demoOpen && (
                    <div className="ct-step-card is-demo">
                      <div className="ct-sc-title">
                        <span className="ct-demo-tag">🧪 实战演练预览（以他最近一笔 {demoOpen.baseAsset} {demoOpen.label} 为例）</span>
                        <span className="muted" style={{ fontSize: 11 }}>
                          下一次他一开仓，这里和你的手机 Bark 都会立刻弹出同样的精确数字：
                        </span>
                      </div>
                      <ol className="ct-steps">
                        <li>
                          <b>搜索并调模式</b>：币安 App 合约搜 <b>{demoPlan.baseAsset}USDT 永续</b> → 左上角设 <b>逐仓</b> + <b>{demoPlan.leverage}x</b>
                        </li>
                        <li>
                          <b>检查防追高</b>：他均价 <b>${fmtPx(demoPlan.avgPrice)}</b>，现价{demoPlan.dir === '做多' ? '高于' : '低于'} <b>${fmtPx(demoPlan.maxChasePx)}</b> 就不追
                        </li>
                        <li>
                          <b>轻仓下单</b>：选「市价单」→ 投入保证金 <b className="ct-hl">${demoPlan.marginUsd} U（约 ¥{demoPlan.marginRmb}）</b> → 点 <b>{demoPlan.dir === '做多' ? '买入/开多' : '卖出/开空'}</b>
                        </li>
                        <li>
                          <b>立刻挂止盈 + 保命止损</b>：止盈填 <b className="up">${fmtPx(demoPlan.tp1Px)}</b>（+{demoPlan.tp1Pct}% 约赚 ¥{demoPlan.tp1ProfitRmb}，趋势目标 ${fmtPx(demoPlan.tp2Px)}），止损填 <b className="down">${fmtPx(demoPlan.stopLossPx)}</b>（-{demoPlan.slPricePct}% 最多亏 <b>¥{demoPlan.maxLossRmb}</b>，占总本金 {demoPlan.maxLossPctOfTotal}%）
                        </li>
                        <li>
                          <b>等推送落袋</b>：收到减仓平一半+保本损，收到清仓一键全平（像他今晚这笔 NVDA 涨 19%，按 2x 保证金算约赚 +38% ≈ +¥{Math.round(demoPlan.marginRmb * 0.38)}）
                        </li>
                      </ol>
                    </div>
                  )}
                </>
              )}
            </div>

            {/* 核心业绩指标条 */}
            <div className="ct-kpi-grid">
              <div className="ct-kpi">
                <span>30日收益率</span>
                <b className={(perf.roi ?? 0) >= 0 ? 'up' : 'down'}>
                  {perf.roi != null ? `${perf.roi >= 0 ? '+' : ''}${Number(perf.roi).toFixed(1)}%` : '—'}
                </b>
              </div>
              <div className="ct-kpi">
                <span>30日带单盈亏</span>
                <b className={(perf.pnl ?? 0) >= 0 ? 'up' : 'down'}>
                  {perf.pnl != null ? `${perf.pnl >= 0 ? '+' : ''}${fmtUsd(perf.pnl)}` : '—'}
                </b>
              </div>
              <div className="ct-kpi">
                <span>带单保证金 / 跟单资金</span>
                <b>{fmtUsd(t.marginBalance)} / {fmtUsd(t.copyAum)}</b>
              </div>
              <div className="ct-kpi">
                <span>胜率 / 最大回撤</span>
                <b>
                  {perf.winRate != null ? `${Number(perf.winRate).toFixed(1)}%` : '—'} / {perf.mdd != null ? `${Number(perf.mdd).toFixed(1)}%` : '—'}
                </b>
              </div>
              <div className="ct-kpi">
                <span>跟单人数 / 最近成交</span>
                <b>{t.currentCopyCount}/{t.maxCopyCount} · {fmtTime(t.lastTradeTime)}</b>
              </div>
              {t.tpSlStats?.sampleCount > 0 && (
                <div className="ct-kpi">
                  <span>实盘止盈 / 止损中位（近{t.tpSlStats.sampleCount}笔）</span>
                  <b>
                    <span className="up">+{t.tpSlStats.tpMedPct}%</span>
                    <span className="muted"> / </span>
                    <span className="down">-{t.tpSlStats.slMedPct}%</span>
                    {t.tpSlStats.slMaxPct != null && <small className="muted"> (最大损-{t.tpSlStats.slMaxPct}%)</small>}
                  </b>
                </div>
              )}
            </div>

            {/* 订单流水 vs 历史平仓战绩切换 */}
            <div className="ct-sub-switch">
              <div className="sd-seg">
                <button
                  type="button"
                  className={`sd-seg-btn usd-seg-btn ${curTab === 'orders' ? 'active' : ''}`}
                  onClick={() => setSubTabs((s) => ({ ...s, [t.id]: 'orders' }))}
                >
                  ⚡ 实时调仓流水 ({t.orders?.length || 0})
                </button>
                <button
                  type="button"
                  className={`sd-seg-btn usd-seg-btn ${curTab === 'history' ? 'active' : ''}`}
                  onClick={() => setSubTabs((s) => ({ ...s, [t.id]: 'history' }))}
                >
                  📊 历史平仓战绩 ({t.posHistory?.length || 0})
                </button>
              </div>
            </div>

            {curTab === 'orders' ? (
              <div className="usd-table-wrap">
                <table className="tbl usd-table">
                  <thead>
                    <tr>
                      <th>时间</th>
                      <th>标的</th>
                      <th>动作</th>
                      <th>杠杆 / 仓位倍数</th>
                      <th>他成交额</th>
                      <th>你投入保证金</th>
                      <th>成交均价</th>
                      <th>已实现盈亏</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(t.orders || []).map((o, idx) => {
                      const plan = computeOrderPlan(profile, { dir: o.dir, avgPrice: o.avgPrice, effLev: o.orderEffLev, baseAsset: o.baseAsset });
                      return (
                        <tr key={o.orderKey || idx} className={o.actionType === 'reduce_close' ? 'ct-tr-reduce' : ''}>
                          <td style={{ whiteSpace: 'nowrap', fontSize: 11.5 }}>{fmtTime(o.time)}</td>
                          <td><b>{o.baseAsset}</b></td>
                          <td>
                            <span className={`ct-act-badge ${o.actionType === 'reduce_close' ? (o.isFullClose ? 'is-close' : 'is-reduce') : (o.dir === '做多' ? 'is-long' : 'is-short')}`}>
                              {o.label}
                            </span>
                          </td>
                          <td style={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                            {o.leverage ? (
                              <span className="ct-lev-pill">
                                {o.leverageExact ? '' : '~'}{o.leverage}x{o.marginMode ? ` ${o.marginMode}` : ''}
                              </span>
                            ) : <span className="muted">—</span>}
                            {o.orderEffLev != null && (
                              <span className="muted" style={{ fontSize: 10.5, marginLeft: 4 }}>
                                实{o.orderEffLev}x
                              </span>
                            )}
                          </td>
                          <td style={{ fontVariantNumeric: 'tabular-nums' }}><b>{fmtUsd(o.notional)}</b></td>
                          <td style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                            {o.actionType === 'open_add' ? (
                              <span style={{ color: 'var(--accent)', fontWeight: 700 }}>
                                ${plan.marginUsd}U <small className="muted">(¥{plan.marginRmb})</small>
                              </span>
                            ) : <span className="muted">同步减/平</span>}
                          </td>
                          <td style={{ fontVariantNumeric: 'tabular-nums' }}>${fmtPx(o.avgPrice)}</td>
                          <td style={{ fontVariantNumeric: 'tabular-nums' }} className={o.pnl > 0 ? 'up' : o.pnl < 0 ? 'down' : 'muted'}>
                            {o.actionType === 'reduce_close' ? `${o.pnl >= 0 ? '+' : ''}${fmtUsd(o.pnl)}` : '—'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="usd-table-wrap">
                <table className="tbl usd-table">
                  <thead>
                    <tr>
                      <th>标的</th>
                      <th>方向</th>
                      <th>杠杆 / 仓位倍数</th>
                      <th>最大仓位</th>
                      <th>开仓 / 平仓价</th>
                      <th>收益率</th>
                      <th>平仓盈亏</th>
                      <th>平仓时间</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(t.posHistory || []).map((p, idx) => (
                      <tr key={p.positionId || idx}>
                        <td><b>{p.baseAsset}</b></td>
                        <td className={p.dir === '做多' ? 'up' : 'down'}><b>{p.dir}</b></td>
                        <td style={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                          {p.leverage ? <span className="ct-lev-pill">{p.leverage}x {p.marginMode}</span> : '—'}
                          {p.effLev != null && <span className="muted" style={{ fontSize: 10.5, marginLeft: 4 }}>实{p.effLev}x</span>}
                        </td>
                        <td style={{ fontVariantNumeric: 'tabular-nums' }}>{fmtUsd(p.notional)}</td>
                        <td style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                          ${fmtPx(p.avgCost)} → ${fmtPx(p.avgClosePrice)}
                        </td>
                        <td style={{ fontVariantNumeric: 'tabular-nums' }} className={(p.roiPct ?? 0) >= 0 ? 'up' : 'down'}>
                          {p.roiPct != null ? `${p.roiPct >= 0 ? '+' : ''}${p.roiPct}%` : '—'}
                        </td>
                        <td style={{ fontVariantNumeric: 'tabular-nums' }} className={p.pnl >= 0 ? 'up' : 'down'}>
                          <b>{p.pnl >= 0 ? '+' : ''}${Math.round(p.pnl).toLocaleString()}</b>
                        </td>
                        <td style={{ whiteSpace: 'nowrap', fontSize: 11.5 }}>{fmtTime(p.closed)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        );
      })}

      {/* 📖 零基础保姆级操作手册（永远留在页面底部，随时打开照做） */}
      <details className="panel ct-manual" open={profile.mode === 'cautious'}>
        <summary className="ct-manual-summary">
          <b>📖 零基础保姆级跟单操作手册（从打开币安到止损离场 · 胆小新手必看）</b>
        </summary>

        <div className="sub-nav-bar" style={{ marginTop: 10, marginBottom: 10 }}>
          <button type="button" className={`sub-nav-btn ${manualTab === 'steps' ? 'active' : ''}`} onClick={() => setManualTab('steps')}>
            📱 币安 App 按钮照做
          </button>
          <button type="button" className={`sub-nav-btn ${manualTab === 'alerts' ? 'active' : ''}`} onClick={() => setManualTab('alerts')}>
            🔔 收到 4 种推送怎么反应
          </button>
          <button type="button" className={`sub-nav-btn ${manualTab === 'roadmap' ? 'active' : ''}`} onClick={() => setManualTab('roadmap')}>
            🪜 1万 → 大资金升级路线
          </button>
        </div>

        {manualTab === 'steps' && (
          <div className="ct-manual-body">
            <div className="ct-m-warn">
              <b>⚠️ 下单前先花 1 分钟准备（只做一次）：</b>
              打开币安 App → 底部 <b>「合约」</b> → 先别用真钱，点右上角 <code>···</code> → <b>「模拟交易」</b> 练 3~5 笔，熟悉下面每个按钮的位置！真钱起步时，只把 <b>¥7,000（约 $1,000 U）</b> 划转到 U 本位合约，剩下 <b>¥3,000</b> 留在现货不动。
            </div>
            <div className="ct-m-grid">
              <div className="ct-m-box">
                <h4>① 怎么找币种 & 调「逐仓 2x」</h4>
                <p>1. 币安 App 点底部 <b>「合约」</b> → 顶部选 <b>「U本位」</b>。</p>
                <p>2. 点左上角币种名（如 BTCUSDT）→ 搜索推送里的标的（如 <b>NVDAUSDT</b>、<b>BTCUSDT</b>），选带「永续」的。</p>
                <p>3. 币种下方有两个小按钮：左边默认可能是「全仓」，<b>一定要点进去改成「逐仓」</b>；右边杠杆改成 <b>「2x」</b>（胆小新手死守 2x）。</p>
                <p className="muted">💡 为什么必须逐仓？逐仓 = 你这单投 $50U，极端暴跌最多也就亏这 $50U，绝不会波及你账户里剩下的 $950U！</p>
              </div>
              <div className="ct-m-box">
                <h4>② 怎么下单（只用市价单，看金额不看币数）</h4>
                <p>1. 下单区把「限价单」点开改成 <b>「市价单」</b>（点一下立刻成交，不用纠结挂单）。</p>
                <p>2. 数量框右侧单位点一下改成 <b>「保证金 (USDT)」</b>（或者看下方「成本」栏，确保「成本」数字等于我们页面算出来的 <b>你投入保证金</b>，比如 `$50 U`）。</p>
                <p>3. 推送写 <b>开多</b> → 点绿色 <b>「买入/开多」</b>；推送写 <b>开空</b> → 点红色 <b>「卖出/开空」</b>。</p>
              </div>
              <div className="ct-m-box">
                <h4>③ 下完单 10 秒内必须做：挂保命止损！</h4>
                <p>1. 下单后屏幕下方「持有仓位」会出现你的单子，点它下面的 <b>「止盈止损」</b> 按钮。</p>
                <p>2. 选 <b>「仓位止盈止损」</b>，止盈先不填（等熬鹰减仓推送），在 <b>「止损」</b> 一栏直接填我们页面/Bark 推送算好的 <b>止损触发价</b>。</p>
                <p>3. 页面下方会直接显示「预计亏损 -XX USDT」，确认在你能接受的范围内（胆小模式一般 ¥100~¥200），点 <b>确认</b> 即可安心锁屏！</p>
              </div>
              <div className="ct-m-box">
                <h4>④ 怎么平仓离场（减仓 / 清仓）</h4>
                <p>1. 收到 <b>「⚠️ 减仓」</b> 推送：点仓位里的 <b>「平仓」</b> → 选「市价」→ 拖动比例条到 <b>50%</b> → 确认平掉一半；然后点「止盈止损」把剩下半仓的止损价改成你的 <b>开仓均价</b>（从此绝对不亏钱）。</p>
                <p>2. 收到 <b>「🚨 清仓」</b> 推送：点仓位里的 <b>「市价全平」</b>，一秒全部落袋。</p>
              </div>
            </div>
          </div>
        )}

        {manualTab === 'alerts' && (
          <div className="ct-manual-body">
            <div className="ct-m-grid">
              <div className="ct-m-box">
                <h4>🟢 收到「开多 / 开空」推送</h4>
                <p>1. 先看推送里的 <b>防追高红线</b>：现价跑偏超过 2% 直接跳过不追，行情天天有，绝不接最后一棒。</p>
                <p>2. 价格合适就按推送算好的 <b>逐仓 {curMode.leverage}x + 保证金金额</b> 进场，10 秒内挂上推送里的 <b>止损价</b>。</p>
                <p>3. <b>同一时间最多只同时拿 1~2 个仓位</b>，手里已有 2 单没平完就先别开第 3 单。</p>
              </div>
              <div className="ct-m-box">
                <h4>🟢 收到「加多 / 加空」推送</h4>
                <p>1. <b>浮盈加仓可以跟 1 次</b>（不超过原仓位大小）；<b>浮亏加仓（扛单摊平）胆小新手一律不跟！</b></p>
                <p>2. 像熬鹰今天早上 SNDK 连买 5 笔，你最多只跟第 1 笔（最多 2 笔），严控总保证金不超过总本金 12%。</p>
              </div>
              <div className="ct-m-box">
                <h4>⚠️ 收到「减多 / 减空 X%」推送</h4>
                <p>1. 立刻打开币安，先 <b>市价平掉 50%</b>（落袋一半利润，心态瞬间稳住）。</p>
                <p>2. 把剩下 50% 的止损价改到 <b>你的开仓均价</b>（保本损），剩下仓位白嫖后面的大行情。</p>
              </div>
              <div className="ct-m-box">
                <h4>🚨 收到「清仓平多 / 清仓平空」推送</h4>
                <p>1. 不管现在是赚是亏，<b>立刻市价全平</b>，绝不幻想“再等它弹一下”。</p>
                <p>2. 熬鹰擅长快进快出抓爆发（比如今晚 NVDA 1 小时赚 19% 立刻全清），清仓信号就是结束信号。</p>
              </div>
            </div>
          </div>
        )}

        {manualTab === 'roadmap' && (
          <div className="ct-manual-body">
            <div className="ct-m-grid">
              <div className="ct-m-box">
                <h4>阶段 0：模拟盘练手（1~2 周 · 0 成本）</h4>
                <p>• 在币安「模拟交易」里跟着推送完整做完 <b>10 笔交易</b>。</p>
                <p>• 达标条件：从开仓、调逐仓 2x、挂止损到平仓，全程不再手忙脚乱按错按钮。</p>
              </div>
              <div className="ct-m-box">
                <h4>阶段 1：¥1,000 ~ ¥10,000 🐣 胆小新手（当前）</h4>
                <p>• 页面选 <b>🐣 胆小新手（逐仓 2x）</b>，单笔保证金 <b>$25~$165 U</b>，单笔止损最多亏 <b>¥100~¥200</b>。</p>
                <p>• 目标不是一夜暴富，而是感受真钱波动下自己能不能<b>严格执行止损、不扛单</b>。</p>
                <p>• 达标条件：连续实盘 1 个月或 20 笔以上，没有爆过仓且心态平稳。</p>
              </div>
              <div className="ct-m-box">
                <h4>阶段 2：¥1万 ~ ¥5万 🐢 稳健进阶</h4>
                <p>• 切到 <b>🐢 稳健进阶（逐仓 3x · 0.5x 跟随）</b>，单笔保证金上限 20%。</p>
                <p>• 建立「抽水纪律」：每赚 <b>+30%</b> 就把利润划回现货账户锁定，合约本金保持恒定。</p>
              </div>
              <div className="ct-m-box">
                <h4>阶段 3：¥5万+ 🦅 熟练大资金</h4>
                <p>• 切到 <b>🦅 熟练大资金（逐仓 3x~4x）</b>，大资金更要防滑点，单笔分 2 次市价进出。</p>
                <p>• 始终牢记熬鹰原话「赚了就提走」：利润落袋才是自己的钱。</p>
              </div>
            </div>
          </div>
        )}
      </details>
    </div>
  );
}
