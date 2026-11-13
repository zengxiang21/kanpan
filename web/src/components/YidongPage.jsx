// 异动提醒独立页（2026-11-08 参考同花顺「异动提醒」三段式）：
// 严重异动（临近核查线+已触发）/ 热门股偏离值（偏离榜）/ 重点监控（监管期+历史）
// 规则线：10日累计偏离+100%、30日累计偏离+200%（偏离值≈涨幅的保守口径）
import { useEffect, useState } from 'react';
import { api } from '../lib/api.js';

const TABS = [
  ['severe', '严重异动'],
  ['hot', '热门股偏离值'],
  ['monitor', '重点监控'],
];

const fmtD8 = (d) => (d && d.length === 8 ? d.slice(0, 4) + '-' + d.slice(4, 6) + '-' + d.slice(6, 8) : d || '—');

// 可转债标识（2026-11-11：转债与股票适用同一套 10日/30日 异常波动规则线，一并纳入扫描）
const BondTag = () => <em className="lb lb-high" style={{ marginLeft: 4, fontSize: 10 }} title="可转债（T+0，与股票同一套 10日/30日 异常波动规则线）">转债</em>;

function TrigRow({ x, onOpenStock }) {
  return (
    <tr>
      <td className="name">
        <span className="name-link" onClick={() => onOpenStock?.(x.code, x.name)}>{x.name}</span>
        <small>{x.code}</small>
        {x.kind === 'bond' && <BondTag />}
      </td>
      <td className="bold" style={{ color: x.trigGain != null && x.trigGain <= 8 ? '#f85151' : '#f0883e' }}>{x.trigGain != null ? `再涨${x.trigGain}%` : '—'}</td>
      <td className="muted" style={{ fontSize: 11 }}>{x.trigGainTom != null ? `明日${x.trigGainTom}%` : '—'}</td>
      <td className="muted">{x.trigPrice ?? '—'}</td>
      <td><span className="muted" style={{ fontSize: 11 }}>{x.trigRule || '—'}</span></td>
      <td className="muted" style={{ fontSize: 11 }}>{x.dev10 != null ? x.dev10 + '%' : '—'} / {x.dev30 != null ? x.dev30 + '%' : '—'}</td>
      <td>{x.lims}</td>
    </tr>
  );
}

function TrigTable({ rows, onOpenStock }) {
  return (
    <table className="tbl compact">
      <thead><tr><th>股票</th><th>距触发涨幅</th><th>明日口径</th><th>触发价</th><th>规则线</th><th>10日/30日累计</th><th>近10日板数</th></tr></thead>
      <tbody>
        {rows.map((x) => <TrigRow key={x.code} x={x} onOpenStock={onOpenStock} />)}
        {rows.length === 0 && <tr><td colSpan={7} className="empty">暂无（历史库就绪后每分钟自动扫）</td></tr>}
      </tbody>
    </table>
  );
}

