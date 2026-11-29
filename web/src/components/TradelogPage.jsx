// 交易日志 v2：持仓与流水置顶，录入表单按需展开，权益曲线与胜率分析切 Tab 独立呈现
import { useEffect, useRef, useState } from 'react';
import echarts from '../lib/echarts.js';
import { api, postApi } from '../lib/api.js';
import { useRiskMap, RiskBubble } from '../lib/risk.jsx';

const fmtAmt = (v) => (v == null ? '—' : (v > 0 ? '+' : '') + Number(v).toLocaleString('zh-CN'));
const fmtPct = (v) => (v == null ? '—' : (v > 0 ? '+' : '') + v + '%');
const todayStr = () => new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);
const wd = (d8) => { try { return '周' + '日一二三四五六'[new Date(`${d8.slice(0, 4)}-${d8.slice(4, 6)}-${d8.slice(6, 8)}T12:00:00+08:00`).getUTCDay()]; } catch { return ''; } };
const cls = (v) => (v == null ? 'muted' : v > 0 ? 'up' : v < 0 ? 'down' : 'muted');

const MoodTag = ({ mood }) => (
  <em style={{ fontStyle: 'normal', fontSize: 10, fontWeight: 700, padding: '1px 6px', borderRadius: 4, background: mood === '强' ? 'rgba(248,81,73,.15)' : mood === '弱' ? 'rgba(46,204,143,.14)' : 'rgba(88,166,255,.12)', color: mood === '强' ? '#f85151' : mood === '弱' ? '#2ecc8f' : '#58a6ff' }}>
    {mood || '—'}
  </em>
);

function EquityChart({ equity }) {
  const ref = useRef(null);
  const chart = useRef(null);
  const dataKey = (equity || []).length + '_' + (equity?.at(-1)?.date || '');
  useEffect(() => {
    if (!ref.current || !equity?.length) return;
    if (!chart.current) chart.current = echarts.init(ref.current);
    const dates = equity.map((e) => `${e.date.slice(4, 6)}/${e.date.slice(6, 8)}`);
    const last = equity.at(-1);
    chart.current.setOption({
      animation: false,
      tooltip: { trigger: 'axis', confine: true },
      grid: { left: 54, right: 14, top: 18, bottom: 22 },
      xAxis: { type: 'category', data: dates, axisLabel: { fontSize: 10, color: '#8a8a8a' }, axisLine: { lineStyle: { color: '#333' } } },
      yAxis: { type: 'value', axisLabel: { fontSize: 10, color: '#8a8a8a' }, splitLine: { lineStyle: { color: '#1a1a2e' } } },
      series: [{
        type: 'line', data: equity.map((e) => e.cum), smooth: true, symbol: 'circle', symbolSize: 5,
        lineStyle: { color: (last?.cum ?? 0) >= 0 ? '#f85151' : '#2ecc8f', width: 2 },
        areaStyle: { color: (last?.cum ?? 0) >= 0 ? 'rgba(248,81,73,.14)' : 'rgba(46,204,143,.14)' },
      }],
    }, true);
    const ro = () => chart.current?.resize();
    window.addEventListener('resize', ro);
    return () => window.removeEventListener('resize', ro);
  }, [dataKey]); // eslint-disable-line react-hooks/exhaustive-deps
  return <div ref={ref} style={{ width: '100%', height: 180 }} />;
}

