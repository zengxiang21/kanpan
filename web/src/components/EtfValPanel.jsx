// ETF 买入方案面板（2026-11-16）：行业主题 ETF 全景——长线五档（分位/回撤/年线）× 短线信号 join
// 方案：短线三买点（低吸买/突破买/回踩到位，来自 ETF作战顺势表实时信号）+ 长线五档（红利同款规则）
// 逆势埋伏 = YTD 倒数 + 拥挤度分位低 + 国家未来产业方向
import { useEffect, useMemo, useState } from 'react';
import { api } from '../lib/api.js';

export default function EtfValPanel({ onOpenStock, shortRows }) {
  const [d, setD] = useState(null);
  const [cat, setCat] = useState('');
  const [onlyAmbush, setOnlyAmbush] = useState(false);
  const [onlyBuy, setOnlyBuy] = useState(false);
  const [sort, setSort] = useState('ytd');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const load = () => api('etfval').then((x) => x && !x.error && setD(x)).finally(() => setLoading(false));
    load();
    const t = setInterval(load, 300_000);
    return () => clearInterval(t);
  }, []);

  // 短线信号 join（顺势表实时分时信号）
  const shortMap = useMemo(() => {
    const m = new Map();
    for (const r of shortRows || []) m.set(r.code, r);
    return m;
  }, [shortRows]);

  const rows = useMemo(() => {
    let list = d?.rows || [];
    if (cat) list = list.filter((r) => r.cat === cat);
    if (onlyAmbush) list = list.filter((r) => r.ambush);
    if (onlyBuy) list = list.filter((r) => r.p3y != null && r.p3y <= 40);
    const key = {
      ytd: (r) => r.ytd ?? 0,
      p3y: (r) => r.p3y ?? 0,
      crowd: (r) => -(r.crowdPct ?? 999),
      ambush: (r) => (r.ambush ? 1 : 0) * 1000 + (r.ytd ?? 0),
    }[sort] || ((r) => r.ytd ?? 0);
    return [...list].sort((a, b) => key(b) - key(a));
  }, [d, cat, onlyAmbush, onlyBuy, sort]);

  const cats = useMemo(() => [...new Set((d?.rows || []).map((r) => r.cat))].sort(), [d]);
  const ambushRows = (d?.rows || []).filter((r) => r.ambush);

  return (
    <div>
      {/* 方案说明（两层） */}
      <div className="panel" style={{ marginBottom: 12 }}>
        <h3>📋 ETF 买入方案<span className="page-tag">短线做波段 · 长线做位置 · 两层各管各的</span></h3>
        <table className="tbl compact">
          <tbody>
            <tr><td className="muted" style={{ width: 90 }}>短线（天~周）</td><td style={{ fontSize: 12 }}><b>三买点</b>：<b className="up">低吸买</b>（低于分时均价 ≥0.8% 且止跌，贴线挂单）· <b className="up">突破买</b>（放量上穿均价线，回踩不破加仓）· <b className="up">回踩低吸</b>（强势后缩量回踩 2~8% 站稳 MA10）。铁律：破均价线/-3% 无条件走；高位拥挤不追第一笔。信号见「顺势跟强」表实时列。</td></tr>
            <tr><td className="muted">长线（月~年）</td><td style={{ fontSize: 12 }}><b>五档位置</b>（下表，按近3年价格分位+回撤+年线）：🟢≤20%或回撤≥30% → <b>一次性买入</b>（2~3 笔建仓 70%+余额定投）；🟢20~40% → <b>定投加倍</b>；🟡40~70% → 常规定投；🟠70~85% → 减半只收息；🔴&gt;85% → 停买持有。长线仓位与短线仓位分开记账。</td></tr>
            <tr><td className="muted">逆势埋伏</td><td style={{ fontSize: 12 }}>YTD 倒数 + 拥挤度分位低 + 国家未来产业方向（半导体/AI/算力/机器人/低空/创新药/商业航天/固态电池等）→ 小仓位左侧试探，<b>右侧信号出现才加码</b>。冷门≠马上涨，用时间换空间。</td></tr>
          </tbody>
        </table>
      </div>

      {/* 逆势埋伏专区 */}
      {ambushRows.length > 0 && (
        <div className="panel" style={{ marginBottom: 12, borderColor: 'rgba(240,136,62,.6)' }}>
          <h3>🔦 逆势埋伏候选<span className="page-tag">YTD 倒数 + 拥挤度低 + 国家产业方向 · 左侧小仓试探 · {ambushRows.length} 只</span></h3>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {ambushRows.slice(0, 20).map((r) => (
              <span key={r.code} className="yd-badge yd-warn" title={`YTD ${r.ytd}% · 拥挤度 ${r.crowdPct}% · ${r.cat}`}>
                {r.name} YTD{r.ytd}% · 拥挤{r.crowdPct}%
              </span>
            ))}
          </div>
          <div className="hint" style={{ fontSize: 10 }}>埋伏 ≠ 马上涨：拥挤度低说明没人抢、预期差在，用定投的方式分批建仓，等产业催化或右侧信号再加。</div>
        </div>
      )}

      {/* 全景表 */}
      <div className="panel" style={{ marginBottom: 12 }}>
        <h3>📊 行业主题 ETF 全景<span className="page-tag">{d?.universe || 0} 只 · 长线买点区 {d?.buyZoneCount || 0} · 逆势候选 {d?.ambushCount || 0} · 数据日 {d?.day || '—'}{d?.cached ? '（当日缓存）' : ''}</span></h3>
        <div className="toolbar" style={{ flexWrap: 'wrap', gap: 6, marginBottom: 8 }}>
          <select className="date-select" value={cat} onChange={(e) => setCat(e.target.value)} style={{ maxWidth: 130 }}>
            <option value="">全部行业</option>
            {cats.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
          <button className={`mini ${onlyAmbush ? 'active-mini' : ''}`} onClick={() => setOnlyAmbush(!onlyAmbush)}>只看逆势埋伏</button>
          <button className={`mini ${onlyBuy ? 'active-mini' : ''}`} onClick={() => setOnlyBuy(!onlyBuy)}>只看长线买点(≤40%)</button>
          <button className={`mini ${sort === 'ytd' ? 'active-mini' : ''}`} onClick={() => setSort('ytd')}>YTD↑倒数</button>
          <button className={`mini ${sort === 'p3y' ? 'active-mini' : ''}`} onClick={() => setSort('p3y')}>分位↑便宜</button>
          <button className={`mini ${sort === 'crowd' ? 'active-mini' : ''}`} onClick={() => setSort('crowd')}>拥挤度↓</button>
        </div>
        {loading && !d ? <div className="empty">全景构建中（首次约 30~40 秒，之后当日缓存秒开）…</div> : (
          <table className="tbl compact">
            <thead><tr><th>ETF</th><th>行业</th><th>现价</th><th>YTD</th><th>3年分位</th><th>拥挤度</th><th>回撤250</th><th>长线档位</th><th>短线信号</th><th>短线打法提示</th></tr></thead>
            <tbody>
              {rows.slice(0, 100).map((r) => {
                const sr = shortMap.get(r.code);
                return (
                  <tr key={r.code} className={r.ambush ? 'row-up' : ''}>
                    <td className="name">
                      <span className="name-link" onClick={() => onOpenStock?.(r.code, r.name)}>{r.name}</span><small> {r.code}</small>
                      {r.future && <em className="yd-badge yd-info" style={{ fontSize: 9, marginLeft: 3 }} title="国家未来产业方向（十五五/新质生产力）">未来产业</em>}
                    </td>
                    <td className="muted" style={{ fontSize: 11 }}>{r.cat}</td>
                    <td className="bold">{r.price ?? '—'}</td>
                    <td className={(r.ytd ?? 0) >= 0 ? 'up' : 'down bold'}>{r.ytd != null ? (r.ytd > 0 ? '+' : '') + r.ytd + '%' : '—'}</td>
                    <td className="bold" style={{ color: r.p3y != null && r.p3y <= 20 ? 'var(--up)' : r.p3y > 85 ? 'var(--down)' : undefined }}>{r.p3y != null ? r.p3y + '%' : '—'}</td>
                    <td className="muted" style={{ fontSize: 12 }}>{r.crowdPct != null ? r.crowdPct + '%' : '—'}</td>
                    <td className={r.dd250 < 0 ? 'down' : 'up'} style={{ fontSize: 12 }}>{r.dd250 != null ? r.dd250 + '%' : '—'}</td>
                    <td style={{ fontSize: 12, whiteSpace: 'nowrap' }}>{r.level}</td>
                    <td>{sr?.signal ? <em className={'yd-badge ' + (sr.signal.includes('买') ? 'yd-severe' : sr.signal === '观望' ? 'yd-info' : 'yd-warn')}>{sr.signal}</em> : <span className="muted" style={{ fontSize: 11 }}>不在顺势池</span>}</td>
                    <td style={{ fontSize: 11, color: 'var(--muted)' }}>{r.shortHint}</td>
                  </tr>
                );
              })}
              {!rows.length && !loading && <tr><td colSpan={10} className="empty">无匹配（行业筛选/数据构建中）</td></tr>}
            </tbody>
          </table>
        )}
        <div className="hint" style={{ fontSize: 10 }}>{d?.note} 短线信号=顺势表实时分时判定（本面板只读 join，不在顺势池的票无信号）。⚠ 方案为研究框架，不构成投资建议。</div>
      </div>
    </div>
  );
}
