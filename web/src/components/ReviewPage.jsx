// 收盘复盘 · 明日作战计划（2026-11-10 单页重构，用户「一眼看重点：有选票有操作指南」）：
// 版式 = 竞价验证 → 作战摘要 → verdict → 选票·操作指南卡（价位/止损/仓位/竞价情景全展开）→ 动态预案 → 深度复盘（折叠）
// 取消三 tab 分页；「如果…就…」不再常驻——按竞价实况自动触发，未触发的折叠进「全部预案规则」。
import { useEffect, useState } from 'react';
import { fmtPrice, fmtPct, pctCls, fmtAmount } from '../lib/format.js';
import { api, CLOUD } from '../lib/api.js';
import { useFlash } from '../lib/useFlash.js';
import FutuPosBrief from './FutuPosBrief.jsx';

const LEVEL_META = {
  hot: { label: '重仓出击', cls: 'lab-hot', border: 'var(--up)' },
  warm: { label: '轻仓试错', cls: 'lab-warm', border: 'var(--warn)' },
  cool: { label: '只看低吸', cls: 'lab-cool', border: '#58a6ff' },
  freeze: { label: '空仓观望', cls: 'lab-freeze', border: 'var(--down)' },
};
const POS_BY_ACTION = { '重仓出击': '总仓 ≤8 成', '轻仓试错': '总仓 ≤5 成', '只看低吸': '总仓 ≤2 成', '空仓观望': '总仓 0 · 观望' };

// 盘中纪律状态（与提醒中心口径一致）
const DISC_LIVE_LABEL = { armed: '布防中', triggered: '已触发', na: '需录入', cleared: '已解除', off: '休市' };
const fmtDiscTime = (ts) => new Date(ts).toLocaleTimeString('zh-CN', { hour12: false, timeZone: 'Asia/Shanghai' });

// 盘前「如果…就…」→ 盘中实时判定 → 收盘执行回看，形成闭环。
// 数据全部来自 /api/discipline 真实状态，无记录时如实标注，不伪造命中。
function DisciplineRecap() {
  const [disc, setDisc] = useState(null);
  useEffect(() => {
    let alive = true;
    const load = async () => {
      try { const d = await api('discipline'); if (alive && d && d.rules) setDisc(d); } catch { /* 静默降级，不影响复盘 */ }
    };
    load();
    const t = setInterval(load, 30000);
    return () => { alive = false; clearInterval(t); };
  }, []);
  if (!disc) return null;

  const rules = disc.rules || [];
  const log = disc.log || [];
  const hit = rules.filter((r) => r.live === 'triggered').length;
  const na = rules.filter((r) => r.live === 'na').length;

  return (
    <div className="tp-disc-recap">
      <div className="k" style={{ fontSize: 12, marginBottom: 6 }}>
        🛡 盘中纪律执行回看<span className="page-tag">盘前预案 → 盘中实时命中 → 盘后复盘</span>
      </div>
      <div className="tp-disc-sum">
        预案已由纪律引擎在盘中逐轮实时判定，命中即响铃 / 弹窗 / 手机推送，不必盯屏硬记。
        今日 <b>{hit}</b> 条命中 · <b>{log.length}</b> 次触发记录{na > 0 ? ` · ${na} 条待录入交易才生效` : ''}
      </div>
      <div className="tp-disc-chips">
        {rules.map((r) => (
          <span className={`tp-disc-chip ${r.live || 'armed'}`} key={r.id} title={`${r.trigger} → ${r.action}`}>
            <i className={`disc-badge ${r.live || 'armed'}`}>{DISC_LIVE_LABEL[r.live] || r.live}</i>
            {r.trigger}
          </span>
        ))}
      </div>
      {log.length > 0 && (
        <div className="tp-disc-log">
          <div className="k" style={{ fontSize: 11, color: 'var(--muted)', margin: '6px 0 3px' }}>最近触发</div>
          {log.slice(0, 3).map((a) => (
            <div className="tp-disc-log-row" key={a.id}>
              <span className="tp-disc-time">{fmtDiscTime(a.ts)}</span>
              <span>{(a.title || '').replace(/^纪律触发：/, '')}</span>
            </div>
          ))}
        </div>
      )}
      {na > 0 && (
        <div className="hint" style={{ marginTop: 6 }}>
          有 {na} 条规则依赖真实成交数据：点右上角 🔔 →「纪律」录入今日交易后即会自动判定，未录入前保持「需录入」，不猜。
        </div>
      )}
    </div>
  );
}

