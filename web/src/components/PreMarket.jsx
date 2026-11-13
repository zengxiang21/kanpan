// 盘前决策页：开仓环境评分卡 + 昨日涨停溢价/晋级率 + 隔夜外围 + 7×24 快讯
import { useEffect, useState } from 'react';
import { fmtAmount, fmtTime, fmtPrice, fmtPct } from '../lib/format.js';
import { api, CLOUD } from '../lib/api.js';
import { useFlash } from '../lib/useFlash.js';
import FngChart from './FngChart.jsx';

function UsCard({ s }) {
  const flash = useFlash(s.price);
  return (
    <div className={`us-card ${flash}`}>
      <div className="us-head">
        <b>{s.name}</b>
        <span className={s.pct > 0 ? 'up' : s.pct < 0 ? 'down' : 'muted'}>
          {s.pct != null ? (s.pct > 0 ? '+' : '') + s.pct + '%' : '-'}
        </span>
      </div>
      <div className="muted" style={{ fontSize: 11 }}>{s.price != null ? fmtPrice(s.price) : ''} · {s.map}</div>
    </div>
  );
}

// 可点击看K线的品种：期货用 hf_ 前缀（App.jsx 据此分流到 FutureDetail），
// 美股三指数现货用腾讯的 us 代码；其余（恒指/日经/A50无K线源的）不传 code 就不可点
const KLINE_CODE = {
  nq: 'hf_NQ', es: 'hf_ES', ym: 'hf_YM',
  ixic: 'usIXIC', dji: 'usDJI', inx: 'usINX',
};

// 亚洲指数交易时段（北京时间）：日经 8:00-14:00 / 韩国 8:00-14:30 / 恒生 9:30-16:00
// 日经/韩国比 A 股早开盘 1.5 小时、早收盘 1-1.5 小时，且 Yahoo 免费源有 15-20 分钟延迟——
// 不标出来就会把"盘中动态价"当成"隔夜收盘结果"用（用户反馈数据时对时错就是这个原因）
const ASIA_SESSION = { int_nikkei: [480, 840], int_kospi: [480, 870], int_hangseng: [570, 960] };
function asiaState(key, marketTime) {
  const win = ASIA_SESSION[key];
  if (!win) return null;
  const now = new Date();
  const bj = now.getHours() * 60 + now.getMinutes();
  const weekday = now.getDay() >= 1 && now.getDay() <= 5;
  const inSession = weekday && bj >= win[0] && bj <= win[1];
  const delayMin = marketTime ? Math.max(0, Math.round((Date.now() - new Date(marketTime).getTime()) / 60000)) : null;
  return { inSession, delayMin };
}

function GlobalCard({ g, onOpenStock }) {
  const flash = useFlash(g.price);
  const kcode = KLINE_CODE[g.key];
  const clickable = !!kcode;
  const asia = asiaState(g.key, g.marketTime);
  return (
    <div
      className={`us-card ${flash} ${clickable ? 'dir-btn' : ''}`}
      onClick={clickable ? () => onOpenStock?.(kcode, g.name) : undefined}
      title={clickable ? `${g.name} · 点击看K线` : g.name}
    >
      <div className="us-head"><b>{g.name}</b><span className={g.pct > 0 ? 'up' : g.pct < 0 ? 'down' : 'muted'}>{g.pct > 0 ? '+' : ''}{g.pct}%</span></div>
      <div className="muted" style={{ fontSize: 11 }}>{GLOBAL_MAP[g.name] || ''} · {g.price}{clickable ? ' · 看K线' : ''}</div>
      {/* 亚洲指数（日经/韩国/恒生）与 A 股不同场，且 Yahoo 免费源延迟 15-20 分钟：必须标出来，
          否则会把"正在交易的盘中价"误读成"隔夜收盘结果" */}
      {asia && (
        <div className="muted" style={{ fontSize: 10 }}>
          {asia.inSession
            ? <span className="g-live">● 盘中</span>
            : <span>○ 已收盘</span>}
          {asia.delayMin != null && <span className="g-delay"> · 数据延迟 {asia.delayMin} 分钟</span>}
        </div>
      )}
    </div>
  );
}

// 油价卡：与外围卡同款数值变动闪色（2026-11-06 用户反馈「更新没有闪动」）
function OilCard({ o }) {
  const flash = useFlash(o.price);
  return (
    <div className={`card ${flash}`} key={o.key}>
      <div className="k">{o.name}</div>
      <div className={`v ${o.pct > 0 ? 'up' : o.pct < 0 ? 'down' : ''}`} style={{ fontSize: 22 }}>{o.price}</div>
      <div className="note">
        <span className={o.pct > 0 ? 'up' : o.pct < 0 ? 'down' : ''}>{o.pct > 0 ? '+' : ''}{o.pct}%</span> · 美元/桶 · 较昨收
      </div>
    </div>
  );
}

