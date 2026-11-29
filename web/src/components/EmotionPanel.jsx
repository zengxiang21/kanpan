// 情绪总览 v2：周期条 + 紧凑 6 KPI + 晋级率 + 梯队，13档分布折叠
import { fmtAmount, fmtPct, pctCls, fmtInt } from '../lib/format.js';

const LABEL_STYLE = { 亢奋: 'lab-hot', 活跃: 'lab-warm', 一般: 'lab-neutral', 偏冷: 'lab-cool', 冰点: 'lab-freeze' };
const ORDER = ['冰点', '启动', '震荡', '发酵', '高潮', '分歧', '退潮'];

export default function EmotionPanel({ tick, pools, onOpenStock }) {
  if (!tick) return <div className="empty">连接行情服务中…</div>;
  const t = tick;
  const td = t.tradingDay;
  const bjToday = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' }).replace(/-/g, '');
  const notLive = !td || td !== bjToday;
  const updStr = t.updatedAt ? new Date(t.updatedAt).toLocaleTimeString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }) : '';
  const zt = [...(pools?.zt || [])].sort((a, b) => (b.lianban || 1) - (a.lianban || 1));
  const ladder = zt.slice(0, 8);
  const dist = t.lianbanDist || {};
  const keys = Object.keys(dist).map(Number).sort((a, b) => a - b);
  const maxV = Math.max(1, ...keys.map((k) => dist[k]));
  const curStage = (t.cycleStage || '震荡').replace(/期$/, '');
  const idx = ORDER.indexOf(curStage);

  return (
    <div className="emotion">
      <div className={`data-stamp ${notLive ? 'stale' : ''}`}>
        📅 {td || '-'}{notLive ? ' · 收盘快照' : ''} · 更新 {updStr || '-'}
      </div>
      {t.iceAlert && (
        <div className="v2-strip" style={{ marginBottom: 10, borderLeft: '3px solid #58a6ff' }}>
          {t.iceAlert.level === 'extreme' ? '🧊' : '❄'} {t.iceAlert.msg}
        </div>
      )}

      {/* ① 情绪周期定位条 + 6 核心 KPI */}
      <div className="panel" style={{ marginBottom: 10 }}>
        <div className="v2-sec-head" style={{ marginBottom: 8 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span className={`label ${LABEL_STYLE[t.emotionLabel] || 'lab-neutral'}`}>{t.emotionLabel || '-'}</span>
            <b>环境 {t.env?.total ?? '-'}分 · {t.env?.label || ''}</b>
          </div>
          {t.cyclePlaybook && <span style={{ fontSize: 12, color: 'var(--accent)', fontWeight: 600 }}>{t.cyclePlaybook}</span>}
        </div>
        <div style={{ display: 'flex', gap: 3, marginBottom: 10 }}>
          {ORDER.map((sg, i) => (
            <div key={sg} style={{
              flex: 1, textAlign: 'center', padding: '5px 1px', borderRadius: 6, fontSize: 12, fontWeight: i === idx ? 700 : 400,
              background: i === idx ? 'var(--accent)' : 'var(--panel2)', color: i === idx ? '#0d1117' : 'var(--muted)',
              border: `1px solid ${i === idx ? 'var(--accent)' : 'var(--border)'}`,
            }}>{sg}</div>
          ))}
        </div>
        <div className="v2-kpi-row">
          <div className="v2-kpi"><span className="k">涨停 / 炸板</span><span className="v"><b className="up">{t.ztCount}</b> / {t.zbCount}</span><span className="s">炸板率 {t.zhaRate != null ? `${(t.zhaRate * 100).toFixed(0)}%` : '-'}</span></div>
          <div className="v2-kpi"><span className="k">最高连板</span><span className="v">{t.maxLianban || 0}板</span><span className="s">空间高度</span></div>
          <div className="v2-kpi"><span className="k">昨板溢价</span><span className={`v ${t.premium ? (t.premium.avg > 0 ? 'up' : 'down') : ''}`}>{t.premium ? `${t.premium.avg > 0 ? '+' : ''}${t.premium.avg}%` : '-'}</span><span className="s">{t.premium ? `红盘 ${t.premium.redRate}%` : '待开盘'}</span></div>
          <div className="v2-kpi"><span className="k">涨跌家数</span><span className="v"><b className="up">{fmtInt(t.advancers)}</b>/<b className="down">{fmtInt(t.decliners)}</b></span><span className="s">ARMS {t.arms != null ? t.arms.toFixed(2) : '-'} {t.armsTag?.tag || ''}</span></div>
          <div className="v2-kpi"><span className="k">两市成交</span><span className="v">{fmtAmount(t.amount2m)}</span><span className="s">{t.amountDeltaPct != null ? `较昨 ${fmtPct(t.amountDeltaPct)}` : '基准待生成'}</span></div>
          <div className="v2-kpi"><span className="k">黄 / 白线</span><span className="v"><b className={t.yellowLine >= 0 ? 'up' : 'down'}>{t.yellowLine != null ? `${t.yellowLine > 0 ? '+' : ''}${t.yellowLine}%` : '-'}</b>/<b className={t.whiteLine >= 0 ? 'up' : 'down'}>{t.whiteLine != null ? `${t.whiteLine > 0 ? '+' : ''}${t.whiteLine}%` : '-'}</b></span><span className="s">{t.yellowLine != null && t.whiteLine != null ? (t.yellowLine > t.whiteLine ? '小盘占优' : '权重护盘') : '—'}</span></div>
        </div>
      </div>

      {t.jinji?.length > 0 && (
        <div className="panel jinji-panel" style={{ marginBottom: 10 }}>
          <h3>连板晋级率</h3>
          <div className="jinji-line">
            {t.jinji.map((j) => (
              <span key={j.from} className="jinji-item">{j.from}进{j.to} <b className={j.rate >= 40 ? 'up' : j.rate >= 20 ? '' : 'down'}>{j.rate}%</b><small>({j.num}/{j.den})</small></span>
            ))}
          </div>
        </div>
      )}

      <div className="row2" style={{ marginBottom: 10 }}>
        <div className="panel" style={{ marginBottom: 0 }}>
          <h3>连板分布</h3>
          <div className="bars">
            {keys.length === 0 && <div className="empty">暂无数据</div>}
            {keys.map((k) => (
              <div className="bar-row" key={k}>
                <span className="bar-label">{k >= 10 ? '10+' : k === 1 ? '首板' : `${k}板`}</span>
                <div className="bar-track"><div className="bar-fill" style={{ width: `${(dist[k] / maxV) * 100}%` }}><em>{dist[k]}</em></div></div>
              </div>
            ))}
          </div>
        </div>
        <div className="panel" style={{ marginBottom: 0 }}>
          <h3>连板梯队 Top8</h3>
          <div className="ladder">
            {ladder.length === 0 && <div className="empty">暂无数据</div>}
            {ladder.map((s) => (
              <div className="ladder-row" key={s.code}>
                <span className={`lb ${s.lianban >= 3 ? 'lb-high' : ''}`}>{s.lianban}板</span>
                <span className="lname name-link" onClick={() => onOpenStock?.(s.code, s.name)}>{s.name}</span>
                <span className="lind">{s.industry}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {t.dist13 && (
        <details className="panel v2-fold">
          <summary>📊 全市场 13 档涨跌分布</summary>
          <div className="bars" style={{ marginTop: 8 }}>
            {t.dist13.map((b) => {
              const max = Math.max(1, ...t.dist13.map((x) => x.count));
              const w = Math.max((b.count / max) * 100, b.count > 0 ? 2 : 0);
              return (
                <div className="bar-row" key={b.label}>
                  <span className="bar-label">{b.label}</span>
                  <div className="bar-track"><div className={`bar-fill ${b.label.startsWith('跌') ? 'fill-down' : ''}`} style={{ width: `${w}%` }}>{b.count > 0 && <em>{b.count}</em>}</div></div>
                </div>
              );
            })}
          </div>
        </details>
      )}
    </div>
  );
}