// 明日作战核心面板（摘要条 + verdict + 方向 + 选票·操作指南 + 动态预案）
function TomorrowPlan({ plan, plans = [], tick, onOpenStock }) {
  const planByCode = new Map(plans.map((p) => [p.code, p]));
  const [dirHide, setDirHide] = useState({ 观察: true, 回避: true }); // 做多默认展开，观察/回避默认折叠（state 驱动，轮询不重置）
  if (!plan?.verdict) return null;
  const v = plan.verdict;
  const meta = LEVEL_META[v.level] || LEVEL_META.cool;
  const d = plan.directions || {};
  const targets = plan.targets || [];
  const contingency = plan.contingency || [];
  const risk = plan.risk || [];
  const totalPos = POS_BY_ACTION[v.action] || '按档位纪律';
  const goDirs = (d.go || []).slice(0, 2);

  // 动态预案：竞价/盘中实况触发（只在交易时段评估；收盘后全部折叠展示）
  const livePhase = tick?.phase === 'open' || tick?.phase === 'auction_end';
  const fired = [];
  if (livePhase) {
    for (const t of targets) {
      const p = planByCode.get(t.code);
      if (p && p.pct > 0 && (p.volRatio ?? 99) < 3) {
        fired.push({ trigger: `${t.name} 竞价高开 ${p.pct}% 但量比 ${p.volRatio ?? '—'} < 3`, action: '不参与，观察至 9:40', why: '高开无量=虚假强势' });
      }
    }
    const goPcts = targets.map((t) => planByCode.get(t.code)?.pct).filter(Number.isFinite);
    if (goPcts.length >= 2 && goPcts.every((g) => g < -2)) {
      fired.push({ trigger: `主线集体低开（${goPcts.map((g) => g + '%').join('/')}）`, action: '放弃该方向，不抄底', why: '主线低开=资金撤离，低吸接飞刀' });
    }
    if (tick?.zhaRate != null && tick.zhaRate > 0.35) {
      fired.push({ trigger: `盘中炸板率 ${Math.round(tick.zhaRate * 100)}% 已破 35%`, action: '全面降仓，只卖不买', why: '退潮盘中实时信号' });
    } else if (tick?.dtCount != null && tick?.ztCount != null && tick.dtCount > tick.ztCount && tick.ztCount > 5) {
      fired.push({ trigger: '跌停家数反超涨停', action: '全面降仓，只卖不买', why: '亏钱效应失控' });
    }
  }

  return (
    <div className="panel tp-panel" style={{ borderColor: meta.border }}>
      <h3>明日作战 · 核心结论<span className="page-tag">情绪周期 × 龙头分层 × 题材生命周期</span></h3>

      {/* 作战摘要条 */}
      <div className="cards" style={{ marginBottom: 10 }}>
        <div className="card" style={{ borderColor: meta.border }}>
          <div className="k">明日主攻</div>
          <div className="v" style={{ fontSize: 16, fontWeight: 800 }}>
            {goDirs.length ? goDirs.map((g) => g.direction).join(' + ') : '观察为主'}
          </div>
          <div className="note">{(d.go || []).length ? `共 ${(d.go || []).length} 个做多方向` : '方向信号不足'}</div>
        </div>
        <div className="card" style={{ borderColor: targets[0] ? 'var(--up)' : 'var(--border)' }}>
          <div className="k">首要标的</div>
          <div className="v" style={{ fontSize: 16, fontWeight: 800 }}>
            {targets[0] ? <span className="name-link" onClick={() => onOpenStock(targets[0].code, targets[0].name)}>{targets[0].name}</span> : '—'}
          </div>
          <div className="note">{targets[0] ? `${targets[0].role} · ${targets[0].lianban}板` : '无'}</div>
        </div>
        <div className="card">
          <div className="k">总仓位</div>
          <div className="v" style={{ fontSize: 16, fontWeight: 800 }}>{totalPos}</div>
          <div className="note">{v.action} · 单票 ≤3 成</div>
        </div>
      </div>

      {/* verdict：大字 + 核心理由（仅此一处，不再重复） */}
      <div className="tp-verdict">
        <span className={`v label ${meta.cls}`} style={{ fontSize: 22 }}>{v.action}</span>
        <span className="tp-reasons-inline">
          {(v.reasons || []).map((r, i) => <em key={i}>{r}</em>)}
        </span>
      </div>

      {/* 方向：独立卡片，做多默认展开、观察/回避默认折叠（2026-11-10 用户：单独卡片可折叠） */}
      {(() => {
        const grp = [
          { key: '做多', cls: 'lb-green', items: (d.go || []).map((g) => ({ k: g.direction, label: g.direction, b: g.score, title: (g.reasons || []).join(' · ') })) },
          { key: '观察', cls: '', items: (d.watch || []).map((w) => ({ k: w.direction, label: w.direction, b: w.score })) },
          { key: '回避', cls: 'lb-high', items: (d.avoid || []).map((a) => ({ k: a.industry, label: a.industry, title: a.why })) },
        ].filter((x) => x.items.length > 0);
        if (!grp.length) return <div className="hint" style={{ marginBottom: 8 }}>方向信号不足，以观察为主</div>;
        return grp.map((x) => (
          <div key={x.key} style={{ borderBottom: '1px solid var(--border)', paddingBottom: 4, marginBottom: 4 }}>
            <div style={{ cursor: 'pointer', fontSize: 12 }} onClick={() => setDirHide((h) => ({ ...h, [x.key]: !h[x.key] }))}>
              <em className={`lb ${x.cls}`}>{x.key}</em>
              <span className="muted" style={{ fontSize: 11, marginLeft: 4 }}>{x.items.length} 个{dirHide[x.key] && x.items.length > 0 ? ' · ' + x.items.slice(0, 3).map((it) => it.label).join('/') : ''}</span>
              <span className="muted" style={{ float: 'right' }}>{dirHide[x.key] ? '▸ 展开' : '▾ 收起'}</span>
            </div>
            {!dirHide[x.key] && (
              <div className="tp-dir" style={{ marginTop: 4 }}>
                {x.items.map((it) => (
                  <span className={x.chip} key={it.k} title={it.title || ''}>{it.label}<b>{it.b}</b></span>
                ))}
              </div>
            )}
          </div>
        ));
      })()}
      {/* 选票 · 操作指南（全展开：价位/止损/仓位/竞价情景） */}
      {targets.length > 0 && (
        <div className="tp-targets">
          <div className="k" style={{ fontSize: 12, marginBottom: 6 }}>选票 · 操作指南（龙头分层 · 点名看详情 · 竞价情景照表执行）</div>
          {targets.slice(0, 4).map((t) => {
            const p = planByCode.get(t.code);
            return (
              <div className="tp-target" key={t.code} title={t.why}>
                <div className="tp-target-head">
                  <span className={`lb ${t.role.includes('卡位') ? 'lb-high' : ''}`}>{t.role}</span>
                  <span className="name-link" onClick={() => onOpenStock(t.code, t.name)}>
                    <b style={{ fontSize: 19, fontWeight: 800, letterSpacing: 0.3 }}>{t.name}</b><small style={{ fontSize: 12, marginLeft: 5, opacity: 0.7 }}>{t.code}</small>
                  </span>
                  <span className="tp-target-meta">{t.lianban}板{t.quality != null ? ` · 质量分 ${t.quality}` : ''}{t.industry ? ` · ${t.industry}` : ''}{t.auctionVolPct != null ? ` · 竞价量 ${t.auctionVolPct}%` : p?.volRatio != null ? ` · 量比 ${p.volRatio}` : p?.volTimes != null ? ` · 量能 ${p.volTimes}倍` : ''}</span>
                </div>
                <div className="tp-target-brief">操作：{t.brief || (t.nextDay && t.nextDay.text) || '竞价承接强可参与'}</div>
                {p && (
                  <>
                    <div style={{ display: 'flex', gap: 12, marginTop: 6, fontSize: 11, flexWrap: 'wrap' }}>
                      <span className="muted">现价 <b style={{ color: 'var(--up)' }}>{p.price ?? '—'}</b>{p.pct != null ? ` (${p.pct >= 0 ? '+' : ''}${p.pct}%)` : ''}</span>
                      <span className="muted">止损 <b style={{ color: 'var(--down)' }}>{(p.stop || '').split('；').slice(-1)[0] || '—'}</b></span>
                      <span className="muted">目标 <b>{(p.target || '').split('；')[0] || '—'}</b></span>
                      <span className="muted">{p.position}</span>
                    </div>
                    {livePhase && p.pct != null && p.pct > 0 && (p.volRatio ?? 99) < 3 && (
                      <div className="hint warm-hint" style={{ fontSize: 11, marginTop: 4, fontWeight: 600 }}>⚠ 竞价高开但量比 {p.volRatio} &lt; 3 → 本票今日不参与，观察至 9:40</div>
                    )}
                    {p.scenarios && p.scenarios.length > 0 && (
                      <table className="tbl compact" style={{ marginTop: 6 }}>
                        <tbody>
                          {p.scenarios.map((sc, i) => (
                            <tr key={i}>
                              <td className="plan-cond" style={{ maxWidth: 200 }}>{sc.cond}</td>
                              <td className="plan-action">{sc.action}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </>
                )}
              </div>
            );
          })}
          {targets.length > 4 && <div className="hint">另有 {targets.length - 4} 只备选（同规则）</div>}
        </div>
      )}

      {/* 动态预案：触发的亮出来；全部规则折叠 */}
      {(contingency.length > 0 || risk.length > 0) && (
        <div className="tp-if">
          {fired.length > 0 && (
            <div style={{ marginBottom: 8 }}>
              <div className="k" style={{ fontSize: 12, color: 'var(--down)', marginBottom: 4 }}>⚠ 竞价/盘中实况触发（命中即执行）：</div>
              {fired.map((c, i) => (
                <div className="tp-if-row" key={'f' + i} style={{ background: 'rgba(248,81,73,.08)', borderRadius: 6, padding: '4px 8px' }}>
                  <span className="tp-if-cond">{c.trigger}</span>
                  <span className="tp-if-arrow">→</span>
                  <span className="tp-if-act">{c.action}</span>
                </div>
              ))}
            </div>
          )}
          <details style={{ marginTop: 4 }}>
            <summary style={{ cursor: 'pointer', fontSize: 12, color: 'var(--muted)' }}>全部预案规则（{contingency.length + risk.length} 条 · {livePhase ? '竞价/盘中实况触发时亮出' : '明日 9:25 竞价后自动评估触发'}）</summary>
            {contingency.map((c, i) => (
              <div className="tp-if-row" key={'c' + i}>
                <span className="tp-if-cond">{c.trigger}</span>
                <span className="tp-if-arrow">→</span>
                <span className="tp-if-act">{c.action}</span>
              </div>
            ))}
            <div className="tp-if-rule">铁律：{risk.join(' · ')}</div>
          </details>
        </div>
      )}
    </div>
  );
}


// 题材生命周期五阶段流水线元数据：图标 / 操作指令 / 一句策略 / 配色
const STAGE_META = [
  { key: '启动', icon: '🚀', act: '试', desc: '小仓试错新方向', cls: 'tl-start' },
  { key: '发酵', icon: '🌱', act: '做', desc: '主战场：打龙头与跟风', cls: 'tl-go' },
  { key: '高潮', icon: '🔥', act: '持', desc: '持有为主，不追高', cls: 'tl-hot' },
  { key: '分歧', icon: '⚠️', act: '避', desc: '避高，只做弱转强', cls: 'tl-div' },
  { key: '退潮', icon: '❄️', act: '躲', desc: '方向走完，不抄底', cls: 'tl-fade' },
];

export default function ReviewPage({ tick, watch, onOpenStock, onOpenPage }) {
  const [showStrategy, setShowStrategy] = useState(false);
  const [verify, setVerify] = useState(null); // 昨日复盘标的 · 今日竞价验证(✓/✗)
  const [review, setReview] = useState(null);
  const [plans, setPlans] = useState([]);
  const [dates, setDates] = useState([]);
  const [viewDate, setViewDate] = useState('');
  const [planMode, setPlanMode] = useState('auto'); // auto=系统推荐 manual=自选票
  const [picked, setPicked] = useState([]);
  const [manual, setManual] = useState('');
  const flash = useFlash(review?.generatedAt, 60000);

  useEffect(() => {
    api('reviewDates').then((d) => Array.isArray(d) && setDates(d)).catch(() => {});
    fetch('/api/user').then((r) => r.json()).then((u) => Array.isArray(u.picks) && u.picks.length && setPicked(u.picks)).catch(() => {});
  }, []);

  useEffect(() => {
    const load = () => api('review/verify').then((d) => d && setVerify(d)).catch(() => {});
    load();
    const t = setInterval(load, 120_000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    const load = async () => {
      try {
        const url = viewDate ? 'review/bydate?date=' + viewDate : 'review';
        const d = await api(url);
        if (d && d.emotion) setReview(d);
      } catch { /* 保留旧 */ }
    };
    load();
    if (viewDate) return; // 历史存档不轮询
    const t = setInterval(load, 120_000);
    return () => clearInterval(t);
  }, [viewDate]);

  const codes = picked.join(',');
  useEffect(() => {
    if (picked.length) fetch('/api/user', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ picks: picked }) }).catch(() => {});
  }, [codes]);
  useEffect(() => {
    const load = () => {
      if (planMode === 'manual' && !codes) { setPlans([]); return; }
      const url = planMode === 'manual' ? 'plan?codes=' + codes : 'plan';
      api(url).then((d) => d && Array.isArray(d.plans) && setPlans(d.plans)).catch(() => {});
    };
    load();
    if (CLOUD) return;
    const t = setInterval(load, 30_000);
    return () => clearInterval(t);
  }, [planMode, codes]);

  const removePick = (code) => {
    setPicked((ps) => ps.filter((x) => x !== code));
  };
  const addPick = (code) => {
    if (!/^\d{6}$/.test(code) || picked.includes(code) || picked.length >= 3) return;
    setPicked([...picked, code]);
  };

  const em = review?.emotion;
  const mk = review?.market;

  return (
    <div className="page">
      <h2 className="page-title">
        收盘复盘 · 明日作战计划
        <span className={`page-tag ${flash}`}>{review ? `交易日 ${review.date}` : '生成中…'}</span>
        <span className="page-tag">每交易日 15:05 自动落盘</span>
        {dates.length > 0 && (
          <select className="date-select" value={viewDate} onChange={(e) => setViewDate(e.target.value)}>
            <option value="">最新（实时生成）</option>
            {dates.map((d) => <option key={d} value={d}>存档 {d.slice(4, 6)}/{d.slice(6, 8)}</option>)}
          </select>
        )}
      </h2>

      {/* 机构多空简报（期指前20席位：主力在A股加/减仓、大盘还是小盘） */}
      <FutuPosBrief />

      {/* ① 今日复盘 · 明日竞价验证（前瞻：晚上为明天准备，条件预置） */}
      {verify && verify.forward && verify.forward.targets.length > 0 && (
        <div className="panel" style={{ marginBottom: 12, borderColor: 'var(--up)' }}>
          <h3>📋 今日预案 · 明日竞价验证<span className="page-tag">{verify.forward.reviewDay} 复盘 → {verify.forward.day} 竞价 · 待验证 {verify.forward.targets.length} 只</span></h3>
          <div className="hint" style={{ marginBottom: 6 }}>
            <b>这是为明天准备的</b>：用今天({verify.forward.reviewDay})收盘复盘选出的标的，明天({verify.forward.day}) 9:25 竞价定稿后自动按条件打 ✓/✗。
          </div>
          <div>
            {verify.forward.targets.map((t) => (
              <div key={t.code} style={{ display: 'flex', alignItems: 'baseline', gap: 8, padding: '6px 0', borderBottom: '1px solid var(--border)' }}>
                <span style={{ fontSize: 18, fontWeight: 800, color: 'var(--muted)', width: 20 }}>○</span>
                <b style={{ fontSize: 19, fontWeight: 800, cursor: 'pointer' }} onClick={() => onOpenStock(t.code, t.name)}>{t.name}</b>
                <small style={{ opacity: 0.7 }}>{t.code}</small>
                {t.role && <em className="lb lb-warn" style={{ fontSize: 10 }}>{t.role}</em>}
                {t.lianban ? <span className="muted" style={{ fontSize: 12 }}>{t.lianban}板</span> : null}
                <span style={{ fontSize: 12, marginLeft: 'auto', textAlign: 'right', color: 'var(--muted)' }}>{t.condition}</span>
              </div>
            ))}
          </div>
          <div className="hint">{verify.forward.note}{verify.forward.verdict ? ` · 今日复盘结论：${verify.forward.verdict}` : ''}</div>
        </div>
      )}

      {/* ② 昨日复盘 · 今日竞价验证（回顾：记分卡，告诉你昨天的判断对不对） */}
      {verify && verify.targets.length > 0 && (
        <div className="panel" style={{ marginBottom: 12, borderColor: 'var(--accent)' }}>
          <h3>📋 昨日预案 · 今日竞价验证<span className="page-tag">{verify.reviewDay} 复盘 → {verify.day} 竞价 · ✓可上 {verify.okCount}/{verify.targets.length}</span></h3>
          <div className="hint" style={{ marginBottom: 6 }}>
            <b>这是回顾记分卡</b>：昨天({verify.reviewDay})的预案，用今天({verify.day})已发生的竞价验证对错。
          </div>
          <div>
            {verify.targets.map((t) => (
              <div key={t.code} style={{ display: 'flex', alignItems: 'baseline', gap: 8, padding: '6px 0', borderBottom: '1px solid var(--border)', opacity: t.ok ? 1 : 0.55 }}>
                <span style={{ fontSize: 18, fontWeight: 800, color: t.ok ? 'var(--up)' : 'var(--down)', width: 20 }}>{t.ok ? '✓' : '✗'}</span>
                <b style={{ fontSize: 19, fontWeight: 800, textDecoration: t.ok ? 'none' : 'line-through', cursor: 'pointer' }} onClick={() => onOpenStock(t.code, t.name)}>{t.name}</b>
                <small style={{ opacity: 0.7 }}>{t.code}</small>
                {t.role && <em className="lb lb-warn" style={{ fontSize: 10 }}>{t.role}</em>}
                <span className="muted" style={{ fontSize: 12 }}>
                  {t.gap != null ? `今日 ${t.gap > 0 ? '+' : ''}${(+t.gap).toFixed(1)}%` : '—'}
                  {t.volRatio != null ? ` · ${t.dataSrc === 'auction' ? '量强度' : '量比'}${(+t.volRatio).toFixed(2)}${t.dataSrc === 'auction' ? '%' : '倍'}` : ''}
                  {t.amountYi != null ? ` · ${t.amountYi}亿` : ''}
                  {t.dataSrc === 'auction' && <small style={{ opacity: 0.65 }}> · 9:25竞价定稿</small>}
                  {t.dataSrc === 'daily' && <small style={{ opacity: 0.65 }}> · 开盘缺口口径</small>}
                  {t.dataSrc === 'realtime' && <small style={{ opacity: 0.65 }}> · 竞价实况</small>}
                </span>
                <span style={{ fontSize: 12, marginLeft: 'auto', textAlign: 'right' }}>{t.reason}</span>
              </div>
            ))}
          </div>
          <div className="hint">{verify.note}</div>
        </div>
      )}

      {review && (
        <>
          {/* ② 大盘四卡（情绪/评分/涨停跌停/成交额，只此一处） */}
          <div className="cards">
            <div className="card">
              <div className="k">情绪周期定位</div>
              <div className="v label lab-warm">{em?.cycleStage || '-'}</div>
              <div className="note">{em?.cycleDesc}</div>
            </div>
            <div className="card">
              <div className="k">开仓评分</div>
              <div className="v">{em?.env?.total ?? '-'}</div>
              <div className="note">{em?.env?.label} · {em?.env?.advice?.slice(0, 22) || ''}</div>
            </div>
            <div className="card"><div className="k">涨停 / 跌停</div><div className="v"><span className="up">{em?.ztCount}</span> / <span className="down">{em?.dtCount}</span></div><div className="note">炸板 {em?.zbCount} · 炸板率 {em?.zhaRate != null ? (em.zhaRate * 100).toFixed(0) + '%' : '-'}</div></div>
            <div className="card"><div className="k">最高连板</div><div className="v">{em?.maxLianban}<small>板</small></div><div className="note">昨日溢价 {em?.premium ? (em.premium.avg > 0 ? '+' : '') + em.premium.avg + '%' : '-'}</div></div>
            <div className="card"><div className="k">两市成交额</div><div className="v">{fmtAmount(mk?.amount2m)}</div><div className="note">{mk?.amountDeltaPct != null ? `环比 ${mk.amountDeltaPct > 0 ? '+' : ''}${mk.amountDeltaPct.toFixed(1)}%` : ''}</div></div>
          </div>

          {/* ③ 明日作战核心（原明日应对 + 选票·操作指南合并，无 tab） */}
          <TomorrowPlan plan={review.tomorrowPlan} plans={plans} tick={tick} onOpenStock={onOpenStock} />

          {/* ④ 深度复盘（全部折叠） */}
          <details className="panel" style={{ marginBottom: 12 }}>
            <summary style={{ cursor: 'pointer', fontSize: 14, fontWeight: 700 }}>🔬 深度复盘（题材生命周期 / 炸板归因 / 主线推演 / 明日关注）</summary>
            <div style={{ marginTop: 10 }}>
          {/* E1 深度复盘：题材生命周期（五阶段流水线 · 非表格） */}
          <div className="panel">
            <h3>题材生命周期<span className="page-tag">逐题材判定 · 不是全市场一个阶段</span></h3>
            {(() => {
              const lifecycle = review.deep?.lifecycle || [];
              const byPhase = (key) => lifecycle
                .filter((lc) => lc.phase === key)
                .sort((a, b) => b.ztCount - a.ztCount || b.maxLianban - a.maxLianban);
              return (
                <div className="tl-stages">
                  {STAGE_META.map((sm) => {
                    const items = byPhase(sm.key);
                    return (
                      <div className={`tl-stage ${sm.cls}`} key={sm.key}>
                        <div className="tl-stage-head">
                          <span className="tl-stage-icon">{sm.icon}</span>
                          <b>{sm.key}</b>
                          <span className={`tl-stage-act ${sm.cls}`}>{sm.act}</span>
                          <span className="muted tl-stage-desc">{sm.desc}</span>
                          <span className="tl-stage-count">{items.length} 个</span>
                        </div>
                        <div className="tl-chips">
                          {items.slice(0, 6).map((lc) => (
                            <span
                              className="tl-chip"
                              key={lc.industry}
                              title={`${lc.note}${lc.zhaCount ? ` · 炸板 ${lc.zhaCount} 只` : ''}${lc.top ? ` · 龙头 ${lc.top}` : ''}${lc.broken ? ` · 断板 ${lc.broken} 只` : ''}`}
                            >
                              {lc.industry}<b>{lc.ztCount > 0 ? `${lc.ztCount} 家 · ${lc.maxLianban} 板` : '今日无涨停'}</b>
                            </span>
                          ))}
                          {items.length === 0 && <span className="muted">无题材在此阶段</span>}
                          {items.length > 6 && <span className="muted">+{items.length - 6}</span>}
                        </div>
                      </div>
                    );
                  })}
                </div>
              );
            })()}
            <div className="hint" style={{ marginTop: 8 }}>
              一条流水线看清全天题材位置：只做「发酵/高潮」方向的龙头；「启动」小仓试错；「分歧」避高、只做弱转强；「退潮」不碰（断板=回避而非抄底）。悬停 chip 看判定依据与龙头。
            </div>
          </div>

          {/* E1 深度复盘：炸板归因 */}
          <div className="panel">
            <h3>炸板归因（{review.emotion?.zbCount ?? 0} 只炸板 · 分清龙头分歧还是方向退潮）</h3>
            <table className="tbl compact">
              <thead><tr><th>归因</th><th>只数</th><th>说明</th><th>个股</th></tr></thead>
              <tbody>
                {Object.entries(review.deep?.zhaAttr || {}).map(([k, b]) => (
                  <tr key={k} className={b.count === 0 ? 'zero-row' : ''}>
                    <td className="name">{b.label}</td>
                    <td className={b.count > 0 ? 'warn bold' : 'muted'}>{b.count}</td>
                    <td className="muted reasons-cell">{b.desc}</td>
                    <td className="reasons-cell">
                      {b.stocks.length === 0 ? <span className="muted">-</span> : b.stocks.slice(0, 6).map((s, i) => (
                        <span key={s.code}>
                          {i > 0 && <span className="muted"> · </span>}
                          <span className="name-link" onClick={() => onOpenStock(s.code, s.name)}>{s.name}</span>
                          <span className="muted">{s.lianban ? `${s.lianban}板` : '首板'}/开{s.zhaCount}次</span>
                        </span>
                      ))}
                      {b.count > 6 && <span className="muted"> …另 {b.count - 6} 只</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* 明日主线推演 */}
          <div className="panel">
            <h3>明日主线推演<span className="page-tag">连板梯队 × 舆论词频 × 板块涨幅 × 生命周期</span></h3>
            {(() => {
              const themeMap = new Map((review.themes || []).map((t) => [t.industry, t]));
              const lcMap = new Map((review.deep?.lifecycle || []).map((l) => [l.industry, l]));
              const mainlines = (review.deep?.forecast?.mainlines || []).map((m) => {
                const th = themeMap.get(m.direction);
                const lc = lcMap.get(m.direction);
                const stocks = (th?.stocks || []).slice().sort((a, b) => (b.lianban || 1) - (a.lianban || 1));
                return {
                  ...m,
                  count: th?.count ?? 0,
                  maxLianban: lc?.maxLianban ?? (stocks[0]?.lianban || 0),
                  phase: lc?.phase ?? null,
                  zhaCount: lc?.zhaCount ?? 0,
                  leader: stocks[0] ? { code: stocks[0].code, name: stocks[0].name, lianban: stocks[0].lianban || 1, sealFund: stocks[0].sealFund || null } : null,
                  second: stocks[1] ? { code: stocks[1].code, name: stocks[1].name, lianban: stocks[1].lianban || 1, sealFund: stocks[1].sealFund || null } : null,
                };
              });
              if (mainlines.length === 0) return <div className="empty">今日无 2 板以上梯队，明日以观察为主</div>;
              return (
                <div className="ml-list">
                  {mainlines.map((m, i) => (
                    <div className={`ml-item ${i === 0 ? 'ml-top' : ''}`} key={m.direction}>
                      <div className="ml-head">
                        <span className="ml-rank">{i === 0 ? '🥇' : i === 1 ? '🥈' : '🥉'}</span>
                        <b>{m.direction}</b>
                        <span className={`ml-score ${m.score > 0 ? 'up' : 'down'}`}>{m.score} 分</span>
                        <span className="ml-meta">{m.count} 家涨停 · 最高 {m.maxLianban} 板{m.zhaCount > 0 ? ` · 炸板 ${m.zhaCount}` : ''}</span>
                        {m.phase && <span className={`lb ${m.phase === '高潮' ? 'lb-high' : m.phase === '分歧' ? 'lb-warn' : m.phase === '发酵' ? 'lb-green' : m.phase === '退潮' ? 'lb-cool' : ''}`}>{m.phase}</span>}
                      </div>
                      <div className="ml-leaders">
                        {m.leader ? (
                          <span className="ml-leader">
                            龙头 <span className="name-link" onClick={() => onOpenStock(m.leader.code, m.leader.name)}>{m.leader.name}</span>
                            <b>{m.leader.lianban} 板</b>
                            {m.leader.sealFund ? <small> · 封单 {(m.leader.sealFund / 1e8).toFixed(2)} 亿</small> : null}
                          </span>
                        ) : <span className="muted">龙头：无</span>}
                        {m.second ? (
                          <span className="ml-second">
                            龙二 <span className="name-link" onClick={() => onOpenStock(m.second.code, m.second.name)}>{m.second.name}</span>
                            <b>{m.second.lianban} 板</b>
                          </span>
                        ) : <span className="muted">龙二：无</span>}
                      </div>
                      <div className="ml-reasons">{m.reasons.join(' · ')}</div>
                    </div>
                  ))}
                </div>
              );
            })()}
            {(review.deep?.forecast?.watchOnly || []).length > 0 && (
              <div className="fc-watch" style={{ marginTop: 10 }}>
                <span className="k" style={{ fontSize: 12 }}>仅观察（有舆论/涨幅但无涨停接力，不动手）：</span>
                {review.deep.forecast.watchOnly.map((m) => (
                  <span className="dir-tag" key={m.direction} title={m.reasons.join(' · ')}>
                    {m.direction} <b>{m.score}</b>
                  </span>
                ))}
              </div>
            )}
            {(review.deep?.forecast?.reboundCandidates || []).length > 0 && (
              <div className="fc-rebound" style={{ marginTop: 10, padding: '8px 10px', borderRadius: 8, background: 'rgba(224,135,58,0.08)', border: '1px solid rgba(224,135,58,0.3)' }}>
                <div className="k" style={{ fontSize: 12, color: '#e0873a', marginBottom: 6 }}>🔄 反包候选（持续活跃后今日缩量回踩，博弈明日反包）：</div>
                <div className="rebound-list">
                  {review.deep.forecast.reboundCandidates.map((m) => (
                    <div className="rebound-item" key={m.direction} title={m.reasons?.join(' · ')}>
                      <b>{m.direction}</b>
                      <span className="muted"> 今日 {m.todayPct}%</span>
                      <span className={`lb ${m.volShrink === true ? 'lb-green' : m.volShrink === false ? 'lb-warn' : 'lb-cool'}`}>
                        {m.volShrink === true ? '缩量回踩' : m.volShrink === false ? '量未缩' : '量未知'}
                      </span>
                      <span className="muted" style={{ fontSize: 11 }}>· 连涨 {m.risingDays} 天</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
            <div className="hint" style={{ marginTop: 8 }}>{review.deep?.forecast?.note}</div>
          </div>

          <div className="panel">
            <h3>明日关注（扫描器 Top6 × 3 策略）</h3>
            <table className="tbl compact">
              <thead><tr><th>来源</th><th>名称</th><th>涨幅</th><th>评分</th><th>命中点</th></tr></thead>
              <tbody>
                {[
                  ...(review.watchTomorrow?.fangliang || []).map((s) => ({ ...s, src: '放量' })),
                  ...(review.watchTomorrow?.huita || []).map((s) => ({ ...s, src: '回踩' })),
                  ...(review.watchTomorrow?.maClimb || []).map((s) => ({ ...s, src: '均线小阳' })),
                  ...(review.watchTomorrow?.reflow || []).map((s) => ({ ...s, src: '回流' })),
                ].map((s) => (
                  <tr key={s.src + s.code}>
                    <td><span className="lb">{s.src}</span></td>
                    <td className="name"><span className="name-link" onClick={() => onOpenStock(s.code, s.name)}>{s.name}<small>{s.code}</small></span></td>
                    <td className={pctCls(s.pct)}>{fmtPct(s.pct)}</td>
                    <td>{s.score}</td>
                    <td className="muted reasons-cell">{(s.reasons || []).slice(0, 2).join(' · ')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="panel">
            <DisciplineRecap />
          </div>
            </div>
          </details>

          {/* ⑤ 选票补充：从自选挑 ≤3 只生成作战卡（可选） */}
          <details className="panel" style={{ marginBottom: 12 }}>
            <summary style={{ cursor: 'pointer', fontSize: 13, color: 'var(--muted)' }}>⚔️ 自选作战卡（从自选挑 ≤3 只 · 竞价情景 + 检查点 + 止损止盈）</summary>
            <div className="plan-picker" style={{ marginTop: 10 }}>
              {(watch || []).map((w) => (
                <button key={w.code} className={`mini ${picked.includes(w.code) ? 'active-mini' : ''}`} onClick={() => picked.includes(w.code) ? removePick(w.code) : addPick(w.code)}>
                  {w.name}
                </button>
              ))}
              <input placeholder="或输代码加入" value={manual} onChange={(e) => setManual(e.target.value)} style={{ width: 130 }} />
              <button className="mini" onClick={() => { addPick(manual.trim()); setManual(''); }}>加入</button>
              <span className="muted" style={{ fontSize: 12 }}>
                已选 {picked.length}/3：{picked.length ? picked.join(', ') : '无'}
                {picked.length >= 3 ? ' · 已满，专注才有纪律' : ''}
              </span>
            </div>
            <div className="row2" style={{ marginTop: 10 }}>
              {plans.filter((p) => planMode === 'manual' || true).map((p) => <PlanCard key={p.code} plan={p} onOpenStock={onOpenStock} />)}
              {plans.length === 0 && (
                <div className="empty">
                  系统推荐生成中…（来源：空间板龙头 / 回流预期 / 底部放量 / 缩量回踩 / 沿着均线小阳，自动去重取 3 只）
                </div>
              )}
            </div>
            <div className="hint" style={{ margin: '6px 0 10px', fontSize: 10 }}>
              情绪【{review?.emotion?.cycleStage || '…'}】阶段：主线题材的低位首板是确定性较高的套利板；龙头适合低吸/锁仓，跟风只做弱转强。
            </div>
          </details>
        </>
      )}
    </div>
  );
}

// 交易计划卡片（自选作战卡用，保留原版式）
function PlanCard({ plan, onOpenStock }) {
  const [open, setOpen] = useState(true); // 2026-11-10 用户：作战卡默认展开
  return (
    <div className="panel plan-card">
      <div className="plan-head">
        <span className="name-link" onClick={() => onOpenStock(plan.code, plan.name)}>
          <b>{plan.name}</b><small>{plan.code}</small>
          {plan.from && <span className="lb lb-high">{plan.from}</span>}
        </span>
        <span className="lb lb-high">{plan.role}</span>
        <span className="plan-mode">{plan.mode}</span>
        {plan.lianban ? <span className="lb">昨日{plan.lianban}板</span> : null}
        {plan.isTheme && <span className="lb">主线·{plan.industry}</span>}
        <button className="mini" style={{ marginLeft: 'auto' }} onClick={() => setOpen((v) => !v)}>{open ? '收起 ▲' : '操作指南 ▾'}</button>
      </div>
      <div className="plan-meta">
        <span>现价 {fmtPrice(plan.price)}({fmtPct(plan.pct)})</span>
        {plan.ma5 && <span>MA5 {plan.ma5}</span>}
        {plan.ma10 && <span>MA10 {plan.ma10}</span>}
        {plan.vol5 != null && <span>5日均量 {(plan.vol5 / 100).toFixed(0)}手</span>}
        <span className="pos-tag">仓位 {plan.position}</span>
      </div>
      <div className="plan-note">{plan.modeNote}</div>
      {open && (
      <>
      <table className="tbl compact">
        <thead><tr><th style={{ maxWidth: 210 }}>竞价情景</th><th>操作</th></tr></thead>
        <tbody>
          {plan.scenarios.map((s, i) => (
            <tr key={i}>
              <td className="plan-cond">{s.cond}</td>
              <td className="plan-action">{s.action}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="plan-ckpt">
        <div className="k">盘中检查点</div>
        {plan.checkpoints.map((c) => (
          <div className="ckpt-row" key={c[0]}><b>{c[0]}</b><span>{c[1]}</span></div>
        ))}
        <div className="ckpt-row stop"><b>止损</b><span>{plan.stop}</span></div>
        <div className="ckpt-row"><b>目标</b><span>{plan.target}</span></div>
      </div>
      </>
      )}
    </div>
  );
}