// 美股隔夜方向 + 港股/A50 汇总条（2026-11-06 用户要求加「美股隔夜方向涨跌、港股之类」）
// 期指=此刻的预期（实时），现货=昨晚收盘结果；恒生与 A 股同场交易，是最直接的平行情绪指标
function UsDirectionStrip({ global }) {
  const g = (k) => (global || []).find((x) => x.key === k);
  const fut = ['nq', 'es', 'ym'].map(g).filter(Boolean);
  const spot = [['ixic', '纳指'], ['inx', '标普'], ['dji', '道指']].map(([k, n]) => ({ n, x: g(k) })).filter((v) => v.x);
  const hk = g('int_hangseng');
  const a50 = g('a50');
  if (!fut.length) return null;
  const avg = fut.reduce((s, x) => s + (x.pct || 0), 0) / fut.length;
  const dir = avg >= 1 ? { t: '强偏多', cls: 'up' } : avg >= 0.3 ? { t: '偏多', cls: 'up' }
    : avg > -0.3 ? { t: '震荡', cls: 'muted' } : avg > -1 ? { t: '偏空', cls: 'down' } : { t: '强偏空', cls: 'down' };
  const advice = avg <= -1 ? '隔夜重挫 → A股低开压力大、科技成长承压，先看竞价能否逆势扛住，不急着抄底'
    : avg <= -0.3 ? '外围转弱 → 降低开盘追高意愿，留意抗跌/避险方向'
    : avg >= 1 ? '隔夜大涨 → 主线方向有抢筹预期，到竞价雷达验证强度'
    : avg >= 0.3 ? '外围偏暖 → 按预案正常执行'
    : '美股平静 → 按 A 股自身节奏走';
  const cls = (v) => (v > 0 ? 'up' : v < 0 ? 'down' : 'muted');
  const divergence = hk && a50 && Math.abs(hk.pct) > 1 && Math.abs(a50.pct) > 1 && (hk.pct > 0) !== (a50.pct > 0);
  return (
    <div className="hint" style={{ background: 'var(--panel2)', borderRadius: 8, padding: '8px 10px', lineHeight: 1.9, marginBottom: 10 }}>
      <div>
        <b>美股期指（实时）</b>：
        {fut.map((x, i) => (
          <span key={x.key}>{i > 0 && ' · '}{x.name.replace('指数期货', '')} <b className={cls(x.pct)}>{x.pct > 0 ? '+' : ''}{x.pct}%</b></span>
        ))}
        {spot.length > 0 && <span className="muted">（现货昨收：{spot.map((v) => `${v.n} ${v.x.pct > 0 ? '+' : ''}${v.x.pct}%`).join(' / ')}）</span>}
      </div>
      <div className={`us-dir-conc ${avg <= -0.3 ? 'conc-bad' : avg >= 0.3 ? 'conc-good' : 'conc-flat'}`}>
        <span className="us-dir-arrow">{avg <= -0.3 ? '🔻' : avg >= 0.3 ? '🔺' : '➖'}</span>
        <span className="us-dir-label">隔夜方向</span>
        <b className="us-dir-t">{dir.t}</b>
        <span className="us-dir-avg">期指均值 {avg > 0 ? '+' : ''}{avg.toFixed(1)}%</span>
        <span className="us-dir-advice">{advice}</span>
      </div>
      {(hk || a50) && (
        <div>
          <b>港股 / A50</b>：
          {hk && <>恒生 <b className={cls(hk.pct)}>{hk.pct > 0 ? '+' : ''}{hk.pct}%</b></>}
          {hk && a50 && ' · '}
          {a50 && <>A50期货 <b className={cls(a50.pct)}>{a50.pct > 0 ? '+' : ''}{a50.pct}%</b></>}
          {divergence && <span className="muted">（港股与 A50 方向背离 → 以 A50 / A 股竞价为准）</span>}
        </div>
      )}
    </div>
  );
}

// 美股/外围方向 → A股概念 映射（人工维护，JSON 化后续做设置页）
const GLOBAL_MAP = {
  纳斯达克期货: '科技股开盘风向标 · 23.5小时连续',
  标普500期货: '全球风险偏好先行',
  道琼斯期货: '权重/价值风格先行',
  纳斯达克: '科技/成长风格风向标',
  道琼斯: '权重/价值风格',
  标普指数: '全球风险偏好',
  恒生指数: '港股联动 · 中概情绪',
  日经指数: '亚太风险偏好',
  富时A50期货: 'A股开盘前最重要先行指标',
  纽约原油: 'WTI 美国原油 · 大宗商品之母，影响全球通胀与 A股成本端',
  WTI原油: 'WTI 美国原油 · 大宗商品之母，影响全球通胀与 A股成本端',
  布伦特原油: '欧洲油价基准 · 与 WTI 联动',
};

