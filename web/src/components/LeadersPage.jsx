// 龙头分层 v2：顶部 4 KPI + 总龙头/龙二/分支龙头清晰分层，掉出池默认折叠
import { useEffect, useState } from 'react';
import { api, CLOUD } from '../lib/api.js';
import { devTag } from '../lib/yidong.js';

const STATUS = {
  new: { label: '新进', cls: 'lp-t-new' },
  up: { label: '升级', cls: 'lp-t-up' },
  hold: { label: '保持', cls: 'lp-t-hold' },
  down: { label: '降位', cls: 'lp-t-down' },
};

function LeaderChip({ s, onOpenStock }) {
  const st = STATUS[s.status];
  const q = s.quality || 0;
  const qCls = q >= 75 ? 'lp-q-high' : q >= 60 ? 'lp-q-mid' : 'lp-q-low';
  const dv = devTag(s);
  return (
    <button
      className="stock-chip lp-cell"
      onClick={() => onOpenStock?.(s.code, s.name)}
      title={`${s.industry || ''} · ${s.lianban}板 · 封单${s.sealFund || 0}亿 · 首封${s.firstSeal || '-'} · 质量${q}分`}
    >
      <div className="v2-chip-top">
        <b>{s.name}</b>
        <span className={`lb ${s.lianban >= 3 ? 'lb-high' : ''}`}>{s.lianban}板</span>
      </div>
      <div className="v2-chip-tags">
        <span className={`lp-q ${qCls}`}>{q}分</span>
        {s.isKawci && <em className="lp-tag lp-t-kawci">卡位</em>}
        {st && <em className={`lp-tag ${st.cls}`}>{st.label}</em>}
        {dv && <em className={`yd-badge ${dv.cls}`}>⚠{dv.text}</em>}
      </div>
      <small className="chip-line2">{s.industry || '其他'}{s.sealFund > 0 ? ` · 封${s.sealFund}亿` : ''} · 首{s.firstSeal || '-'}</small>
      {s.nextDay && <small className="lp-next">{s.nextDay.text}</small>}
    </button>
  );
}

function Tier({ title, hint, list, onOpenStock }) {
  return (
    <div className="panel" style={{ marginBottom: 10 }}>
      <h3>{title}<span className="page-tag">{hint}</span></h3>
      {list.length === 0 ? <div className="empty">暂无</div> : (
        <div className="tianti-stocks">
          {list.map((s) => <LeaderChip key={s.code} s={s} onOpenStock={onOpenStock} />)}
        </div>
      )}
    </div>
  );
}

