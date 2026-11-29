// ⏰ 尾盘选股 v2（极简卡片版：14:45 黄金换手/光头强收/分时承接 Top3 + 公共卖出铁律 + 真实隔日验证）
import { useEffect, useState } from 'react';
import { api } from '../lib/api.js';

const DIR_SHORT = {
  '计算机、通信和其他电子设备制造业': '电子/通信硬件',
  '软件和信息技术服务业': '软件/IT服务',
  '电气机械和器材制造业': '电气设备',
  '化学原料和化学制品制造业': '化工制品',
  '通用设备制造业': '通用设备',
  '专用设备制造业': '专用设备',
  '汽车制造业': '汽车制造',
  '医药制造业': '医药制造',
  '金属制品业': '金属制品',
};
const shortDir = (s) => (!s ? '—' : (DIR_SHORT[s] || (s.length > 8 ? s.replace(/(制造业|业)$/, '').slice(0, 8) : s)));

export default function TailPickPage({ onOpenStock }) {
  const [d, setD] = useState(null);
  const [vf, setVf] = useState(null);

  useEffect(() => {
    const load = () => api('tailpick').then((x) => x && !x.error && setD(x)).catch(() => {});
    const loadVf = () => api('tailpick/verify').then((x) => x && !x.error && setVf(x)).catch(() => {});
    load();
    loadVf();
    const t = setInterval(() => { load(); loadVf(); }, 45_000);
    return () => clearInterval(t);
  }, []);

  const bt = d?.backtest || {};
  const rows = d?.rows || [];
  const t0rows = d?.t0rows || [];
  const regime = d?.regime || null;
  const rColor = regime?.level === 'hot' || regime?.level === 'warm'
    ? 'var(--up)'
    : regime?.level === 'cool'
      ? 'var(--warn)'
      : 'var(--down)';

  return (
    <div className="page tp2-page">
      {/* 页头 */}
      <div className="auc-head-row">
        <h2 className="page-title" style={{ margin: 0 }}>
          ⏰ 尾盘选股
          <span className="page-tag">
            {d?.isLatestArchive ? `最近定稿 ${d.day}` : `交易日 ${d?.day || '—'}`} · 每日 14:45 锁定
          </span>
        </h2>
        <span className="muted" style={{ fontSize: 11.5 }}>14:50–14:55 买入博次日溢价</span>
      </div>

      {/* ① 紧凑状态 + 历史回测一行概览 */}
      <div className="panel tp2-hero" style={{ borderLeft: `4px solid ${rColor}` }}>
        <div className="tp2-hero-top">
          <b style={{ fontSize: 17, color: rColor }}>{regime?.label || '等待 14:45 窗口'}</b>
          {regime?.score != null && <span className="pb2-meta-pill">环境分 <b>{regime.score}</b></span>}
          {regime?.mode && <span className="muted" style={{ fontSize: 12 }}>{regime.mode}</span>}
          {d?.isLatestArchive && (
            <span className="lb lb-warn" style={{ marginLeft: 'auto' }}>今日新票 14:45 生成</span>
          )}
        </div>
        <div className="tp2-bt-strip">
          <span>历史实盘回测（{bt.days ?? 0} 日 · {bt.n ?? 0} 笔）：</span>
          <span>次日高开率 <b>{bt.gapRate != null ? `${bt.gapRate}%` : '—'}</b></span>
          <span>冲高≥5% <b>{bt.max5Rate != null ? `${bt.max5Rate}%` : '—'}</b></span>
          <span>触板率 <b>{bt.limitRate != null ? `${bt.limitRate}%` : '—'}</b></span>
          <span>
            次日均收 <b className={(bt.avgRet ?? 0) >= 0 ? 'up' : 'down'}>
              {bt.avgRet != null ? `${bt.avgRet > 0 ? '+' : ''}${bt.avgRet}%` : '—'}
            </b>
          </span>
        </div>
      </div>

      {/* ② 核心主区：尾盘精选卡片（3 张简洁卡 + 1 行统一卖出铁律） */}
      <div className="panel">
        <div className="auc-sec-head">
          <div>
            <h3 style={{ margin: 0, display: 'inline' }}>
              🎯 尾盘精选 {rows.length > 0 ? `Top ${rows.length}` : (d?.builtAt != null ? '（0 只达标 · 空仓）' : 'Top 3')}
            </h3>
            <span className="page-tag" style={{ marginLeft: 8 }}>
              换手 5–12.5% · 上影 ≤2.2% · 分时承接 + 筹码排雷
            </span>
          </div>
          {d?.candidates != null && <span className="muted" style={{ fontSize: 11.5 }}>初筛 {d.candidates} 只 → 精选 {rows.length} 只</span>}
        </div>

        {rows.length === 0 ? (
          <div className="empty">
            {regime?.level === 'freeze'
              ? '🛑 冰点不选股（隔夜溢价失效，空仓最安全）'
              : (d?.emptyReason || d?.note || '14:45 后自动生成今日尾盘精选（宁缺毋滥）')}
          </div>
        ) : (
          <>
            <div className="tp2-grid">
              {rows.map((r, i) => (
                <div key={r.code} className={`tp2-card ${i === 0 ? 'is-top1' : ''}`}>
                  <div className="tp2-card-head">
                    <span className="tp2-rank">{i === 0 ? '🥇' : i === 1 ? '🥈' : '🥉'}</span>
                    <span className="name-link tp2-name" onClick={() => onOpenStock?.(r.code, r.name)}>
                      <b>{r.name}</b><small>{r.code}</small>
                    </span>
                    <b className="up tp2-pct">+{Number(r.pct).toFixed(2)}%</b>
                    <span className="tp2-score" title="v2 尾盘综合分">{r.score}分</span>
                  </div>

                  <div className="tp2-metrics">
                    <div><span>现价</span><b>{r.price}</b></div>
                    <div><span>换手</span><b>{r.turnover != null ? `${Number(r.turnover).toFixed(1)}%` : '—'}</b></div>
                    <div><span>量比</span><b>{r.volRatio ?? '—'}x</b></div>
                    <div><span>流通</span><b>{r.floatCapYi}亿</b></div>
                  </div>

                  <div className="tp2-tags">
                    <span className="dir-tag" title={r.industry || ''}>{shortDir(r.industry)}</span>
                    {r.indTop6 && <span className="lb lb-high">主线Top6</span>}
                    {r.intradayTag && <span className="lb lb-green">{r.intradayTag}</span>}
                    {r.hasZtGene && <span className="lb lb-warn">涨停基因</span>}
                    {r.overheadTrapPct != null && (
                      <span className={`lb ${r.overheadTrapPct > 25 ? 'lb-high' : ''}`}>
                        套牢{r.overheadTrapPct}%
                      </span>
                    )}
                  </div>

                  <div className="tp2-card-foot">
                    <span className="muted">强于大盘 <b className="up">{r.rel != null ? `+${r.rel}%` : '—'}</b></span>
                    <span className="muted" style={{ marginLeft: 'auto' }}>{r.pos}</span>
                  </div>
                </div>
              ))}
            </div>

            {/* 公共卖出铁律只显示 1 条，不再在每只票里重复 3 遍 */}
            <div className="tp2-rule-bar">
              <b>📌 次日卖出铁律：</b>
              <span>高开 <b>≥3%</b> 先兑现一半</span>
              <span>·</span>
              <span>高开 <b>0~3%</b> 看量比≥3x 持有冲高，无量冲高即走</span>
              <span>·</span>
              <span>低开 <b className="down">≤-2%</b> 无条件止损</span>
            </div>
          </>
        )}
      </div>

      {/* ③ T+0 ETF 候选（有票才展示） */}
      {t0rows.length > 0 && (
        <div className="panel" style={{ borderColor: 'rgba(88,166,255,.45)' }}>
          <h3 style={{ margin: '0 0 8px' }}>🔄 T+0 ETF 候选<span className="page-tag">当日可回转 · 单只 ≤1.5 成</span></h3>
          <div className="usd-table-wrap">
            <table className="tbl compact">
              <thead><tr><th>ETF</th><th>涨幅</th><th>分</th><th>5日动量</th><th>量比</th><th>成交(亿)</th></tr></thead>
              <tbody>
                {t0rows.map((r) => (
                  <tr key={r.code}>
                    <td className="name"><span className="name-link" onClick={() => onOpenStock?.(r.code, r.name)}><b>{r.name}</b></span><small> {r.code}</small></td>
                    <td className="up bold">+{r.pct}%</td>
                    <td className="bold">{r.score}</td>
                    <td className="up">+{r.mom5}%</td>
                    <td className="muted">{r.volRatio ?? '—'}x</td>
                    <td className="muted">{r.amountYi ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ④ 上期尾盘次日验证记分卡（修复跨零点假绿勾，区分 ✓ / ✗ / ⏳） */}
      {vf && vf.targets?.length > 0 && (
        <div className="panel">
          <div className="auc-sec-head">
            <div>
              <h3 style={{ margin: 0, display: 'inline' }}>📋 上期尾盘验证</h3>
              <span className="page-tag" style={{ marginLeft: 8 }}>
                {vf.pickDay} 尾盘 → {vf.day} 验证
              </span>
            </div>
            <span className="muted" style={{ fontSize: 11.5 }}>
              {vf.targets.every((t) => t.pending)
                ? (d?.today && vf.day < d.today ? '⏳ 日线数据同步中…' : '⏳ 等待今日 9:15 开盘验证')
                : `达标 ${vf.okCount}/${vf.targets.length}`}
            </span>
          </div>
          <div className="usd-table-wrap">
            <table className="tbl compact">
              <thead>
                <tr><th>状态</th><th>股票</th><th>尾盘价</th><th>次日开盘</th><th>次日最高</th><th>次日收盘</th><th>判定</th></tr>
              </thead>
              <tbody>
                {vf.targets.map((t) => {
                  const st = t.pending || t.ok == null
                    ? { txt: '⏳ 待开盘', cls: '' }
                    : t.ok
                      ? { txt: '✓ 达标', cls: 'lb-green' }
                      : { txt: '✗ 未达', cls: 'lb-high' };
                  return (
                    <tr key={t.code}>
                      <td><span className={`lb ${st.cls}`}>{st.txt}</span></td>
                      <td className="name">
                        <span className="name-link" onClick={() => onOpenStock?.(t.code, t.name)}><b>{t.name}</b></span>
                        <small className="muted"> {t.code}</small>
                      </td>
                      <td className="muted">{t.price}</td>
                      <td className={t.gap > 0 ? 'up bold' : t.gap < 0 ? 'down bold' : 'muted'}>
                        {t.gap != null ? `${t.gap > 0 ? '+' : ''}${t.gap.toFixed(2)}%` : '—'}
                      </td>
                      <td className={t.nextHigh > 0 ? 'up' : 'muted'}>
                        {t.nextHigh != null ? `${t.nextHigh > 0 ? '+' : ''}${t.nextHigh.toFixed(2)}%` : '—'}
                      </td>
                      <td className={t.closePct > 0 ? 'up bold' : t.closePct < 0 ? 'down bold' : 'muted'}>
                        {t.closePct != null ? `${t.closePct > 0 ? '+' : ''}${t.closePct.toFixed(2)}%` : '—'}
                      </td>
                      <td className="muted" style={{ fontSize: 11.5 }}>{t.reason}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ⑤ 扩展开源补充策略（默认折叠） */}
      <details className="panel">
        <summary className="pb2-fold-sum">
          🧪 扩展参考池 · 开源尾盘精华 & 冷门补涨（点击展开）
        </summary>
        <div className="pb2-stack" style={{ marginTop: 10 }}>
          <GhTailPanel onOpenStock={onOpenStock} />
          <DabanTailPanel onOpenStock={onOpenStock} />
        </div>
      </details>
    </div>
  );
}

function GhTailPanel({ onOpenStock }) {
  const [g, setG] = useState(null);
  useEffect(() => {
    let stop = false;
    api('tailgh').then((x) => { if (!stop && x) setG(x); }).catch(() => {});
    return () => { stop = true; };
  }, []);
  if (!g) return <div className="muted" style={{ fontSize: 12 }}>加载开源尾盘池…</div>;
  return (
    <div className="panel">
      <h3 style={{ margin: '0 0 6px' }}>🌇 开源六要素尾盘池</h3>
      {g.picks?.length ? (
        <table className="tbl compact">
          <thead><tr><th>分</th><th>股票</th><th>涨幅</th><th>换手</th><th>量比</th><th>均价线</th><th>行业</th></tr></thead>
          <tbody>
            {g.picks.slice(0, 5).map((s) => (
              <tr key={s.code}>
                <td className="bold">{s.score}</td>
                <td className="name"><span className="name-link" onClick={() => onOpenStock?.(s.code, s.name)}><b>{s.name}</b></span></td>
                <td className="up">{s.pct}%</td>
                <td className="muted">{s.turnover}%</td>
                <td className="muted">{s.volRatio ?? '—'}</td>
                <td className={s.onVwap === true ? 'up' : 'muted'}>{s.onVwap === true ? '✓站稳' : '—'}</td>
                <td className="muted" style={{ fontSize: 11 }}>{shortDir(s.industry)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : <div className="muted" style={{ fontSize: 12 }}>暂无候选</div>}
    </div>
  );
}

function DabanTailPanel({ onOpenStock }) {
  const [g, setG] = useState(null);
  useEffect(() => {
    let stop = false;
    api('taildaban').then((x) => { if (!stop && x) setG(x); }).catch(() => {});
    return () => { stop = true; };
  }, []);
  if (!g) return null;
  return (
    <div className="panel">
      <h3 style={{ margin: '0 0 6px' }}>🎯 涨停冷门补涨 Top3</h3>
      {g.picks?.length ? (
        <table className="tbl compact">
          <thead><tr><th>分</th><th>股票</th><th>涨幅</th><th>换手</th><th>量比</th><th>行业</th></tr></thead>
          <tbody>
            {g.picks.slice(0, 3).map((s) => (
              <tr key={s.code}>
                <td className="bold">{s.score}</td>
                <td className="name"><span className="name-link" onClick={() => onOpenStock?.(s.code, s.name)}><b>{s.name}</b></span></td>
                <td className="up">{s.pct}%</td>
                <td className="muted">{s.turnover}%</td>
                <td className="muted">{s.volRatio}</td>
                <td className="muted" style={{ fontSize: 11 }}>{shortDir(s.industry)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : <div className="muted" style={{ fontSize: 12 }}>当前无通过过滤的涨停补涨股</div>}
    </div>
  );
}