export default function PreMarket({ tick, onOpenStock }) {
  const [global, setGlobal] = useState([]);
  const [us, setUs] = useState([]);
  const [news, setNews] = useState([]);
  const [sent, setSent] = useState(null);
  const [fngAll, setFng] = useState(null);
  const [fngTab, setFngTab] = useState('ashare'); // 默认 A股（本站实盘最相关）
  const [events, setEvents] = useState(null); // 重要事件线（宏观/美股财报/港股财报，180 天）
  const [evAll, setEvAll] = useState(false); // 近期大事件：默认只看近 14 天，其余折叠
  const [decision, setDecision] = useState(null); // 决策快照 4 节点
  const [pmd, setPmd] = useState(null); // 盘前授权（quant-forge A~D + 外围闸门）（9:15/9:25/10:00/10:30）

  useEffect(() => {
    // 美股/全球指数 5 秒快刷（美股盘中是实时盘）；快讯/词频 60 秒
    const fast = () => {
      api('us').then((d) => Array.isArray(d) && setUs(d)).catch(() => {});
      api('global').then((d) => Array.isArray(d) && setGlobal(d)).catch(() => {});
    };
    const slow = () => {
      api('news').then((d) => Array.isArray(d) && setNews(d)).catch(() => {});
      api('sentiment').then((d) => d && d.themes && setSent(d)).catch(() => {});
      // 重要事件线含宏观+美股财报+港股财报，60 秒刷一次足够
      api('events/calendar?days=180').then((d) => d && setEvents(d)).catch(() => {});
      api('fng').then((d) => d && !d.error && setFng(d)).catch(() => {});
      api('decision').then((d) => d && setDecision(d)).catch(() => {});
      api('premarket-decision').then((d) => d && setPmd(d)).catch(() => {});
    };
    fast();
    slow();
    if (CLOUD) return;
    const t1 = setInterval(fast, 5_000);
    const t2 = setInterval(slow, 60_000);
    return () => { clearInterval(t1); clearInterval(t2); };
  }, []);

  const env = tick?.env;
  const prem = tick?.premium;
  const jinji = tick?.jinji || [];
  const cycleStage = tick?.cycleStage || null;
  const cycleDesc = tick?.cycleDesc || '';
  const cyclePlaybook = tick?.cyclePlaybook || '';

  return (
    <div className="page">
      <h2 className="page-title">盘前决策 · 今天能不能出手</h2>

      {pmd && pmd.ok && (
        <div className="panel" style={{ marginBottom: 12, borderColor: pmd.auth === 'A' ? 'var(--up)' : pmd.auth === 'D' ? 'var(--down)' : 'var(--accent)' }}>
          <h3>🔐 盘前授权 · 今天能出多少手<span className="page-tag">quant-forge 式 · 基础决策 × 外围闸门</span></h3>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <span style={{ fontWeight: 800, fontSize: 24, color: pmd.auth === 'A' ? 'var(--up)' : pmd.auth === 'D' ? 'var(--down)' : 'var(--accent)' }}>{pmd.auth} 级</span>
            <span className="muted">{pmd.authMeta?.[pmd.auth]} · 仓位上限 <b>{pmd.pos}</b>{pmd.pos !== pmd.basePos ? `（基础 ${pmd.basePos}，被外围闸门降级）` : ''}</span>
          </div>
          <div className="hint" style={{ marginTop: 6 }}>基础档位：{pmd.action}（情绪 {pmd.cycle} · 评分 {pmd.score ?? '—'}）→ {pmd.baseAuth} 级{pmd.gates.length ? ` · ${pmd.gates.join('；')}` : ' · 无附加闸门'}</div>
          <div className="hint">外围：{pmd.ext?.note}。{pmd.note}</div>
        </div>
      )}

      {/* ============ 今日作战卡（盘前一页纸） ============ */}
      <div className="panel" style={{ marginBottom: 12, borderColor: 'var(--accent)' }}>
        <h3>今日作战卡<span className="page-tag">盘前一页纸</span></h3>
        {(() => {
          const env = tick?.env;
          const label = env?.label || '…';
          const PLAYS = {
            重仓出击: ['主线高标可打板，竞价强势股可直接上', '仓位放到环境分对应的上限，不犹豫', '手中票持股待涨，去弱留强'],
            轻仓试错: ['只做主线首板或低吸，不打加速板', '单票仓位减半，错了不伤', '错过不可惜，等下一个确定性'],
            只看低吸: ['今天不打板，只低吸强势股回踩', '看竞价雷达验证方向再决定', '管住手，试错成本最高的一天'],
            空仓观望: ['不出手，空仓看戏', '等冰点后的启动信号（首板增多+溢价转正）', '记录今天的分歧信号，为明天做准备'],
          };
          const plays = PLAYS[label] || ['等待开盘数据生成'];
          // 关注池：隔夜映射方向 + 舆论热度前二（含油价异动：油气直接影响 A股成本端）
          const oils = (global || []).filter((x) => x.key === 'wti' || x.key === 'brent');
          const usDirs = [...(us || []), ...oils].filter((x) => x.pct != null && Math.abs(x.pct) >= 3).slice(0, 4);
          const themes = (sent?.themes || []).slice(0, 2);
          return (
            <>
              <div className="cards">
                <div className="card">
                  <div className="k">环境档位</div>
                  <div className={`v label ${label === '重仓出击' ? 'lab-hot' : label === '轻仓试错' ? 'lab-warm' : label === '只看低吸' ? 'lab-cool' : 'lab-freeze'}`} style={{ fontSize: 22 }}>{label}</div>
                  <div className="note">{env ? `开仓环境 ${env.total} 分` : '等待数据'}</div>
                </div>
                <div className="card wide-card">
                  <div className="k">今天怎么做（三条）</div>
                  <ul className="tp-risk" style={{ marginTop: 4 }}>
                    {plays.map((p, i) => <li key={i}>{p}</li>)}
                  </ul>
                </div>
              </div>
              <div className="cards" style={{ marginTop: 10 }}>
                <div className="card">
                  <div className="k">隔夜映射关注（外围异动 ≥3%）</div>
                  <div className="note" style={{ marginTop: 4, lineHeight: 1.7 }}>
                    {usDirs.length
                      ? usDirs.map((x) => (
                        <div key={x.key}><span className={x.pct > 0 ? 'up' : 'down'}>{x.name} {x.pct > 0 ? '+' : ''}{x.pct}%</span> → {x.map || GLOBAL_MAP[x.name] || ''}</div>
                      ))
                      : '外围无大幅异动'}
                  </div>
                </div>
                <div className="card">
                  <div className="k">舆论热度方向</div>
                  <div className="note" style={{ marginTop: 4, lineHeight: 1.7 }}>
                    {themes.length
                      ? themes.map((th) => <div key={th.name}>{th.name}（{th.count} 条快讯）</div>)
                      : '暂无热点命中'}
                  </div>
                </div>
                <div className="card">
                  <div className="k">关键时点</div>
                  <div className="note" style={{ marginTop: 4, lineHeight: 1.7 }}>
                    9:15 竞价开始（虚拟匹配勿信）<br />
                    9:20 可撤单（看真实意愿）<br />
                    9:25 定价（最终开盘价）<br />
                    9:30 开盘（定方向）<br />
                    14:30 尾盘（决定持仓过夜）
                  </div>
                </div>
              </div>
            </>
          );
        })()}
      </div>

      {/* ============ 决策快照 · 4 个关键节点（9:15 / 9:25 / 10:00 / 10:30） ============ */}
      <div className="panel" style={{ marginBottom: 12 }}>
        <h3>决策快照 · 关键节点<span className="page-tag">9:15 竞价 · 9:25 定稿 · 10:00 首盘 · 10:30 确认</span></h3>
        {decision?.snapshots?.length ? (
          <div className="decision-timeline">
            {decision.snapshots.map((s, i) => {
              const latest = i === decision.snapshots.length - 1;
              const labelCls = s.env?.label === '重仓出击' ? 'lab-hot' : s.env?.label === '轻仓试错' ? 'lab-warm' : s.env?.label === '只看低吸' ? 'lab-cool' : s.env?.label === '空仓观望' ? 'lab-freeze' : '';
              return (
                <div className={`ds-row ${latest ? 'ds-latest' : ''}`} key={s.slot}>
                  <span className="ds-time">{s.hm}</span>
                  <span className={`ds-phase ${s.phase === '竞价' ? 'ds-auction' : s.phase === '首盘' ? 'ds-open' : ''}`}>{s.phase}</span>
                  <span className={`label ${labelCls}`} style={{ fontSize: 13 }}>{s.env?.label || '—'}</span>
                  <span className="ds-score">{s.env?.total != null ? `${s.env.total}分` : '—'}</span>
                  <span className="ds-stage">{s.cycle?.stage || '—'}</span>
                  {s.emotion?.ztCount != null && <span className="ds-score">涨停 {s.emotion.ztCount}</span>}
                  {s.auction?.dirs?.length > 0 && <span className="ds-arms">竞价：{s.auction.dirs.map((d) => `${d.direction}×${d.count}`).join('、')}</span>}
                  <span className="ds-change">{s.change}</span>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="empty">今日节点未到（交易日 9:15 / 9:25 / 10:00 / 10:30 自动各记一档）</div>
        )}
        <div className="hint">9:15=竞价开局 · 9:25=定稿 · 10:00=首盘半小时 · 10:30=早盘确认；「变化」是与上一节点的对比，档位/阶段翻转即当天决策的拐点</div>
      </div>

      <div className="cards">
        <div className="card env-card">
          <div className="k">开仓环境评分</div>
          <div className="v env-big">{env ? env.total : '-'}</div>
          <div className={`v label ${env?.label === '重仓出击' ? 'lab-hot' : env?.label === '轻仓试错' ? 'lab-warm' : env?.label === '只看低吸' ? 'lab-cool' : 'lab-freeze'}`}>
            {env?.label || '…'}
          </div>
          <div className="note">{env?.advice || '等待数据'}</div>
        </div>
        <div className="card wide-card">
          <div className="k">评分构成</div>
          {env ? (
            <div className="env-parts">
              {env.parts.map((p) => (
                <div className="env-part" key={p.name}>
                  <div className="env-part-head">
                    <span>{p.name}</span>
                    <span className="muted">{p.score}/{p.weight}</span>
                  </div>
                  <div className="bar-track slim">
                    <div className="bar-fill" style={{ width: `${(p.score / p.weight) * 100}%` }} />
                  </div>
                  <div className="note">{p.note}</div>
                </div>
              ))}
            </div>
          ) : <div className="empty">等待行情数据…</div>}
        </div>
      </div>

      {/* ============ 恐慌&贪婪指数（加密货币口径 · 外围风险偏好代理） ============ */}
      <div className="panel" style={{ marginBottom: 12 }}>
        <h3>恐慌&amp;贪婪指数<span className="page-tag">币圈 · 美股 · A股 · 图可点击</span></h3>
        <div className="toolbar" style={{ marginBottom: 8, gap: 6 }}>
          {[
            ['ashare', '🇨🇳 A股（实盘最相关）'],
            ['us', '🇺🇸 美股（CNN 官方）'],
            ['crypto', '🪙 币圈（alternative.me）'],
          ].map(([k, label]) => (
            <button key={k} className={`mini ${fngTab === k ? 'active-mini' : ''}`} onClick={() => setFngTab(k)}>{label}</button>
          ))}
        </div>
        {(() => {
          // 按 tab 取三地数据：币圈{alternative.me} / 美股{CNN} / A股{本站代理}
          const fng = fngTab === 'crypto' ? fngAll?.crypto : fngTab === 'us' ? fngAll?.us : fngAll?.ashare;
          if (!fng?.now) return <div className="empty">加载中…（币圈/美股 15 分钟缓存；A股为本站实时数据合成）</div>;
          const TIER_COLORS = { 极度恐惧: '#16a34a', 恐惧: '#65a30d', 中性: '#ca8a04', 贪婪: '#ea580c', 极度贪婪: '#dc2626' };
          const v = fng.now.value;
          const color = TIER_COLORS[fng.now.tier] || '#ca8a04';
          // 半圆仪表：角度 180→0 映射 0→100
          const polar = (cx, cy, r, deg) => {
            const rad = (deg * Math.PI) / 180;
            return [cx + r * Math.cos(rad), cy - r * Math.sin(rad)];
          };
          const arc = (a0, a1, r, w) => {
            const [x0, y0] = polar(100, 95, r, a0);
            const [x1, y1] = polar(100, 95, r, a1);
            return 'M' + x0.toFixed(1) + ',' + y0.toFixed(1) + ' A' + r + ',' + r + ' 0 0 1 ' + x1.toFixed(1) + ',' + y1.toFixed(1);
          };
          const needleDeg = 180 - (v / 100) * 180;
          const [nx, ny] = polar(100, 95, 62, needleDeg);
          const hist = fng.chart || fng.history || [];
          const step = hist.length > 1 ? 300 / (hist.length - 1) : 0;
          const yOf = (val) => 95 - (val / 100) * 80;
          const linePath = hist.map((p, i) => (i === 0 ? 'M' : 'L') + (10 + i * step).toFixed(1) + ',' + yOf(p.value).toFixed(1)).join(' ');
          return (
            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
              {/* 仪表盘 */}
              <svg viewBox="0 0 200 118" style={{ width: 200, flexShrink: 0 }}>
                {[[180, 136.8, 78, '#16a34a'], [135, 91.8, 78, '#65a30d'], [90, 81, 78, '#ca8a04'], [79.2, 46.8, 78, '#ea580c'], [45, 0, 78, '#dc2626']].map(([a0, a1, r, c], i) => (
                  <path key={i} d={arc(a0, a1, r, 12)} stroke={c} strokeWidth="12" fill="none" strokeLinecap="butt" opacity="0.9" />
                ))}
                <line x1="100" y1="95" x2={nx.toFixed(1)} y2={ny.toFixed(1)} stroke="var(--text)" strokeWidth="2.5" />
                <circle cx="100" cy="95" r="4" fill="var(--text)" />
                <text x="100" y="78" textAnchor="middle" fontSize="26" fontWeight="700" fill={color}>{v}</text>
                <text x="100" y="92" textAnchor="middle" fontSize="11" fill={color}>{fng.now.tier}</text>
              </svg>
              {/* 数值解读 + 五档分布 */}
              <div style={{ flex: 1, minWidth: 180 }}>
                <div style={{ fontSize: 12, marginBottom: 6 }}>
                  {fng.delta != null && (
                    <>较昨日 <span className={fng.delta > 0 ? 'up' : fng.delta < 0 ? 'down' : 'muted'}>{fng.delta > 0 ? '+' : ''}{fng.delta}</span> · </>
                  )}
                  {fngTab === 'crypto' && <>全历史 {fng.since} 至今 · 共 {fng.total} 天 · 区间 {fng.allMin ?? fng.yearMin} ~ {fng.allMax ?? fng.yearMax} · 数据日 {fng.now.day}</>}
                  {fngTab === 'us' && <>近一年 {fng.total} 个交易日 · 区间 {fng.allMin} ~ {fng.allMax} · 数据日 {fng.now.date}</>}
                  {fngTab === 'ashare' && <>实时合成 · 数据日 {fng.now.date || '-'} · 走势为情绪温度计每日得分</>}
                  {fng.stale && <span className="warn">（源限流，展示上次缓存）</span>}
                </div>
                {fngTab === 'ashare' ? (
                  <table className="tbl compact">
                    <tbody>
                      {(fng.factors || []).map((f) => (
                        <tr key={f.k}>
                          <td className="name">{f.k}<small className="muted" style={{ marginLeft: 6 }}>{f.note}</small></td>
                          <td className="bold">{f.v}</td>
                          <td className="muted">权重 {f.w}%</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <table className="tbl compact">
                    <tbody>
                      {['极度恐惧', '恐惧', '中性', '贪婪', '极度贪婪'].map((t) => (
                        <tr key={t}>
                          <td className="name" style={{ color: TIER_COLORS[t] }}>{t}</td>
                          <td>{fng.dist?.[t]?.days ?? '-'} 天</td>
                          <td className="muted">{fng.dist?.[t]?.pct ?? '-'}%</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
              {/* 走势图（可点击：悬停/点按看当日数值与档位） */}
              <div style={{ flexBasis: '100%' }}>
                <FngChart points={(fng.chart || fng.history || []).map((p) => [p.day ?? p[0], p.value ?? p[1]])} color={color} />
              </div>
            </div>
          );
        })()}
        <div className="hint">
          {fngTab === 'crypto' && <>币圈恐贪 ≠ A股恐贪，但同属全球风险偏好代理：{'<25'} 恐惧区 = 外围风险偏好收缩；{'≥75'} 贪婪区 = 外围过热防反噬。口径 alternative.me，与 Coinglass 略有出入。</>}
          {fngTab === 'us' && <>CNN Fear &amp; Greed Index：美股官方权威口径（股价动量/强度/广度、多空期权比、垃圾债需求、VIX、避险需求七因子）。{'<25'} 极度恐惧往往对应阶段底部区域，{'≥75'} 极度贪婪防反噬。数据源 CNN 官网公开端点。</>}
          {fngTab === 'ashare' && <>A股无官方恐贪指数，本代理用实时可观测因子合成（涨跌家数比 40% + 涨跌停对比 25% + 封板质量 15% + 量能环比 20%），走势为情绪温度计每日得分。与币圈/美股口径不同，数值不可直接横向比较，只看自身高低变化。</>}
          {' '}走势图可交互：悬停/点按看当日数值与档位，点击钉住。
        </div>
      </div>
      {cycleStage && (
        <div className="panel" style={{ marginBottom: 12 }}>
          <h3>情绪周期定位与今日打法（超短知识库 · 情绪周期六阶段）</h3>
          <div className="plan-head">
            <span className="v label lab-warm" style={{ fontSize: 20 }}>{cycleStage}</span>
            <span style={{ fontSize: 13, lineHeight: 1.8 }}>
              {cyclePlaybook || cycleDesc}
            </span>
          </div>
          <div className="hint">
            判定依据：{cycleDesc || '涨停数/炸板率/最高板/昨日溢价'}
            （涨停 {tick?.ztCount ?? '-'} · 炸板率 {tick?.zhaRate != null ? (tick.zhaRate * 100).toFixed(0) + '%' : '-'} · 最高 {tick?.maxLianban ?? '-'} 板）
            —— 与收盘复盘页同口径；配合竞价雷达验证方向强度
          </div>
        </div>
      )}

      <div className="cards">
        <div className="card">
          <div className="k">昨日涨停溢价</div>
          <div className={`v ${prem ? (prem.avg > 0 ? 'up' : 'down') : ''}`}>{prem ? (prem.avg > 0 ? '+' : '') + prem.avg + '%' : '-'}</div>
          <div className="note">{prem ? `${prem.count} 只 · 中位 ${prem.median}% · 翻红率 ${prem.redRate}%` : '待今日开盘（开盘后 = 昨日涨停股的今日表现）'}</div>
        </div>
        <div className="card">
          <div className="k">连板晋级率</div>
          <div className="v jinji-line">
            {jinji.length ? jinji.map((j) => (
              <span key={j.from} className="jinji-item">{j.from}进{j.to} <b className={j.rate >= 40 ? 'up' : j.rate >= 20 ? '' : 'down'}>{j.rate}%</b></span>
            )) : '-'}
          </div>
          <div className="note">晋级率高=情绪接力意愿强</div>
        </div>
        <div className="card">
          <div className="k">情绪快照</div>
          <div className="v">{tick?.emotionLabel || '-'}</div>
          <div className="note">{tick ? `涨停 ${tick.ztCount} · 炸板 ${tick.zbCount} · 最高 ${tick.maxLianban} 板` : ''}</div>
        </div>
      </div>

      <div className="panel" style={{ marginBottom: 12 }}>
        <h3>昨日涨停股表现明细（溢价不再只看平均）</h3>
        {tick?.premiumDetail?.length ? (
          <div className="prem-detail">
            <div>
              <div className="k" style={{ color: 'var(--up)', marginBottom: 4 }}>最强 Top8（承接最好）</div>
              {tick.premiumDetail.slice(0, 8).map((p) => (
                <div className="prem-row" key={p.code}>
                  <span className="lb">{p.lianban}板</span>
                  <span className="name-link" onClick={() => onOpenStock?.(p.code, p.name)}>{p.name}</span>
                  <span className="up">{fmtPct(p.pct)}</span>
                </div>
              ))}
            </div>
            <div>
              <div className="k" style={{ color: 'var(--down)', marginBottom: 4 }}>最弱 Top8（亏钱效应来源）</div>
              {tick.premiumDetail.slice(-8).reverse().map((p) => (
                <div className="prem-row" key={p.code}>
                  <span className="lb">{p.lianban}板</span>
                  <span className="name-link" onClick={() => onOpenStock?.(p.code, p.name)}>{p.name}</span>
                  <span className="down">{fmtPct(p.pct)}</span>
                </div>
              ))}
            </div>
          </div>
        ) : <div className="empty">待今日开盘（开盘后自动显示昨日每只涨停股的今日表现）</div>}
      </div>

      <div className="panel" style={{ marginBottom: 12 }}>
        <h3>隔夜外围 · 方向映射 <span className="page-tag">5 秒实时</span></h3>
        <div className="us-grid">
          {/* 油价（WTI/布伦特）不在此网格重复展示——有下方专属「油价异动 · A股板块传导」面板 */}
          {global.filter((g) => g.key !== 'wti' && g.key !== 'brent').map((g) => <GlobalCard key={g.key} g={g} onOpenStock={onOpenStock} />)}
          {global.filter((g) => g.key !== 'wti' && g.key !== 'brent').length === 0 && <div className="empty">加载中…</div>}
        </div>
        <div className="hint">A50 期货是最直接的 A 股开盘先行指标 · 油价见下方专属面板</div>
      </div>

      {/* ============ 油价异动 · A股板块传导（大宗商品之母） ============ */}
      <div className="panel" style={{ marginBottom: 12 }}>
        <h3>油价异动 · A股板块传导<span className="page-tag">油气影响股票</span></h3>
        {(() => {
          const oils = (global || []).filter((g) => g.key === 'wti' || g.key === 'brent');
          if (!oils.length) return <div className="empty">加载中…</div>;
          const top = oils.reduce((m, x) => (Math.abs(x.pct || 0) > Math.abs(m.pct || 0) ? x : m), oils[0]);
          const pct = top.pct;
          const big = pct != null && Math.abs(pct) >= 2;
          return (
            <>
              <div className="cards">
                {oils.map((o) => <OilCard key={o.key} o={o} />)}
              </div>
              {big && (
                <div className="hint" style={{ marginTop: 8, lineHeight: 1.9 }}>
                  {pct > 0 ? (
                    <>
                      <b className="up">油价大涨 {pct}%</b> → 上游受益：<b>石油石化、油服设备、煤炭</b>（涨价逻辑）；
                      成本受损：<b>航空、物流、聚酯/涂料/轮胎</b>（以油为核心成本）。
                    </>
                  ) : (
                    <>
                      <b className="down">油价大跌 {pct}%</b> → 成本缓解：<b>航空、物流、化工/涂料/轮胎</b>；
                      上游承压：<b>石油石化、油服</b>；同时压通胀预期（利好利率敏感的成长股）。
                    </>
                  )}
                </div>
              )}
              <div className="hint">
                传导链：油价 → 通胀预期 → 美联储路径/美债收益率 → 全球风险偏好；同时直接决定 A股上中下游利润分配。
                异动 ≥2% 才出传导提示；油价无日 K 数据源，此处只看实时报价。
              </div>
            </>
          );
        })()}
      </div>

      <div className="panel" style={{ marginBottom: 12 }}>
        <h3>美股明星股 · 隔夜方向 → A股概念映射 <span className="page-tag">5 秒实时</span></h3>
        <UsDirectionStrip global={global} />
        <div className="us-grid">
          {us.map((s) => <UsCard key={s.key} s={s} />)}
          {us.length === 0 && <div className="empty">加载中…</div>}
        </div>
        <div className="hint">隔夜大涨方向 = 今日 A 股对应概念的抢筹预期，到竞价雷达里验证</div>
      </div>

      {/* 隔夜映射战绩已按用户反馈下线（2026-11-06）：样本一周才出统计、判定用处不大。
          历史存档 server/data/usmap/ 与 /api/usmap/stats 保留可读；恢复 = 还原此面板 + index.js 的 archiveUsMap 侧存。 */}

      {/* ============ 重要事件线：美国宏观 + 美股财报 + 港股财报（未来 180 天，2026-11-06 合并） ============ */}
      <div className="panel" style={{ marginBottom: 12 }}>
        <h3>近期大事件<span className="page-tag">过去7天 + 未来180天 · 宏观/央行/财报 · 过往事件带利好/利空结论</span></h3>
            {(events?.events || []).length === 0 ? (
          <div className="empty">事件加载中…</div>
        ) : (
          (() => {
            const WD = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
            const wd = (d) => { try { return WD[new Date(d + 'T12:00:00+08:00').getUTCDay()]; } catch { return ''; } };
            const imp = (n) => (n >= 3 ? '高' : n === 2 ? '中' : '低');
            const cd = (e) => (e.daysAhead === 0 ? '今天' : e.daysAhead > 0 ? '还有 ' + e.daysAhead + ' 天' : '过了 ' + (-e.daysAhead) + ' 天');
            const all = events.events;
            const near = all.filter((e) => e.daysAhead >= -7 && e.daysAhead <= 14); // 2026-11-12 用户：刚过去一周的也要保留
            const shown = evAll ? all : (near.length ? near : all.slice(0, 6));
            const lastDate = all.length ? String(all[all.length - 1].date) : '';
            return (
              <div>
                {shown.map((e) => (
                  <div className="ev-card" key={e.kind + e.date + (e.title || e.company) + (e.label || '')}>
                    <div className="ev-head">
                      <b className="ev-date">{e.dateEnd ? String(e.date).slice(5) + '~' + String(e.dateEnd).slice(5) : String(e.date).slice(5)} {wd(e.date)}</b>
                      <span className="ev-region">{e.region}</span>
                      <b className="ev-title">{e.title || (e.company + (e.label ? ' ' + e.label : '') + '财报')}</b>
                    </div>
                    <div className="ev-sub">
                      <span className={e.daysAhead === 0 ? 'ev-hot' : 'ev-count'}>{cd(e)}</span>
                      <span className="muted">重要性 {imp(e.importance)}</span>
                      {e.time && <span className="muted">{e.time}（北京）</span>}
                    </div>
                    {(e.note || e.aShare) && <div className="ev-note">{e.note || (e.aShare ? '映射 A 股：' + e.aShare : '')}</div>}
                    {e.result && (
                      <div className={'ev-res ' + (e.result.verdict === '利好' ? 'res-good' : e.result.verdict === '利空' ? 'res-bad' : '')}>
                        {e.result.verdict ? <b>{e.result.verdict}</b> : '结果'}
                        {e.result.actual ? ' · 实际 ' + e.result.actual : ''}
                        {e.result.expect ? ' · 预期 ' + e.result.expect : ''}
                        {e.result.headline ? ' · ' + e.result.headline : ''}
                      </div>
                    )}
                  </div>
                ))}
                <div style={{ textAlign: 'center', margin: '6px 0 8px' }}>
                  <button className="mini" onClick={() => setEvAll(!evAll)}>{evAll ? '收起' : '展开全部 ' + all.length + ' 条（至 ' + lastDate + '）'}</button>
                </div>
                <div className="hint">
                  {events?.note}
                  <br />
                  <span className="muted">宏观=官方规律推算（无前值/预期值）· 央行决议=官方行事历（欧/日/英 2026 已核，2027 待公布；LPR=每月20日规律）· 美股财报=SEC EDGAR 8-K 历史推算 · 港股财报=披露规律推算窗口（港交所无免费结构化日历），精确日期以公司公告为准。</span>
                </div>
              </div>
            );
          })()
        )}
      </div>

      {/* 美国大选周期面板已按用户反馈下线（2026-11-06）。/api/election 与 election.js 保留可读；恢复 = 还原此面板。 */}
      <div className="row2">
        <div className="panel">
          <h3>题材热度 · 词频×增速×板块联动（最近 60 条）</h3>
          <table className="tbl compact">
            <tbody>
              {(() => {
                const ts = (sent?.themes || []).slice(0, 8);
                const max = Math.max(1, ...ts.map((t) => t.score || t.count));
                return ts.map((t) => (
                  <tr key={t.name}>
                    <td className="name" style={{ maxWidth: 88 }}>
                      {t.name}
                      {(t.recent1h || 0) >= 2 && <em className="label lab-hot" style={{ marginLeft: 3, fontSize: 9 }}>🔥发酵</em>}
                    </td>
                    <td style={{ maxWidth: 96 }}>
                      <div className="bar-track slim"><div className="bar-fill" style={{ width: Math.round(((t.score || t.count) / max) * 100) + '%' }} /></div>
                      <div className="muted" style={{ fontSize: 10 }}>{t.count} 条 · 近1h +{t.recent1h || 0}{t.latestMin != null ? ` · ${t.latestMin < 60 ? t.latestMin + '分前' : Math.round(t.latestMin / 60) + '时前'}` : ''}</div>
                    </td>
                    <td style={{ maxWidth: 110 }}>
                      {t.sector
                        ? <><span className={t.sector.pct > 0 ? 'up bold' : t.sector.pct < 0 ? 'down bold' : ''}>{t.sector.name} {t.sector.pct > 0 ? '+' : ''}{Number(t.sector.pct).toFixed(2)}%</span>
                            <div className="muted" style={{ fontSize: 10 }}>龙头 {t.sector.leader || '-'} {t.sector.leaderPct != null ? (t.sector.leaderPct > 0 ? '+' : '') + Number(t.sector.leaderPct).toFixed(2) + '%' : ''}</div></>
                        : <span className="muted" style={{ fontSize: 10 }}>板块未匹配</span>}
                    </td>
                    <td className="muted reasons-cell ex-cell" style={{ fontSize: 10 }}>{(t.examples || [])[0] || ''}</td>
                  </tr>
                ));
              })()}
              {(!sent || !sent.themes?.length) && <tr><td className="empty" colSpan={4}>暂无热点命中</td></tr>}
            </tbody>
          </table>
          <div className="hint">🔥发酵 = 近 1 小时 ≥2 条（正在发酵的才新鲜）；板块列 = 词频与实时涨幅联动——有热度没涨幅 = 只有新闻没资金不碰，有涨幅没热度 = 资金先行去找催化</div>
        </div>
        <div className="panel">
          <h3>7×24 快讯 · 舆论方向</h3>
          <div className="news-list">
            {news.slice(0, 20).map((n, i) => (
              <div className="news-item" key={i}>
                <span className="news-time">{n.time ? fmtTime(n.time) : ''}</span>
                <a className="news-title" href={n.url || '#'} target="_blank" rel="noreferrer">{n.title}</a>
              </div>
            ))}
            {news.length === 0 && <div className="empty">加载中…</div>}
          </div>
        </div>
      </div>
    </div>
  );
}