export default function YidongPage({ onOpenStock }) {
  const [d, setD] = useState(null);
  const [tab, setTab] = useState('severe');
  useEffect(() => {
    const load = () => api('yidong').then((x) => x && setD(x)).catch(() => {});
    load();
    const t = setInterval(load, 60_000);
    return () => clearInterval(t);
  }, []);

  const near = d?.near || [];
  const triggered = d?.triggered || [];
  const trigHist = d?.monitorHistory || [];
  const hot = d?.hot || [];
  const monitor = d?.monitor || [];

  return (
    <div className="page">
      <h2 className="page-title">
        ⚠ 异动提醒
        <span className="page-tag">严重异动双规则线 · 数据日 {fmtD8(d?.day)}</span>
        <label className="auto-label">每60秒自动刷新</label>
      </h2>

      <div className="toolbar" style={{ flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
        {TABS.map(([k, label]) => (
          <button key={k} className={`mini ${tab === k ? 'active-mini' : ''}`} onClick={() => setTab(k)}>{label}</button>
        ))}
        <span className="flex-sp" />
        <span className="muted" style={{ fontSize: 11 }}>临近核查 {near.length} · 已触发 {triggered.length} · 监管期 {monitor.length}</span>
      </div>

      {tab === 'severe' && (
        <>
          <div className="panel" style={{ marginBottom: 12 }}>
            <h3>距严重异动触发 ≤15% 的个股<span className="page-tag">10日100% / 30日200% 取先到 · 再涨一点就停牌核查</span></h3>
            <TrigTable rows={near} onOpenStock={onOpenStock} />
            <div className="hint" style={{ fontSize: 10 }}>
              距触发涨幅 = 从现价再涨多少触发严重异动（偏离值≈涨幅的保守口径，未减基准指数）。触发价 = 现价×(1+距触发涨幅)。
              持仓逼近此线的票提前降仓，接力票直接回避——触发后常见停牌核查/窗口指导。
            </div>
          </div>
          <div className="panel" style={{ marginBottom: 12 }}>
            <h3>已触发严重异动（当前在线）<span className="page-tag">10日≥100% 或 30日≥200%</span></h3>
            {triggered.length > 0 ? (
              <table className="tbl compact">
                <thead><tr><th>股票</th><th>10日累计</th><th>30日累计</th><th>近10日板数</th></tr></thead>
                <tbody>
                  {triggered.map((x) => (
                    <tr key={x.code}>
                      <td className="name"><span className="name-link" onClick={() => onOpenStock?.(x.code, x.name)}>{x.name}</span><small>{x.code}</small>
        {x.kind === 'bond' && <BondTag />}</td>
                      <td className="down bold">{x.dev10}%</td>
                      <td className="down bold">{x.dev30}%</td>
                      <td>{x.lims}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : <div className="empty">当前无在线触发的票</div>}
          </div>
          <div className="panel" style={{ marginBottom: 12 }}>
            <h3>历史触发记录<span className="page-tag">触发后转入重点监控（自算口径）</span></h3>
            {trigHist.length > 0 ? (
              <table className="tbl compact">
                <thead><tr><th>股票</th><th>触发日</th><th>规则线</th><th>触发时偏离</th><th>监控期</th></tr></thead>
                <tbody>
                  {trigHist.map((x) => (
                    <tr key={x.code}>
                      <td className="name"><span className="name-link" onClick={() => onOpenStock?.(x.code, x.name)}>{x.name}</span><small>{x.code}</small>
        {x.kind === 'bond' && <BondTag />}{x.manual && <em className="lp-tag lp-t-kawci" style={{ marginLeft: 4 }}>公告</em>}</td>
                      <td className="muted">{fmtD8(x.date)}</td>
                      <td className="muted" style={{ fontSize: 11 }}>{x.rule}</td>
                      <td className="muted">{x.devAt != null ? x.devAt + '%' : '—'}</td>
                      <td className="muted" style={{ fontSize: 11 }}>{fmtD8(x.start)} → {fmtD8(x.end)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : <div className="empty">暂无触发记录（跨越规则线的票自动记入）</div>}
          </div>
        </>
      )}

      {tab === 'hot' && (
        <div className="panel" style={{ marginBottom: 12 }}>
          <h3>热门股偏离值<span className="page-tag">全市场 · 按 10日/30日 偏离降序</span></h3>
          <table className="tbl compact">
            <thead><tr><th>股票</th><th>距触发涨幅</th><th>偏离值(归一)</th><th>10日累计</th><th>30日累计</th><th>规则线</th><th>近10日板数</th></tr></thead>
            <tbody>
              {hot.map((x) => (
                <tr key={x.code}>
                  <td className="name"><span className="name-link" onClick={() => onOpenStock?.(x.code, x.name)}>{x.name}</span><small>{x.code}</small>
        {x.kind === 'bond' && <BondTag />}</td>
                  <td className="bold" style={{ color: x.trigGain != null && x.trigGain <= 8 ? '#f85151' : '#f0883e', fontSize: 13 }}>{x.trigGain != null ? `再涨${x.trigGain}%` : '已过线'}</td>
                  <td className="bold" style={{ color: x.hotDev >= 88 ? '#f85151' : x.hotDev >= 60 ? '#f0883e' : undefined }}>{x.hotDev}%</td>
                  <td className="up">{x.dev10}%</td>
                  <td className="up">{x.dev30}%</td>
                  <td><span className="muted" style={{ fontSize: 11 }}>{x.trigRule || '—'}</span></td>
                  <td>{x.lims}</td>
                </tr>
              ))}
              {hot.length === 0 && <tr><td colSpan={7} className="empty">暂无（偏离值≥35% 入榜）</td></tr>}
            </tbody>
          </table>
          <div className="hint" style={{ fontSize: 10 }}>
            偏离值 = 归一到 100% 尺度的累计涨幅（30日÷2 折算），保守口径未减基准指数——同花顺口径会减指数，极端行情下我们的数字略小。
            距触发涨幅 = 再涨多少破线；「已过线」= 已触发，转入重点监控页。
          </div>
        </div>
      )}

      {tab === 'monitor' && (
        <>
          <div className="panel" style={{ marginBottom: 12 }}>
            <h3>监管期证券<span className="page-tag">公告/触发次日起 10 自然日 · {monitor.length} 只在册</span></h3>
            {monitor.length > 0 ? (
              <table className="tbl compact">
                <thead><tr><th>股票</th><th>监控开始</th><th>监控结束</th><th>规则</th><th>来源</th></tr></thead>
                <tbody>
                  {monitor.map((m) => (
                    <tr key={m.code + (m.rule || '')}>
                      <td className="name"><span className="name-link" onClick={() => onOpenStock?.(m.code, m.name)}>{m.name}</span><small>{m.code}</small></td>
                      <td className="muted">{fmtD8(m.start)}</td>
                      <td className="down bold">{fmtD8(m.end)}</td>
                      <td className="muted" style={{ fontSize: 11 }}>{m.rule || '—'}</td>
                      <td className="muted" style={{ fontSize: 11 }}>
                        {m.source === 'ann' ? '✓ 交易所公告(自动抓取)' : m.manual ? '交易所公告(手工)' : '自算(触发推导)'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : <div className="empty">当前无监管期内的票</div>}
            <div className="hint" style={{ fontSize: 10 }}>
              监管期三来源（按权威度排序）：<b>① 交易所公告自动抓取</b>（东财公告接口每日拉「异常波动」类公告，公告日次日起 10 自然日）；
              ② 手工名单 server/data/yidong-manual.json（code/startDate/endDate/note）；③ 自算推导（我方检出跨越严重异动线）。
              公告条目在收盘异动榜/竞价雷达会挂「监管期至xx」徽标。
            </div>
          </div>
          <div className="panel" style={{ marginBottom: 12 }}>
            <h3>历史监管证券<span className="page-tag">监控期已结束</span></h3>
            {trigHist.length > 0 ? (
              <table className="tbl compact">
                <thead><tr><th>股票</th><th>触发日</th><th>监控期</th><th>规则线</th></tr></thead>
                <tbody>
                  {trigHist.map((x) => (
                    <tr key={x.code}>
                      <td className="name muted"><span className="name-link" onClick={() => onOpenStock?.(x.code, x.name)}>{x.name}</span><small>{x.code}</small>
        {x.kind === 'bond' && <BondTag />}</td>
                      <td className="muted">{fmtD8(x.date)}</td>
                      <td className="muted" style={{ fontSize: 11 }}>{fmtD8(x.start)} → {fmtD8(x.end)}</td>
                      <td className="muted" style={{ fontSize: 11 }}>{x.rule}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : <div className="empty">暂无</div>}
          </div>
        </>
      )}
    </div>
  );
}