function GroupTable({ title, rows }) {
  return (
    <div className="panel" style={{ marginBottom: 0 }}>
      <h3 style={{ fontSize: 13 }}>{title}</h3>
      {(rows || []).length === 0 ? <div className="muted" style={{ fontSize: 11 }}>暂无平仓记录</div> : (
        <table className="tbl compact">
          <thead><tr><th>分组</th><th>笔</th><th>胜率</th><th>均盈</th><th>盈亏(元)</th></tr></thead>
          <tbody>
            {rows.map((g) => (
              <tr key={g.key}>
                <td className="name">{g.key}</td><td>{g.n}</td>
                <td className={g.winRate >= 60 ? 'up bold' : g.winRate <= 40 ? 'down bold' : ''}>{g.winRate}%</td>
                <td className={cls(g.avgPnl)}>{fmtPct(g.avgPnl)}</td>
                <td className={cls(g.pnlAmt)}>{fmtAmt(g.pnlAmt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

export default function TradelogPage({ onOpenStock }) {
  const [tab, setTab] = useState('log'); // log | stats
  const [showForm, setShowForm] = useState(false);
  const [d, setD] = useState(null);
  const [hold, setHold] = useState(null);
  const [form, setForm] = useState({ date: todayStr(), code: '', name: '', side: 'buy', price: '', qty: '', play: '打板', planned: true, note: '' });
  const [editingId, setEditingId] = useState(null);
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const riskMap = useRiskMap();

  const load = () => api('tradelog').then((x) => x && setD(x)).catch(() => {});
  useEffect(() => {
    load();
    const loadH = () => api('holdings').then((x) => x && !x.error && setHold(x)).catch(() => {});
    loadH();
    const t = setInterval(loadH, 30_000);
    return () => clearInterval(t);
  }, []);

  const F = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  const lookup = async () => {
    if (!/^\d{6}$/.test(form.code)) return;
    try {
      const q = await fetch('/api/quotes?codes=' + form.code).then((x) => x.json());
      const row = Array.isArray(q) ? q[0] : null;
      if (row?.name) setForm((f) => ({ ...f, name: String(row.name), price: f.price || String(row.price ?? '') }));
    } catch {}
  };
  const submit = async () => {
    setBusy(true); setMsg(null);
    try {
      const payload = { ...form, price: +form.price, qty: +form.qty };
      const r = editingId
        ? await fetch('/api/tradelog', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: editingId, ...payload }) }).then((x) => x.json())
        : await postApi('tradelog', payload);
      if (r.error) setMsg('❌ ' + r.error);
      else {
        setMsg(editingId ? '✅ 已更新' : '✅ 已录入');
        if (!editingId) setForm({ date: todayStr(), code: '', name: '', side: 'buy', price: '', qty: '', play: form.play, planned: true, note: '' });
        setEditingId(null);
        load();
      }
    } catch (e) { setMsg('❌ ' + e.message); }
    setBusy(false);
  };
  const del = async (id) => {
    if (!confirm('删除这笔记录？')) return;
    await fetch('/api/tradelog?id=' + id, { method: 'DELETE' });
    if (editingId === id) setEditingId(null);
    load();
  };
  const edit = (t) => {
    setEditingId(t.id); setShowForm(true);
    setForm({ date: t.date, code: t.code, name: t.name || '', side: t.side, price: String(t.price), qty: String(t.qty), play: t.play || '其他', planned: !!t.planned, note: t.note || '' });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const t = d?.totals || {};
  const disc = d?.discipline || {};

  return (
    <div className="page">
      <h2 className="page-title">
        📒 交易日志
        <span className="page-tag">本地存储 · 自动标注情绪与板位</span>
        <span className="flex-sp" />
        <button className="mini primary" onClick={() => setShowForm((v) => !v)}>{showForm ? '收起表单' : '➕ 记一笔'}</button>
      </h2>

      {(showForm || editingId) && (
        <div className="panel" style={{ marginBottom: 10, borderColor: 'var(--accent)' }}>
          <h3>{editingId ? '✏️ 编辑交易' : '➕ 记一笔'}</h3>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' }}>
            <label style={{ fontSize: 11, color: 'var(--muted)' }}>日期<br /><input type="date" value={form.date} onChange={(e) => F('date', e.target.value)} style={inputStyle} /></label>
            <label style={{ fontSize: 11, color: 'var(--muted)' }}>代码<br /><input value={form.code} onChange={(e) => F('code', e.target.value.replace(/\D/g, '').slice(0, 6))} onBlur={lookup} placeholder="6位" style={{ ...inputStyle, width: 78 }} /></label>
            <label style={{ fontSize: 11, color: 'var(--muted)' }}>名称<br /><input value={form.name} onChange={(e) => F('name', e.target.value)} placeholder="自动查" style={{ ...inputStyle, width: 86 }} /></label>
            <label style={{ fontSize: 11, color: 'var(--muted)' }}>方向<br /><select value={form.side} onChange={(e) => F('side', e.target.value)} style={{ ...inputStyle, width: 72 }}><option value="buy">买入</option><option value="sell">卖出</option></select></label>
            <label style={{ fontSize: 11, color: 'var(--muted)' }}>价格<br /><input type="number" step="0.001" value={form.price} onChange={(e) => F('price', e.target.value)} style={{ ...inputStyle, width: 76 }} /></label>
            <label style={{ fontSize: 11, color: 'var(--muted)' }}>数量<br /><input type="number" step="100" value={form.qty} onChange={(e) => F('qty', e.target.value)} style={{ ...inputStyle, width: 76 }} /></label>
            <label style={{ fontSize: 11, color: 'var(--muted)' }}>打法<br /><select value={form.play} onChange={(e) => F('play', e.target.value)} style={{ ...inputStyle, width: 82 }}>{(d?.plays || ['打板', '低吸', '半路', '接力', '趋势', '其他']).map((p) => <option key={p}>{p}</option>)}</select></label>
            <label style={{ fontSize: 11, color: 'var(--muted)', paddingBottom: 6 }}><input type="checkbox" checked={!!form.planned} onChange={(e) => F('planned', e.target.checked)} /> 按计划</label>
            <label style={{ flex: 1, minWidth: 120, fontSize: 11, color: 'var(--muted)' }}>备注<br /><input value={form.note} onChange={(e) => F('note', e.target.value)} placeholder="可选" style={{ ...inputStyle, width: '100%' }} /></label>
            <div style={{ paddingBottom: 2, display: 'flex', gap: 5 }}>
              <button className="mini primary" disabled={busy} onClick={submit}>{busy ? '…' : editingId ? '保存' : '录入'}</button>
              {editingId && <button className="mini" onClick={() => { setEditingId(null); setShowForm(false); }}>取消</button>}
            </div>
          </div>
          {msg && <div style={{ fontSize: 12, marginTop: 6 }} className={msg.startsWith('✅') ? 'up' : 'down'}>{msg}</div>}
        </div>
      )}

      {!d ? <div className="empty">加载中…</div> : (
        <>
          <div className="v2-kpi-row" style={{ marginBottom: 10 }}>
            <div className="v2-kpi"><span className="k">已实现盈亏</span><span className={`v ${cls(t.pnlAmt)}`}>{fmtAmt(t.pnlAmt)}元</span><span className="s">{t.segments}段 · {t.trades}笔</span></div>
            <div className="v2-kpi"><span className="k">胜率</span><span className="v">{t.winRate ?? '—'}%</span><span className="s">盈亏比 {t.profitFactor ?? '—'}</span></div>
            <div className="v2-kpi"><span className="k">平均盈亏</span><span className={`v ${cls(t.avgPnl)}`}>{fmtPct(t.avgPnl)}</span><span className="s">期望 {fmtPct(t.expectancy)}</span></div>
            <div className="v2-kpi"><span className="k">计划外占比</span><span className="v">{t.unplannedRate ?? '—'}%</span><span className="s">计划 {fmtPct(disc.planned?.avgPnl)} vs 外 {fmtPct(disc.unplanned?.avgPnl)}</span></div>
          </div>

          <div className="sub-nav-bar" style={{ marginBottom: 10 }}>
            <button className={`sub-nav-btn ${tab === 'log' ? 'active' : ''}`} onClick={() => setTab('log')}>📒 持仓与流水 ({d.trades?.length || 0})</button>
            <button className={`sub-nav-btn ${tab === 'stats' ? 'active' : ''}`} onClick={() => setTab('stats')}>📊 曲线与胜率复盘</button>
          </div>

          {tab === 'log' && (
            <>
              {hold && (
                <div className="panel" style={{ marginBottom: 10, borderColor: (hold.positions || []).some((p) => p.gain <= p.stopPct) ? 'var(--down)' : undefined }}>
                  <h3>🛡 当前持仓<span className="page-tag">{(hold.positions || []).length} 只未平仓 · 止损/目标自动推</span></h3>
                  {(hold.positions || []).length === 0 ? <div className="muted" style={{ fontSize: 12 }}>当前空仓</div> : (
                    <table className="tbl compact">
                      <thead><tr><th>持仓</th><th>股数</th><th>成本/现价</th><th>浮盈</th><th>止损 / 目标</th><th>状态</th></tr></thead>
                      <tbody>
                        {hold.positions.map((p) => (
                          <tr key={p.code}>
                            <td className="name"><b>{p.name}</b><small> {p.code}</small><RiskBubble code={p.code} riskMap={riskMap} /></td>
                            <td className="muted">{p.qty}</td>
                            <td>{p.avgCost} / <b>{p.price ?? '—'}</b></td>
                            <td className={p.gain > 0 ? 'up bold' : p.gain < 0 ? 'down bold' : ''}>{p.gain != null ? `${p.gain > 0 ? '+' : ''}${p.gain}%` : '—'}</td>
                            <td style={{ fontSize: 11 }}><span className="down">{p.stopPrice}</span> / <span className="up">{p.targetPrice}</span></td>
                            <td>{p.gain == null ? '—' : p.gain <= p.stopPct ? <em className="yd-badge yd-severe">破止损</em> : p.gain >= p.targetPct ? <em className="yd-badge yd-severe">已到位</em> : <em className="yd-badge yd-info">{p.gain > 0 ? '持有' : '浮亏'}</em>}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              )}

              <div className="panel">
                <h3>全部流水</h3>
                {(d.trades || []).length === 0 ? <div className="empty">暂无记录，点右上角「➕ 记一笔」</div> : (
                  <table className="tbl compact">
                    <thead><tr><th>日期</th><th>标的</th><th>向</th><th>价 × 量</th><th>板位/情绪</th><th>打法</th><th>备注</th><th></th></tr></thead>
                    <tbody>
                      {[...(d.trades || [])].sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id)).map((x) => (
                        <tr key={x.id}>
                          <td className="muted">{x.date.slice(4, 6)}/{x.date.slice(6, 8)} {wd(x.date)}</td>
                          <td className="name"><span className="name-link" onClick={() => onOpenStock?.(x.code, x.name)}>{x.name || x.code}</span></td>
                          <td className={x.side === 'buy' ? 'up bold' : 'down bold'}>{x.side === 'buy' ? '买' : '卖'}</td>
                          <td>{x.price} × {Number(x.qty).toLocaleString()}</td>
                          <td><b>{x.board || '—'}</b> <MoodTag mood={x.mood} /></td>
                          <td>{x.play}{!x.planned && <small className="warn"> 外</small>}</td>
                          <td className="muted" style={{ maxWidth: 140, fontSize: 11 }}>{x.note || ''}</td>
                          <td>
                            <button className="mini" onClick={() => edit(x)}>改</button>{' '}
                            <button className="mini danger" onClick={() => del(x.id)}>删</button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </>
          )}

          {tab === 'stats' && (
            <>
              <div className="panel" style={{ marginBottom: 10 }}>
                <h3>累计已实现盈亏曲线</h3>
                {(d.equity || []).length ? <EquityChart equity={d.equity} /> : <div className="empty">买卖配对平仓后自动生成曲线</div>}
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 10 }}>
                <GroupTable title="📐 按板位" rows={d.groups?.byBoard} />
                <GroupTable title="🌡 按情绪" rows={d.groups?.byMood} />
                <GroupTable title="🎯 按打法" rows={d.groups?.byPlay} />
                <GroupTable title="🧭 按纪律" rows={d.groups?.byPlanned} />
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}

const inputStyle = {
  background: 'var(--panel2)', color: 'var(--text)', border: '1px solid var(--border)',
  borderRadius: 6, padding: '4px 8px', fontSize: 12, width: 120,
};