export default function LeadersPage({ onOpenStock, embedded = false, prefetched = null }) {
  const [fetched, setFetched] = useState(null);
  useEffect(() => {
    if (prefetched) return undefined;
    const load = () => api('leaders').then((d) => d && setFetched(d)).catch(() => {});
    load();
    if (CLOUD) return undefined;
    const t = setInterval(load, 60_000);
    return () => clearInterval(t);
  }, [prefetched]);

  const data = prefetched || fetched;
  if (!data) {
    return embedded
      ? <div className="empty">龙头分层数据加载中…</div>
      : <div className="page"><h2 className="page-title">龙头分层</h2><div className="empty">加载中…</div></div>;
  }
  const { chief = [], second = [], branches = [], dropped = [], stats = {} } = data;

  const body = (
    <>
      {!embedded && (
        <h2 className="page-title">龙头分层<span className="page-tag">{data.date} · 全场最高 {data.globalMaxLianban} 板</span></h2>
      )}

      <div className="cards" style={{ marginBottom: 10 }}>
        <div className="card">
          <div className="k">空间高度</div>
          <div className="v">{data.globalMaxLianban}<small>板</small>
            {stats.heightChange !== 0 && <small style={{ marginLeft: 5, color: stats.heightChange > 0 ? 'var(--up)' : 'var(--down)' }}>{stats.heightChange > 0 ? '↑' : '↓'}{Math.abs(stats.heightChange)}</small>}
          </div>
          <div className="note">昨 {data.prevMaxLianban} 板</div>
        </div>
        <div className="card"><div className="k">卡位龙</div><div className="v" style={{ fontSize: 18 }}>{stats.kawci || '无'}</div><div className="note">{chief.length > 1 ? `同高 ${chief.length} 只最强` : '独苗'}</div></div>
        <div className="card"><div className="k">主线题材</div><div className="v" style={{ fontSize: 14 }}>{(stats.mainThemes || []).slice(0, 3).join(' · ') || '无'}</div><div className="note">{stats.themes} 题材有连板</div></div>
        <div className="card"><div className="k">断板掉出</div><div className={`v ${stats.chiefBroken ? 'down' : ''}`}>{stats.droppedCount}</div><div className="note">{stats.chiefBroken ? '总龙头断板' : '梯队正常'}</div></div>
      </div>

      {(stats.chiefBroken || (stats.gapThemes || []).length > 0) && (
        <div className="v2-strip" style={{ marginBottom: 10, borderColor: stats.chiefBroken ? 'var(--down)' : 'var(--warn)' }}>
          {stats.chiefBroken && <span className="down"><b>⚠ 总龙头断板</b>：昨 {data.prevMaxLianban} 板未晋级，慎接力</span>}
          {(stats.gapThemes || []).length > 0 && <span className="warn">梯队断层：{stats.gapThemes.join('、')}</span>}
        </div>
      )}

      <Tier title="👑 总龙头" hint={`全场最高 ${data.globalMaxLianban} 板`} list={chief} onOpenStock={onOpenStock} />
      <Tier title="🥈 龙二" hint="主线第二高度 · 补位候选" list={second} onOpenStock={onOpenStock} />

      <div className="panel" style={{ marginBottom: 10 }}>
        <h3>🌿 分支龙头<span className="page-tag">2板+ · ★为主线</span></h3>
        <table className="tbl compact">
          <thead><tr><th>题材</th><th>高度</th><th>梯队</th><th>龙头</th><th>状态</th></tr></thead>
          <tbody>
            {branches.map((b) => (
              <tr key={b.industry}>
                <td className="name">{b.isMain ? '★ ' : ''}{b.industry} <small className="muted">({b.count})</small></td>
                <td><span className={`lb ${b.maxLianban >= 3 ? 'lb-high' : ''}`}>{b.maxLianban}板</span></td>
                <td className="reasons-cell">
                  {(b.stocks || []).map((s, i) => (
                    <span key={s.code}>{i > 0 && ' · '}<span className="name-link" onClick={() => onOpenStock?.(s.code, s.name)}>{s.name}</span><small className="muted">{s.lianban}板</small></span>
                  ))}
                  {(b.gaps || []).length > 0 && <em className="lp-tag lp-t-gap" style={{ marginLeft: 5 }}>缺{b.gaps.join('/')}</em>}
                </td>
                <td>{b.leader && <><span className="name-link bold" onClick={() => onOpenStock?.(b.leader.code, b.leader.name)}>{b.leader.name}</span> <span className="muted">{b.leader.quality}分</span></>}</td>
                <td>{b.leader?.status && <em className={`lp-tag ${(STATUS[b.leader.status] || {}).cls || 'lp-t-hold'}`}>{(STATUS[b.leader.status] || {}).label || b.leader.status}</em>}</td>
              </tr>
            ))}
            {branches.length === 0 && <tr><td colSpan={5} className="empty">今日无 2 板以上股票</td></tr>}
          </tbody>
        </table>
      </div>

      {dropped.length > 0 && (
        <details className="panel v2-fold">
          <summary>昨日池内今日断板掉出（{dropped.length} 只）</summary>
          <table className="tbl compact" style={{ marginTop: 6 }}>
            <thead><tr><th>股票</th><th>题材</th><th>昨高</th><th>原层级</th><th>昨封单</th></tr></thead>
            <tbody>
              {dropped.map((d) => (
                <tr key={d.code} className={d.wasTop ? 'row-today' : ''}>
                  <td className="name"><span className="name-link" onClick={() => onOpenStock?.(d.code, d.name)}>{d.name}</span>{d.wasTop && <em className="lp-tag lp-t-gap" style={{ marginLeft: 5 }}>最高断</em>}</td>
                  <td className="muted">{d.industry}</td>
                  <td><span className="lb lb-high">{d.lianban}板</span></td>
                  <td className="muted">{({ chief: '总龙头', second: '龙二', branch: '分支' })[d.wasTier] || '-'}</td>
                  <td className="muted">{d.sealFund}亿</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}
    </>
  );

  return embedded ? body : <div className="page">{body}</div>;
}
