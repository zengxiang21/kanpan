// 尾盘选股页（2026-11-10，调研见 ctmp/ling-test/尾盘选股_调研与方案.md）：
// 八步法量化版：14:45 自动选「明天最可能高开甚至涨停」的 Top3 + 明日预案 + 推送
// 历史胜率：每日存档 → 次日回填（次日开盘高开率 / 平均高开 / 最高≥5%率 / 涨停触及率）
import { useEffect, useState } from 'react';
import { api } from '../lib/api.js';

export default function TailPickPage({ onOpenStock }) {
  const [d, setD] = useState(null);
  const [vf, setVf] = useState(null); // 次日竞价验证（前瞻 + 回顾）
  useEffect(() => {
    const load = () => api('tailpick').then((x) => x && !x.error && setD(x)).catch(() => {});
    const loadVf = () => api('tailpick/verify').then((x) => x && !x.error && setVf(x)).catch(() => {});
    load();
    loadVf();
    const t = setInterval(load, 45_000);
    const t2 = setInterval(loadVf, 45_000);
    return () => { clearInterval(t); clearInterval(t2); };
  }, []);

  const bt = d?.backtest || {};
  const rows = d?.rows || [];
  const regime = d?.regime || {};
  const rColor = regime.level === 'hot' || regime.level === 'warm' ? 'var(--up)' : regime.level === 'cool' ? '#f0883e' : 'var(--muted)';

  return (
    <div className="page">
      <h2 className="page-title">
        ⏰ 尾盘选股
        <span className="page-tag">八步法量化版 · 数据日 {d?.day || '—'}</span>
        <label className="auto-label">每45秒自动刷新</label>
      </h2>

      {/* 今日 regime + 模式 */}
      <div className="panel" style={{ marginBottom: 12, borderColor: rColor }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap' }}>
          <div>
            <div style={{ fontSize: 10, color: 'var(--muted)' }}>大盘档位 · 环境分 {regime.score ?? '—'}</div>
            <div style={{ fontSize: 20, fontWeight: 800, color: rColor }}>{regime.label || '加载中'}</div>
          </div>
          <div style={{ flex: 1, minWidth: 140 }}>
            <div style={{ fontSize: 12, fontWeight: 700, color: rColor }}>{regime.mode || ''}</div>
            <div style={{ fontSize: 10, color: 'var(--muted)' }}>候选池过筛 {d?.candidates ?? 0} 只 → Top3</div>
          </div>
        </div>
      </div>

      {/* ① 今日尾盘三票 · 明日竞价验证（前瞻：条件预置，明天 9:25 自动打勾） */}
      {vf && vf.forward && vf.forward.targets.length > 0 && (
        <div className="panel" style={{ marginBottom: 12, borderColor: 'var(--up)' }}>
          <h3>📋 今日尾盘三票 · 明日竞价验证<span className="page-tag">{vf.forward.pickDay} 尾盘 → {vf.forward.day} 竞价 · 待验证 {vf.forward.targets.length} 只</span></h3>
          <div className="hint" style={{ marginBottom: 6 }}>
            <b>这是为明天准备的</b>：今天({vf.forward.pickDay})尾盘选的票，明天({vf.forward.day}) 9:25 竞价定稿后自动按预案打 ✓/✗。{vf.forward.regime ? ` · 当时大盘档位：${vf.forward.regime.label || vf.forward.regime.level}` : ''}
          </div>
          <div>
            {vf.forward.targets.map((t) => (
              <div key={t.code} style={{ display: 'flex', alignItems: 'baseline', gap: 8, padding: '6px 0', borderBottom: '1px solid var(--border)' }}>
                <span style={{ fontSize: 18, fontWeight: 800, color: 'var(--muted)', width: 20 }}>○</span>
                <b style={{ fontSize: 19, fontWeight: 800, cursor: 'pointer' }} onClick={() => onOpenStock(t.code, t.name)}>{t.name}</b>
                <small style={{ opacity: 0.7 }}>{t.code}</small>
                <span className="muted" style={{ fontSize: 12 }}>尾盘 +{t.pct}% · 分{t.score}</span>
                <span style={{ fontSize: 12, marginLeft: 'auto', textAlign: 'right', color: 'var(--muted)' }}>{t.condition}</span>
              </div>
            ))}
          </div>
          <div className="hint">{vf.forward.note}</div>
        </div>
      )}

      {/* ② 昨日尾盘三票 · 今日竞价验证（回顾记分卡） */}
      {vf && vf.targets.length > 0 && (
        <div className="panel" style={{ marginBottom: 12, borderColor: 'var(--accent)' }}>
          <h3>📋 昨日尾盘三票 · 今日真实表现<span className="page-tag">{vf.pickDay} 尾盘 → {vf.day} · ✓ {vf.okCount}/{vf.targets.length}</span></h3>
          <div className="hint" style={{ marginBottom: 6 }}>
            <b>这是回顾记分卡</b>：昨天({vf.pickDay})尾盘选的票，用今天({vf.day})已发生的真实行情验证对错
            （口径=今日实时涨跌，基准=尾盘买入价；<b>不再读 9:15 竞价存档</b>——那份档在东财还没吐出真竞价价时落盘，会把昨天涨幅当成今天高开）。
          </div>
          <div>
            {vf.targets.map((t) => (
              <div key={t.code} style={{ display: 'flex', alignItems: 'baseline', gap: 8, padding: '6px 0', borderBottom: '1px solid var(--border)', opacity: t.ok ? 1 : 0.55 }}>
                <span style={{ fontSize: 18, fontWeight: 800, color: t.ok ? 'var(--up)' : 'var(--down)', width: 20 }}>{t.ok ? '✓' : '✗'}</span>
                <b style={{ fontSize: 19, fontWeight: 800, textDecoration: t.ok ? 'none' : 'line-through', cursor: 'pointer' }} onClick={() => onOpenStock(t.code, t.name)}>{t.name}</b>
                <small style={{ opacity: 0.7 }}>{t.code}</small>
                <span className="muted" style={{ fontSize: 12 }}>
                  {t.gap != null ? `今日 ${t.gap > 0 ? '+' : ''}${(+t.gap).toFixed(1)}%` : '—'}
                  {t.nextHigh != null ? ` · 最高 ${t.nextHigh > 0 ? '+' : ''}${(+t.nextHigh).toFixed(1)}%` : ''}
                  {t.volRatio != null ? ` · 量比${t.volRatio}倍` : ''}
                  {t.amountYi != null ? ` · ${t.amountYi}亿` : ''}
                </span>
                <span style={{ fontSize: 12, marginLeft: 'auto', textAlign: 'right' }}>{t.reason}</span>
              </div>
            ))}
          </div>
          <div className="hint">{vf.note}</div>
        </div>
      )}

      {/* 今日 Top3 */}
      <div className="panel" style={{ marginBottom: 12 }}>
        <h3>⏰ 尾盘 Top3 · 明日预案<span className="page-tag">14:45 生成 · 推送已发</span></h3>
        {rows.length === 0 ? (
          <div className="empty">
            {regime.level === 'freeze' ? '冰点不生成（隔夜溢价失效，不开新仓）'
              : d?.day ? '14:45 后生成；当前无符合八步法硬门槛的票（宁缺勿错）' : '加载中…'}
          </div>
        ) : (
          <table className="tbl compact">
            <thead>
              <tr><th>#</th><th>股票</th><th>涨幅</th><th>尾盘分</th><th>量比</th><th>换手</th><th>流通(亿)</th><th>强于大盘</th><th>明日预案</th><th>仓位</th></tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={r.code}>
                  <td className="muted">{i + 1}</td>
                  <td className="name">
                    <span className="name-link" onClick={() => onOpenStock?.(r.code, r.name)}>{r.name}</span>
                    <small>{r.code}</small>
                  </td>
                  <td className="up bold">+{r.pct}%</td>
                  <td className="bold" style={{ fontSize: 14, color: r.score >= 75 ? 'var(--up)' : r.score >= 60 ? '#f0883e' : 'var(--muted)' }}>{r.score}</td>
                  <td className="muted">{r.volRatio ?? '—'}×</td>
                  <td className="muted">{r.turnover ?? '—'}%</td>
                  <td className="muted">{r.floatCapYi}</td>
                  <td className={r.rel >= 1.5 ? 'up' : 'muted'} style={{ fontSize: 12 }}>{r.rel != null ? '+' + r.rel + '%' : '—'}</td>
                  <td style={{ fontSize: 11 }}>{r.plan}</td>
                  <td className="muted" style={{ fontSize: 11, whiteSpace: 'nowrap' }}>{r.pos}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <div className="hint" style={{ fontSize: 10 }}>
          八步法量化版硬门槛：涨幅 2.5~6.5%（不追涨停）· 量比 ≥1 · 换手 3~15% · 流通 30~300亿 · 阳线站上 MA5 · 非 ST/新股。
          评分：强于大盘 + 量能健康 + 位置形态（临近20日新高）+ 板块配合（heat Top20）+ 龙头地位（连板池）；冲高回落 −10。
          14:45 推送 Bark；<b>执行：尾盘 14:50-14:55 市价买入，明日按预案操作</b>。
        </div>
      </div>

      {/* T+0 ETF 候选（当日可回转：尾盘买次日卖或当日低吸高抛） */}
      {(d?.t0rows || []).length > 0 && (
        <div className="panel" style={{ marginBottom: 12, borderColor: 'rgba(88,166,255,.5)' }}>
          <h3>🔄 T+0 ETF 候选<span className="page-tag">跨境/商品 · 当日可回转 · 尾盘买次日卖</span></h3>
          <table className="tbl compact">
            <thead><tr><th>ETF</th><th>涨幅</th><th>尾盘分</th><th>5日动量</th><th>量比</th><th>成交额(亿)</th><th>玩法</th></tr></thead>
            <tbody>
              {d?.t0rows.map((r) => (
                <tr key={r.code}>
                  <td className="name"><span className="name-link" onClick={() => onOpenStock?.(r.code, r.name)}>{r.name}</span><small>{r.code}</small></td>
                  <td className="up bold">+{r.pct}%</td>
                  <td className="bold" style={{ fontSize: 14, color: r.score >= 70 ? 'var(--up)' : '#f0883e' }}>{r.score}</td>
                  <td className="up" style={{ fontSize: 12 }}>+{r.mom5}%</td>
                  <td className="muted">{r.volRatio ?? '—'}×</td>
                  <td className="muted">{r.amountYi ?? '—'}</td>
                  <td style={{ fontSize: 11 }}>{r.plan}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="hint" style={{ fontSize: 10 }}>
            T+0 品种（跨境/商品/债券）尾盘买入的优势：<b>当日已可卖出</b>——次日高开直接兑现，次日低开当日还能止损二次操作。
            条件：温和上行 0.5~4% + 放量 + 站上 MA5 + 5日动量为正。QDII 溢价&gt;3% 不追。
          </div>
        </div>
      )}

      {/* 回测战绩 */}
      <div className="panel" style={{ marginBottom: 12 }}>
          <h3>📈 回测战绩 · 隔夜溢价统计<span className="page-tag">每日存档 → 次日回填（日K 口径）</span></h3>
        <div className="cards" style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
          <div className="card"><div className="k">存档天数</div><div className="v">{bt.days ?? 0}</div><div className="note">自动累积</div></div>
          <div className="card"><div className="k">次日高开率</div><div className="v">{bt.gapRate != null ? bt.gapRate + '%' : '—'}</div><div className="note">{bt.n ? `${bt.n} 只样本` : '样本积累中'}</div></div>
          <div className="card"><div className="k">平均高开</div><div className="v">{bt.avgGap != null ? (bt.avgGap > 0 ? '+' : '') + bt.avgGap + '%' : '—'}</div><div className="note">次日开盘 vs 尾盘买价</div></div>
        </div>
        <div className="cards">
          <div className="card"><div className="k">次日最高≥5%</div><div className="v">{bt.max5Rate != null ? bt.max5Rate + '%' : '—'}</div><div className="note">冲高兑现空间</div></div>
          <div className="card"><div className="k">涨停触及率</div><div className="v">{bt.limitRate != null ? bt.limitRate + '%' : '—'}</div><div className="note">次日最高≥9.7%</div></div>
          <div className="card"><div className="k">次日收盘均收</div><div className="v">{bt.avgRet != null ? (bt.avgRet > 0 ? '+' : '') + bt.avgRet + '%' : '—'}</div><div className="note">持有到收盘口径</div></div>
        </div>
        <div className="hint" style={{ fontSize: 10 }}>
          市场统计锚点：首板次日平均溢价 ≈2%。本页胜率 = 自建存档的真实回填（信号产生时的价格 vs 次日实际行情），
          样本随时间累积，与八步法文章的经验值互为印证。<b>样本 &lt;10 天时仅供参考</b>。
        </div>
      </div>

      <div className="hint" style={{ fontSize: 11, borderLeft: '3px solid var(--border)', padding: '6px 10px' }}>
        ⚠️ 免责：尾盘战法博隔夜溢价，情绪环境依赖大（大盘弱/题材退潮失败率明显上升），按档位过滤执行；
        信号为经验与技术规则非收益保证，交易请在券商 APP 自行执行。
      </div>

      {/* ===== 尾盘选股补充（GitHub 三家精华，独立分区，不影响上方原尾盘战法） ===== */}
      <GhTailPanel onOpenStock={onOpenStock} />
      {/* ===== 尾盘打板 · 冷门补涨（移植 dabanv2 Alpha，独立分区） ===== */}
      <DabanTailPanel onOpenStock={onOpenStock} />
    </div>
  );
}

// ===== 尾盘选股补充面板（独立分区，读 /api/tailgh，不影响上方原尾盘战法） =====
function GhTailPanel({ onOpenStock }) {
  const [g, setG] = useState(null);
  useEffect(() => {
    let stop = false;
    const load = () => api('tailgh').then((x) => { if (!stop && x) setG(x); }).catch(() => {});
    load();
    const t = setInterval(load, 20000);
    return () => { stop = true; clearInterval(t); };
  }, []);
  if (!g) return <div className="panel" style={{ marginBottom: 12 }}><h3>🌇 尾盘选股 · 补充</h3><div className="empty">加载中…</div></div>;
  return (
    <div className="panel" style={{ marginBottom: 12, borderColor: 'var(--accent)' }}>
      <h3>🌇 尾盘选股 · 补充<span className="page-tag">GitHub 三家精华 · 独立分区 · 不影响上方</span></h3>
      <div className="hint" style={{ marginBottom: 8 }}>{g.note}</div>
      {g.emotion?.warn && <div className="hint" style={{ color: 'var(--down)', marginBottom: 6 }}>🌡️ {g.emotion.warn}</div>}
      {g.picks?.length ? (
        <table className="tbl compact">
          <thead><tr><th>分</th><th>股票</th><th>现价</th><th>涨幅</th><th>换手</th><th>量比</th><th>流通(亿)</th><th>成交(亿)</th><th>均价线</th><th>行业</th></tr></thead>
          <tbody>
            {g.picks.map((s) => (
              <tr key={s.code}>
                <td className="bold" style={{ color: s.score >= 70 ? 'var(--up)' : undefined }}>{s.score}</td>
                <td className="name"><span className="name-link" onClick={() => onOpenStock?.(s.code, s.name)}>{s.name}</span><small>{s.code}</small></td>
                <td className="muted">{s.price}</td>
                <td className="up">{s.pct}%</td>
                <td className="muted">{s.turnover}%</td>
                <td className="muted">{s.volRatio ?? '—'}</td>
                <td className="muted">{s.floatCapYi}</td>
                <td className="muted">{s.amountYi}</td>
                <td className={s.onVwap === true ? 'up' : s.onVwap === false ? 'down' : 'muted'}>{s.onVwap === true ? '✓ 站稳' : s.onVwap === false ? '✗ 跌破' : '—'}</td>
                <td className="muted" style={{ fontSize: 11 }}>{s.industry || '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : <div className="empty">{g.ok ? '暂无符合六要素的尾盘候选（14:30 后效果最佳）' : ('加载失败：' + (g.error || ''))}</div>}
      <div className="hint" style={{ marginTop: 6 }}>⚠️ 去其糟粕：纯技术面尾盘隔夜无稳定正期望，仅作观察池，交易请在券商 APP 自行执行，自担风险。</div>
    </div>
  );
}

// ===== 尾盘打板 · 冷门补涨面板（读 /api/taildaban，移植 dabanv2 Alpha，独立分区） =====
function DabanTailPanel({ onOpenStock }) {
  const [g, setG] = useState(null);
  useEffect(() => {
    let stop = false;
    const load = () => api('taildaban').then((x) => { if (!stop && x) setG(x); }).catch(() => {});
    load();
    const t = setInterval(load, 20000);
    return () => { stop = true; clearInterval(t); };
  }, []);
  if (!g) return <div className="panel" style={{ marginBottom: 12 }}><h3>🎯 尾盘打板 · 冷门补涨</h3><div className="empty">加载中…</div></div>;
  return (
    <div className="panel" style={{ marginBottom: 12, borderColor: 'var(--up)' }}>
      <h3>🎯 尾盘打板 · 冷门补涨<span className="page-tag">移植 dabanv2 · 涨停股取最冷 Top3</span></h3>
      <div className="hint" style={{ marginBottom: 8 }}>{g.note}</div>
      {g.picks?.length ? (
        <table className="tbl compact">
          <thead><tr><th>分</th><th>股票</th><th>现价</th><th>涨幅</th><th>换手</th><th>量比</th><th>截面ATV</th><th>板块</th><th>成交(亿)</th></tr></thead>
          <tbody>
            {g.picks.map((s) => (
              <tr key={s.code}>
                <td className="bold" style={{ color: s.score >= 70 ? 'var(--up)' : undefined }}>{s.score}</td>
                <td className="name"><span className="name-link" onClick={() => onOpenStock?.(s.code, s.name)}>{s.name}</span><small>{s.code}</small></td>
                <td className="muted">{s.price}</td>
                <td className="up">{s.pct}%</td>
                <td className="muted">{s.turnover}%</td>
                <td className="muted">{s.volRatio}</td>
                <td className={s.csATV < 0 ? 'up bold' : 'muted'}>{s.csATV}<small style={{ marginLeft: 4 }}>{s.csATV < 0 ? '冷门' : s.csATV < 1 ? '中性' : '热门'}</small></td>
                <td className="muted" style={{ fontSize: 11 }}>{s.industry}{s.sectorATV > 0 ? ' 🔥' : ''}</td>
                <td className="muted">{s.amountYi}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : <div className="empty">{g.ok ? '当前无通过五重过滤的涨停股（弱势日/无涨停时为空，属正常）' : ('加载失败：' + (g.error || ''))}</div>}
      <div className="hint" style={{ marginTop: 6 }}>⚠️ 补涨逻辑：涨停股里挑量比最低 + 行业最冷的（没被资金关注的才有空间）。14:50 后操作、次日集合竞价了结；一字板/过热自动排除。</div>
    </div>
  );
}
