// LOF 套利监控（2026-11-13 集成用户自有项目 zengxiang21/lof-monitor 的策略）
// 六关筛选（原五关 + 份额Δ硬门/溢价带/周五门等胜率改进）· Top3 申购计划 · T+2 回测战绩
import { useEffect, useState } from 'react';
import { api } from '../lib/api.js';

const GATE_LABELS = { prem: '溢价带', sgzt: '申购', amt: '流动性', nav: '净值鲜', share: '份额Δ', calendar: '周五门' };

function GateBadge({ gates }) {
  const fail = Object.entries(gates || {}).filter(([, v]) => !v);
  if (!fail.length) return <em className="yd-badge yd-severe">六关全过</em>;
  return (
    <span style={{ fontSize: 10 }}>
      {fail.map(([k]) => <em key={k} className="yd-badge" style={{ background: 'rgba(248,81,73,.15)', color: '#f85152', marginRight: 3 }}>✗{GATE_LABELS[k] || k}</em>)}
    </span>
  );
}

export default function LofPage() {
  const [d, setD] = useState(null);
  const [q, setQ] = useState('');
  const [sort, setSort] = useState('prem');
  const [onlyOk, setOnlyOk] = useState(false);
  const [onlyWatch, setOnlyWatch] = useState(false);
  const [watch, setWatch] = useState(() => { try { return JSON.parse(localStorage.getItem('lof-watch') || '[]'); } catch { return []; } });
  const toggleWatch = (code) => {
    setWatch((w) => {
      const next = w.includes(code) ? w.filter((x) => x !== code) : [...w, code];
      try { localStorage.setItem('lof-watch', JSON.stringify(next)); } catch { /* 忽略 */ }
      return next;
    });
  };
  useEffect(() => {
    const load = () => api('lofmon').then((x) => x && !x.error && setD(x)).catch(() => {});
    load();
    const t = setInterval(load, 60_000);
    return () => clearInterval(t);
  }, []);

  let rows = d?.rows || [];
  if (q.trim()) {
    const k = q.trim().toLowerCase();
    rows = rows.filter((r) => (r.name || '').toLowerCase().includes(k) || r.code.includes(k));
  }
  if (onlyOk) rows = rows.filter((r) => r.ok);
  if (onlyWatch) rows = rows.filter((r) => watch.includes(r.code));
  if (sort === 'prem') rows = [...rows].sort((a, b) => (b.prem ?? -99) - (a.prem ?? -99));
  if (sort === 'amount') rows = [...rows].sort((a, b) => (b.amountYi || 0) - (a.amountYi || 0));
  if (sort === 'share') rows = [...rows].sort((a, b) => (b.shareChg ?? -99) - (a.shareChg ?? -99));
  const th = d?.thresholds || {};
  const bt = d?.backtest;

  return (
    <div className="page">
      <h2 className="page-title">
        🧃 LOF 套利
        <span className="page-tag">申购按净值 · T+2 开盘卖出赚溢价 · 数据日 {d?.day || '—'} · 份额数据 {d?.sharesDate || '—'}</span>
        <label className="auto-label">每60秒自动刷新</label>
      </h2>

      {/* 今日精选（14:45 生成，15:00 前申购） */}
      <div className="panel" style={{ marginBottom: 12, borderColor: d?.pick?.screened ? 'var(--up)' : 'var(--border)' }}>
        <h3>🎯 今日套利精选<span className="page-tag">{d?.pick ? `过关 ${d.pick.passed} 只 · 大盘档位 ${d.pick.envLevel || '—'}` : '14:45 生成'}</span></h3>
        {!d?.pick ? (
          <div className="empty">今日精选尚未生成（每交易日 14:45 自动跑一次；此刻下方全景表可先看溢价）</div>
        ) : (
          <>
            {d.pick.envBlock && <div className="hint" style={{ color: '#f85152' }}>⛔ 大盘 {d.pick.envLevel} 档禁手：T+2 持有期跨两天，恐慌中溢价收敛更快，今日不申购。</div>}
            {d.pick.calendarNote && <div className="hint" style={{ color: '#f0883e' }}>📅 {d.pick.calendarNote}</div>}
            {(d.pick.rows || []).length === 0 && !d.pick.envBlock && <div className="empty">今日无六关全过的标的（溢价带 {th.premMin}~{th.premMax}% 内 + 申购开放 + 流动性 + 净值新鲜 + 份额Δ≤+{th.shareCrowd}%）</div>}
            {(d.pick.rows || []).map((r) => (
              <div key={r.code} className="panel" style={{ marginBottom: 8, padding: '8px 12px', borderColor: r.rank === 1 && d.pick.screened ? 'var(--up)' : 'var(--border)' }}>
                <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap' }}>
                  <b style={{ fontSize: 17 }}>{r.rank === 1 ? '🥇 ' : r.rank === 2 ? '🥈 ' : '🥉 '}{r.name}</b>
                  <small>{r.code} · {r.cat}</small>
                  <span className="up bold" style={{ fontSize: 15 }}>溢价 {r.prem}%</span>
                  <span className="muted" style={{ fontSize: 12 }}>预估净赚 {+((r.prem - (th.feePct || 0.18))).toFixed(2)}%（未计两日波动）</span>
                  {r.shareChg != null && <span className={r.shareChg > 3 ? 'down' : 'muted'} style={{ fontSize: 12 }}>份额Δ{r.shareChg > 0 ? '+' : ''}{r.shareChg}%</span>}
                </div>
                <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 3 }}>{r.plan}</div>
              </div>
            ))}
            <div className="hint" style={{ fontSize: 10 }}>执行纪律：14:30 复核溢价（估算溢价≥申购时溢价未收敛）→ 15:00 前申购 → T+2 开盘卖出。溢价本质是"净值追不上价格"，任何风吹草动都会让它当天收敛——所以溢价带、份额Δ、周五门比溢价本身更重要。</div>
          </>
        )}
      </div>

      {/* 全景表 */}
      <div className="panel" style={{ marginBottom: 12 }}>
        <h3>📊 全市场 LOF 溢价全景<span className="page-tag">{d?.universe || 0} 只（份额表） · 行情覆盖 {d?.quotesCount || 0} · 过关 {d?.okRows || 0}</span></h3>
        <div className="toolbar" style={{ flexWrap: 'wrap', gap: 6, marginBottom: 8 }}>
          <input className="date-select" style={{ flex: 1, minWidth: 130 }} placeholder="搜索名称/代码" value={q} onChange={(e) => setQ(e.target.value)} />
          <button className={`mini ${sort === 'prem' ? 'active-mini' : ''}`} onClick={() => setSort('prem')}>溢价↓</button>
          <button className={`mini ${sort === 'amount' ? 'active-mini' : ''}`} onClick={() => setSort('amount')}>成交额↓</button>
          <button className={`mini ${sort === 'share' ? 'active-mini' : ''}`} onClick={() => setSort('share')}>份额Δ↓</button>
          <button className={`mini ${onlyOk ? 'active-mini' : ''}`} onClick={() => setOnlyOk(!onlyOk)}>只看过关</button>
          <button className={`mini ${onlyWatch ? 'active-mini' : ''}`} onClick={() => setOnlyWatch(!onlyWatch)}>自选({watch.length})</button>
        </div>
        <table className="tbl compact">
          <thead><tr><th style={{ width: 24 }}>☆</th><th>LOF</th><th>类</th><th>现价</th><th>涨幅</th><th>成交(亿)</th><th>T-1净值</th><th>溢价</th><th>申购状态</th><th>份额Δ%</th><th>六关</th></tr></thead>
          <tbody>
            {rows.slice(0, 120).map((r) => (
              <tr key={r.code} className={r.ok ? 'row-up' : ''}>
                <td><span className="name-link" style={{ color: watch.includes(r.code) ? '#f7a354' : 'var(--muted)' }} onClick={() => toggleWatch(r.code)} title="加入/移出本机自选">{watch.includes(r.code) ? '★' : '☆'}</span></td>
                <td className="name"><b>{r.name}</b><small> {r.code}</small></td>
                <td className="muted" style={{ fontSize: 11 }}>{r.cat === 'QDII/商品' ? <em className="yd-badge yd-warn" style={{ fontSize: 10 }}>QDII</em> : r.cat}</td>
                <td className="bold">{r.price}</td>
                <td className={r.pct >= 0 ? 'up' : 'down'}>{r.pct != null ? r.pct.toFixed(2) + '%' : '—'}</td>
                <td className="muted">{r.amountYi ?? '—'}</td>
                <td className="muted" style={{ fontSize: 11 }}>{r.nav ?? '—'}{r.navLag != null && r.navLag > 0 ? <small> (滞{r.navLag}天)</small> : null}</td>
                <td className={r.prem != null && r.prem >= th.premMin && r.prem <= th.premMax ? 'up bold' : r.prem > th.premMax ? 'down bold' : ''} style={{ fontSize: 13 }}>{r.prem != null ? r.prem.toFixed(2) + '%' : '—'}</td>
                <td className="muted" style={{ fontSize: 11 }}>{r.sgzt || '—'}</td>
                <td className={r.shareChg > th.shareCrowd ? 'down bold' : 'muted'} style={{ fontSize: 12 }}>{r.shareChg != null ? (r.shareChg > 0 ? '+' : '') + r.shareChg : '—'}</td>
                <td><GateBadge gates={r.gates} /></td>
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={10} className="empty">数据加载中或无匹配（份额/净值首次抓取约 1~2 分钟）</td></tr>}
          </tbody>
        </table>
        <div className="hint" style={{ fontSize: 10 }}>溢价 = 现价 ÷ T-1 官方净值 − 1（盘中估算溢价/β 校准为原项目 P1 能力，暂用官方口径更诚实）；份额Δ = 最新数据日 vs 上一数据日（交易所收盘清算后更新，盘中看的是昨日值）；QDII/商品类净值滞后 1~2 天属正常，溢价含时差水分需收紧判定。</div>
      </div>

      {/* 回测战绩 */}
      {bt && (bt.days || 0) > 0 && (
        <div className="panel" style={{ marginBottom: 12 }}>
          <h3>📈 信号回测<span className="page-tag">每日 14:45 存档 → 申购成本=信号日官方净值 → T+2 开盘卖回填</span></h3>
          <div className="cards">
            <div className="card"><div className="k">存档天数</div><div className="v">{bt.days}</div><div className="note">信号 {bt.n} 笔</div></div>
            <div className="card"><div className="k">T+2 胜率</div><div className="v">{bt.winRate != null ? bt.winRate + '%' : '—'}</div><div className="note">净收益&gt;0 占比</div></div>
            <div className="card"><div className="k">平均净收</div><div className="v">{bt.avgNet != null ? (bt.avgNet > 0 ? '+' : '') + bt.avgNet + '%' : '—'}</div><div className="note">毛利均 {bt.avgGross != null ? (bt.avgGross > 0 ? '+' : '') + bt.avgGross + '%' : '—'}（扣费 {th.feePct}%）</div></div>
            <div className="card"><div className="k">T+2 冲高≥5%</div><div className="v">{bt.high5Rate != null ? bt.high5Rate + '%' : '—'}</div><div className="note">开盘前冲高可接的机会</div></div>
          </div>
          {(bt.best || bt.worst) && <div className="hint" style={{ fontSize: 11 }}>最好 {bt.best ? `${bt.best.name} ${bt.best.day.slice(4,6)}/${bt.best.day.slice(6,8)} +${bt.best.net}%` : '—'} · 最差 {bt.worst ? `${bt.worst.name} ${bt.worst.day.slice(4,6)}/${bt.worst.day.slice(6,8)} ${bt.worst.net}%` : '—'}</div>}
          {bt.legacy && (
            <div className="cards" style={{ marginTop: 8 }}>
              <div className="card" style={{ borderColor: 'var(--up)' }}><div className="k">本模块六关 · 胜率</div><div className="v">{bt.winRate != null ? bt.winRate + '%' : '—'}</div><div className="note">均净收 {bt.avgNet != null ? (bt.avgNet > 0 ? '+' : '') + bt.avgNet + '%' : '—'} · {bt.n} 笔</div></div>
              <div className="card"><div className="k">你原五关 · 胜率（对照）</div><div className="v">{bt.legacy.winRate}%</div><div className="note">均净收 {bt.legacy.avgNet > 0 ? '+' : ''}{bt.legacy.avgNet}% · {bt.legacy.n} 笔 · 两条规则每天同跑</div></div>
            </div>
          )}
          {bt.byCat && Object.keys(bt.byCat).length > 0 && (
            <div className="hint" style={{ fontSize: 11 }}>
              分层胜率：{Object.entries(bt.byCat).map(([k, c]) => `${k} ${c.winRate}%（${c.n}笔 均${c.avgNet > 0 ? '+' : ''}${c.avgNet}%）`).join(' · ')} —— QDII/商品 与 A股 LOF 特性不同，分开看
            </div>
          )}
          <div className="hint" style={{ fontSize: 10 }}>T+2 开盘卖出是策略定义的卖出价，实际可挂开盘集合竞价；样本随存档积累，历史不代表未来。</div>
        </div>
      )}

      {/* 胜率改进说明（相对你原项目的差异） */}
      <div className="panel" style={{ marginBottom: 12 }}>
        <h3>🧪 相对你原项目（五关）的胜率改进<span className="page-tag">zengxiang21/lof-monitor 策略移植 + 六关强化</span></h3>
        <table className="tbl compact">
          <thead><tr><th>项</th><th>原五关</th><th>本模块六关</th><th>为什么</th></tr></thead>
          <tbody>
            <tr><td className="name">份额Δ</td><td>&gt;+5% 仅降权 1 分（溢价 5% 的票带着 +8% 份额Δ照样 TOP1）</td><td><b className="down">硬门：&gt;+5% 直接出局</b></td><td>份额激增=套利资金已涌入，T+2 大家一起卖，溢价必然收敛——最强领先指标不该只是扣分</td></tr>
            <tr><td className="name">溢价上限</td><td>≥2% 不封顶（10%+ 炒作盘照样入选）</td><td><b>带内 2~6%</b></td><td>高溢价多靠小资金拉出来，申购潮一进来 T+1~T+2 就收敛；6% 以上是"看着香、接进去闷"</td></tr>
            <tr><td className="name">周五门</td><td>无（周五申购 T+2=下周二，多扛周末）</td><td><b>周五不出手</b></td><td>两天额外隔夜 = 两天系统性风险，A 股隔夜负收益有学术统计</td></tr>
            <tr><td className="name">大盘环境</td><td>无</td><td><b>freeze 档禁手</b></td><td>恐慌期溢价收敛更快、T+2 波动吞掉溢价</td></tr>
            <tr><td className="name">仓位</td><td>每日单票 TOP1 全仓</td><td><b>Top3 各 1/3</b></td><td>单票方差大，分散降回撤</td></tr>
            <tr><td className="name">净值口径</td><td>估算溢价优先（fundgz 接口已死，靠 β 校准）</td><td><b>T-1 官方净值（诚实口径）</b></td><td>估算接口已关停；官方净值滞后但真实，QDII 类滞后收紧 + 标注</td></tr>
          </tbody>
        </table>
        <div className="hint" style={{ fontSize: 10 }}>回测卡片会随存档积累给出新旧规则的实际胜率对比——让数据说话，别信感觉。原项目的盘中 β 校准估算溢价、申购限额具体数值跟踪为 P1 待移植项。</div>
      </div>

      <div className="hint" style={{ fontSize: 11, borderLeft: '3px solid var(--border)', padding: '6px 10px' }}>
        ⚠️ 免责：LOF 溢价套利存在 资金占用（T+2）、溢价收敛、关门（暂停申购）三重风险；溢价 = 别人愿意多付的钱，它消失的速度经常比你卖出的速度快。本页只做信号与提醒，不构成投资建议。
      </div>
    </div>
  );
}
