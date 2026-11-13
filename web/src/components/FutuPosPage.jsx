// 机构多空 · 期指持仓（2026-11-13）：
// 东财数据中心 RPT_FUTU_DAILYPOSITION，IF/IH/IC/IM 全部挂牌合约的前 20 会员多单/空单持仓。
// 对齐自媒体「中信期货净空单日报」口径：净空单余额（全部合约合计）+ 今日增减 + 分品种明细。
// 方法论（净空单边际变化 > 绝对值、席位属性区分、量仓配合）见《机构多空单-方法论与竞品调研.md》。
import { useEffect, useRef, useState } from 'react';
import * as echarts from 'echarts';
import { api } from '../lib/api.js';

const VARIETY_NAMES = { IF: '沪深300', IH: '上证50', IC: '中证500', IM: '中证1000' };
const fmtInt = (v) => (v == null ? '—' : Number(v).toLocaleString('zh-CN'));
const fmtChg = (v) => (v == null ? '—' : (v > 0 ? '+' : '') + Number(v).toLocaleString('zh-CN'));
const netCls = (net) => (net == null ? 'muted' : net > 0 ? 'up' : net < 0 ? 'down' : 'muted');
// 席位类型 → 标签样式（投机=橙 / 套保=蓝 / 趋势=紫 / 外资=青 / 其他=灰）
const KIND_CLS = {
  '投机/日内': { background: 'rgba(240,136,62,.12)', color: '#f0883e' },
  '套保/机构': { background: 'rgba(88,166,255,.12)', color: '#58a6ff' },
  '趋势/主动': { background: 'rgba(163,113,247,.14)', color: '#a371f7' },
  '外资': { background: 'rgba(46,204,143,.12)', color: '#2ecc8f' },
  '外资/机构': { background: 'rgba(46,204,143,.12)', color: '#2ecc8f' },
  '散户/量化': { background: 'var(--panel2)', color: 'var(--muted)' },
  其他: { background: 'var(--panel2)', color: 'var(--muted)' },
};
const KindTag = ({ kind }) => {
  const s = KIND_CLS[kind] || KIND_CLS['其他'];
  return <em style={{ fontStyle: 'normal', fontSize: 10, fontWeight: 700, padding: '1px 6px', borderRadius: 4, ...s }}>{kind}</em>;
};

/** 默认日期：最近一个有数据的交易日 */
function defaultDate(dates) {
  return dates && dates.length ? dates[0] : '';
}
const fmtD = (d) => (d ? d.slice(4, 6) + '/' + d.slice(6, 8) : '');

/** 期指多空趋势双图（v1.5，参照 go-stock FuturesPositionChart）：
 *  上图 = 现货指数收盘价折线；下图 = 多单(红柱)/空单(绿柱) + 净持仓趋势线(黄，右轴)
 *  数据：东财 RPT_FUTU_NET_POSITION（单合约近 N 日）+ 指数日 K 自算基差 */
function FutuTrendChart({ rows, variety }) {
  const ref = useRef(null);
  const chart = useRef(null);
  const dataKey = (rows || []).length + '_' + variety + '_' + (rows?.at(-1)?.date || '');
  useEffect(() => {
    if (!ref.current || !rows || !rows.length) return;
    if (!chart.current) chart.current = echarts.init(ref.current);
    const dates = rows.map((r) => r.date.slice(4, 6) + '/' + r.date.slice(6, 8));
    const rowMap = new Map(rows.map((r) => [r.date, r]));
    const idxLine = rows.map((r) => r.indexClose);
    const hasIdx = idxLine.every((v) => v != null);
    const topH = hasIdx ? '34%' : '0%';
    chart.current.setOption({
      animation: false,
      tooltip: {
        trigger: 'axis', confine: true, axisPointer: { type: 'cross' },
        formatter: (ps) => {
          const date = ps[0].name;
          const full = dates[ps[0].dataIndex];
          const r = rowMap.get(full) || {};
          const line = (name, val, color) => `<span style="color:${color}">${name}：<b>${val}</b></span>`;
          let html = `<b>${date}</b><br/>`;
          if (hasIdx) html += line('指数收盘', r.indexClose ?? '—', '#58a6ff') + `<br/>`;
          html += line('多单', r.long?.toLocaleString() ?? '—', '#ff5252') + '<br/>'
            + line('空单', r.short?.toLocaleString() ?? '—', '#2ecc8f') + '<br/>'
            + line('净持仓', (r.net ?? 0).toLocaleString(), '#e3b341') + '<br/>'
            + `<span style="color:#8b949e">多单增减 ${r.longChg != null ? (r.longChg > 0 ? '+' : '') + r.longChg.toLocaleString() : '—'} · 空单增减 ${r.shortChg != null ? (r.shortChg > 0 ? '+' : '') + r.shortChg.toLocaleString() : '—'}</span><br/>`
            + line('基差', r.basis != null ? (r.basis >= 0 ? '+' : '') + r.basis : '—', '#8b949e') + `（${r.basis >= 0 ? '升水' : '贴水'}）`;
          return html;
        },
      },
      axisPointer: { link: [{ xAxisIndex: 'all' }] },
      grid: [
        { left: 62, right: 62, top: 18, height: topH, containLabel: false },
        { left: 62, right: 62, top: hasIdx ? '44%' : 18, bottom: 26, containLabel: false },
      ],
      xAxis: [
        { type: 'category', data: dates, gridIndex: 0, show: !hasIdx, axisLabel: { fontSize: 10, color: '#8b949e', interval: Math.floor(dates.length / 8) } },
        { type: 'category', data: dates, gridIndex: 1, axisLabel: { fontSize: 10, color: '#8b949e', interval: Math.floor(dates.length / 8) }, axisLine: { lineStyle: { color: '#30363d' } } },
      ],
      yAxis: [
        { type: 'value', scale: true, gridIndex: 0, show: hasIdx, axisLabel: { fontSize: 10, color: '#58a6ff' }, splitLine: { show: false } },
        { type: 'value', gridIndex: 1, axisLabel: { fontSize: 10, color: '#8b949e', formatter: (v) => (v / 10000).toFixed(1) + '万' }, splitLine: { lineStyle: { color: '#21262d' } } },
        { type: 'value', gridIndex: 1, axisLabel: { fontSize: 10, color: '#e3b341' }, splitLine: { show: false } },
      ],
      series: [
        ...(hasIdx ? [{
          name: '现货指数', type: 'line', data: idxLine, xAxisIndex: 0, yAxisIndex: 0,
          smooth: true, symbol: 'none', lineStyle: { color: '#58a6ff', width: 1.6 },
        }] : []),
        { name: '多单', type: 'bar', data: rows.map((r) => r.long), xAxisIndex: 1, yAxisIndex: 1, barMaxWidth: 8, itemStyle: { color: '#ff5252' } },
        { name: '空单', type: 'bar', data: rows.map((r) => r.short), xAxisIndex: 1, yAxisIndex: 1, barMaxWidth: 8, itemStyle: { color: '#2ecc8f' } },
        { name: '净持仓', type: 'line', data: rows.map((r) => r.net), xAxisIndex: 1, yAxisIndex: 2, smooth: true, symbol: 'none', lineStyle: { color: '#e3b341', width: 2 } },
      ],
    }, true);
    const ro = () => chart.current?.resize();
    window.addEventListener('resize', ro);
    return () => window.removeEventListener('resize', ro);
  }, [dataKey]); // eslint-disable-line react-hooks/exhaustive-deps
  return <div ref={ref} style={{ width: '100%', height: hasIdxHeight(rows) }} />;
}
const hasIdxHeight = (rows) => ((rows || []).every((r) => r.indexClose != null) ? 380 : 240);

/** 趋势区块：品种切换 + 合约/区间选择 + 双图 + 连续加减仓摘要 */
function FutuTrend({ date }) {
  const [variety, setVariety] = useState('IF');
  const [days, setDays] = useState(60);
  const [contract, setContract] = useState('');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    setLoading(true);
    api('futupos/trend?variety=' + variety + '&days=' + days + (contract ? '&contract=' + contract : ''))
      .then((x) => setData(x))
      .catch(() => setData(null))
      .finally(() => setLoading(false));
  }, [variety, days, contract]);
  const latest = data?.latest;
  const rows = data?.rows || [];
  return (
    <div className="panel">
      <h3>
        📈 多空持仓趋势
        <span className="page-tag">{data?.contract || '主力合约'}口径</span>
        <span className="page-tag">近 {rows.length} 个交易日</span>
      </h3>
      <div className="toolbar" style={{ flexWrap: 'wrap', gap: 6, marginBottom: 8 }}>
        {['IF', 'IH', 'IC', 'IM'].map((v) => (
          <button key={v} className={`chip ${variety === v ? 'on' : ''}`} onClick={() => { setVariety(v); setContract(''); }}>{v}</button>
        ))}
        <select className="date-select" value={contract} onChange={(e) => setContract(e.target.value)} title="默认主力合约，可切换其他挂牌合约">
          <option value="">主力合约{data?.contract ? '（' + data.contract + '）' : ''}</option>
          {(data?.contracts || []).map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
        {[30, 60, 120].map((d) => (
          <button key={d} className={`chip ${days === d ? 'on' : ''}`} onClick={() => setDays(d)}>{d}日</button>
        ))}
        {loading && <span className="muted" style={{ fontSize: 11 }}>加载中…</span>}
      </div>
      {data?.error && <div className="empty">{data.error}</div>}
      {!data?.error && latest && (
        <>
          <div className="cards" style={{ marginBottom: 8 }}>
            <div className="card">
              <div className="k">净持仓（多−空）</div>
              <div className={`v ${latest.net > 0 ? 'up' : 'down'}`} style={{ fontSize: 20 }}>{latest.net > 0 ? '净多 ' : '净空 '}{Math.abs(latest.net).toLocaleString()}<small>手</small></div>
              <div className="note">多 {latest.long?.toLocaleString()} · 空 {latest.short?.toLocaleString()}</div>
            </div>
            <div className="card">
              <div className="k">当日增减</div>
              <div className="v" style={{ fontSize: 20, color: 'var(--text)' }}>{(latest.longChg ?? 0) >= 0 ? '+' : ''}{(latest.longChg ?? 0).toLocaleString()}<small>多</small></div>
              <div className="note">空单 {(latest.shortChg ?? 0) >= 0 ? '+' : ''}{(latest.shortChg ?? 0).toLocaleString()} 手</div>
            </div>
            <div className="card">
              <div className="k">基差（指数−期货）</div>
              <div className={`v ${latest.basis >= 0 ? 'up' : 'down'}`} style={{ fontSize: 20 }}>{latest.basis != null ? (latest.basis >= 0 ? '+' : '') + latest.basis : '—'}</div>
              <div className="note">{latest.basis >= 0 ? '升水（期指强于现货）' : '贴水（期指弱于现货）'} · 指数 {latest.indexClose?.toLocaleString() ?? '—'}</div>
            </div>
            <div className="card">
              <div className="k">连续方向</div>
              <div className="v" style={{ fontSize: 20, color: data.streak <= -2 ? 'var(--down)' : data.streak >= 2 ? 'var(--up)' : 'var(--muted)' }}>{data.streak ?? 0}</div>
              <div className="note">{data.streakText}</div>
            </div>
          </div>
          <FutuTrendChart rows={rows} variety={variety} />
          <div className="hint" style={{ marginTop: 6 }}>{data.note} 柱=多/空单持仓，黄线=净持仓（右轴），蓝线=现货指数收盘。</div>
        </>
      )}
    </div>
  );
}

export default function FutuPosPage() {
  const [data, setData] = useState(null);
  const [date, setDate] = useState('');
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState(null);
  const load = (d) => {
    setLoading(true);
    setErr(null);
    api('futupos' + (d ? '?date=' + d : ''))
      .then((x) => { setData(x); if (!d && x?.dates?.length && x.date) setDate(x.date); })
      .catch(() => setErr('加载失败'))
      .finally(() => setLoading(false));
  };
  useEffect(() => { load(''); }, []);
  // 盘后数据 17 点前后更新：5 分钟自动刷新一次（只刷当前展示日）
  useEffect(() => {
    const t = setInterval(() => { if (date) load(date); }, 5 * 60_000);
    return () => clearInterval(t);
  }, [date]);

  const dates = data?.dates || [];
  const sig = data?.signal;
  const sigCls = sig?.level === 'bear' ? 'down' : sig?.level === 'bull' ? 'up' : 'muted';
  const sigBorder = sig?.level === 'bear' ? 'var(--down)' : sig?.level === 'bull' ? 'var(--up)' : 'var(--border)';

  return (
    <div className="page">
      <h2 className="page-title">
        机构多空 · 期指持仓
        <span className="page-tag">中信期货等重点会员净空单/净多单</span>
        {data?.date && <span className="page-tag">数据日 {fmtD(data.date)}</span>}
        {data?.savedAt && <span className="page-tag muted">落盘 {new Date(data.savedAt).toLocaleTimeString('zh-CN', { hour12: false })}</span>}
      </h2>

      <div className="toolbar" style={{ flexWrap: 'wrap', gap: 6 }}>
        {dates.length > 0 && (
          <select className="date-select" value={date} onChange={(e) => { setDate(e.target.value); load(e.target.value); }} title="回看历史快照（每日盘后自动落盘）">
            {dates.map((d) => <option key={d} value={d}>{fmtD(d)}</option>)}
          </select>
        )}
        <button className="mini" onClick={() => load(date)}>刷新</button>
        {loading && <span className="muted" style={{ fontSize: 11 }}>加载中…</span>}
      </div>

      {err && <div className="empty">{err}</div>}
      {!data && !err && <div className="empty">加载中…</div>}

      {data && !data.date && <div className="empty">暂无快照数据（收盘后自动落盘，约 17 点更新齐）</div>}
      {data?.date && !(data.varieties || []).length && <div className="empty">该日无快照数据（{data.note || '未落盘'}）</div>}

      {data?.date && (data.varieties || []).length > 0 && (
        <>
          {/* ===== 信号横幅：净空单边际变化（方法论：边际 > 绝对值）===== */}
          {sig && (
            <div className="panel" style={{ marginBottom: 10, borderColor: sigBorder }}>
              <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>
                <b style={{ fontSize: 13 }} className={sigCls}>
                  {sig.level === 'bear' ? '🧊 空头边际走强' : sig.level === 'bull' ? '🔥 空头边际减弱' : '➖ 多空走平'}
                </b>
                <span style={{ fontSize: 12, color: 'var(--text)' }}>{sig.text}</span>
              </div>
            </div>
          )}

          {/* ===== 多空持仓趋势双图（v1.5）===== */}
          <FutuTrend />

          {/* ===== 品种记分卡：前 20 会员多空合计 ===== */}
          <div className="cards">
            {(data.varieties || []).map((v) => (
              <div className="card" key={v.code}>
                <div className="k">{v.code} · {VARIETY_NAMES[v.code] || v.name}</div>
                <div className={`v ${netCls(v.net)}`} style={{ fontSize: 20 }}>
                  {v.net > 0 ? '净多 ' : '净空 '}{fmtInt(Math.abs(v.net))}
                  <small>手</small>
                </div>
                <div className="note">
                  多 {fmtInt(v.long)} · 空 {fmtInt(v.short)} · 空/多 {v.ratio ?? '—'}
                  {v.netChg != null && <> · 较上日 <span className={netCls(v.netChg)}>{fmtChg(v.netChg)}</span></>}
                  <br />{v.contracts.length} 个合约合计 · 结算 {v.settle ?? '—'}
                </div>
              </div>
            ))}
            <div className="card">
              <div className="k">前 20 会员合计</div>
              <div className={`v ${netCls(data.totals?.net)}`} style={{ fontSize: 20 }}>
                {data.totals?.net > 0 ? '净多 ' : '净空 '}{fmtInt(Math.abs(data.totals?.net ?? 0))}
                <small>手</small>
              </div>
              <div className="note">
                多 {fmtInt(data.totals?.long)} · 空 {fmtInt(data.totals?.short)}
                {data.totals?.netChg != null && <> · 较上日 <span className={netCls(data.totals.netChg)}>{fmtChg(data.totals.netChg)}</span></>}
              </div>
            </div>
          </div>

          {/* ===== 中信期货置顶（自媒体日报同款口径）===== */}
          {data.citic && (
            <div className="panel" style={{ marginBottom: 10, borderColor: 'var(--accent)' }}>
              <h3>
                🏦 中信期货 · 净空单总余额
                <span className="page-tag">{data.citic.kind}</span>
                <span className="page-tag">{data.citic.contractCount} 个合约合计</span>
              </h3>
              <div style={{ display: 'flex', alignItems: 'baseline', gap: 14, flexWrap: 'wrap' }}>
                <div>
                  <div style={{ fontSize: 26, fontWeight: 800 }} className={data.citic.netShort > 0 ? 'down' : 'up'}>
                    {data.citic.netShort > 0 ? '净空 ' : '净多 '}{fmtInt(Math.abs(data.citic.netShort || data.citic.netLong))}
                    <small style={{ fontSize: 12, color: 'var(--muted)' }}> 手</small>
                  </div>
                  <div className="note" style={{ fontSize: 11 }}>
                    多单 {fmtInt(data.citic.long)} · 空单 {fmtInt(data.citic.short)}
                    {data.citic.netChg != null && (
                      <> · 今日<span className={netCls(-data.citic.netChg)}>{data.citic.netChg > 0 ? '加空 ' : '减空 '}{fmtInt(Math.abs(data.citic.netChg))} 手</span></>
                    )}
                  </div>
                </div>
                <div className="hint" style={{ flex: 1, minWidth: 220 }}>
                  {data.citic.kindDesc}；席位为客户混合持仓，别把套保盘当砸盘、也别把投机盘当趋势。
                </div>
              </div>
              {/* 分品种明细 */}
              <div className="cards" style={{ marginTop: 8, marginBottom: 0 }}>
                {(data.citic.detail || []).map((g) => (
                  <div key={g.variety} style={{ background: 'var(--panel2)', borderRadius: 6, padding: '5px 9px' }}>
                    <div className="muted" style={{ fontSize: 10, fontWeight: 700 }}>{g.variety} {VARIETY_NAMES[g.variety]}</div>
                    <div style={{ fontSize: 13, fontWeight: 700 }} className={netCls(g.net)}>
                      {g.net > 0 ? '净多 ' : '净空 '}{fmtInt(Math.abs(g.net))}
                    </div>
                    <div style={{ fontSize: 10, color: 'var(--muted)' }}>
                      多 {fmtInt(g.long)} · 空 {fmtInt(g.short)} · {g.netChg > 0 ? '减空 ' : '加空 '}{fmtInt(Math.abs(g.netChg))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* ===== 净空 Top / 净多 Top 双榜 ===== */}
          <div className="row2">
            {[
              { key: 'short', title: '🧊 净空单 Top（空方席位）', rows: data.netShortTop, cls: 'down' },
              { key: 'long', title: '🔥 净多单 Top（多方席位）', rows: data.netLongTop, cls: 'up' },
            ].map((sec) => (
              <div className="panel" key={sec.key}>
                <h3>{sec.title}</h3>
                <table className="tbl compact">
                  <thead>
                    <tr><th>会员</th><th>类型</th><th style={{ textAlign: 'right' }}>净额(手)</th><th style={{ textAlign: 'right' }}>日变化</th></tr>
                  </thead>
                  <tbody>
                    {(sec.rows || []).map((m) => (
                      <tr key={m.seat}>
                        <td className="name">{m.seat}</td>
                        <td><KindTag kind={m.kind} /></td>
                        <td className={sec.cls} style={{ textAlign: 'right', fontWeight: 700 }}>{fmtInt(sec.key === 'short' ? m.netShort : m.netLong)}</td>
                        <td className={netCls(sec.key === 'short' ? -m.netChg : m.netChg)} style={{ textAlign: 'right' }}>{fmtChg(m.netChg)}</td>
                      </tr>
                    ))}
                    {!(sec.rows || []).length && <tr><td colSpan={4} className="muted">无</td></tr>}
                  </tbody>
                </table>
              </div>
            ))}
          </div>

          {/* ===== 全部会员明细（按净持仓绝对值排序）===== */}
          <div className="panel">
            <h3>全部上榜会员（前 20 口径 · 跨品种跨合约合计）</h3>
            <table className="tbl compact">
              <thead>
                <tr><th>会员</th><th>类型</th><th style={{ textAlign: 'right' }}>多单</th><th style={{ textAlign: 'right' }}>空单</th><th style={{ textAlign: 'right' }}>净持仓</th><th style={{ textAlign: 'right' }}>净持仓日变化</th><th style={{ textAlign: 'right' }}>成交量</th></tr>
              </thead>
              <tbody>
                {(data.members || []).map((m) => (
                  <tr key={m.seat} className={m.seat === data.citic?.seat ? 'row-today' : ''}>
                    <td className="name">{m.seat}{m.seat === data.citic?.seat && <small> · 重点关注</small>}</td>
                    <td><KindTag kind={m.kind} /></td>
                    <td style={{ textAlign: 'right' }}>{fmtInt(m.long)}</td>
                    <td style={{ textAlign: 'right' }}>{fmtInt(m.short)}</td>
                    <td className={netCls(m.net)} style={{ textAlign: 'right', fontWeight: 700 }}>{m.net > 0 ? '+' : ''}{fmtInt(m.net)}</td>
                    <td className={netCls(m.netChg)} style={{ textAlign: 'right' }}>{fmtChg(m.netChg)}</td>
                    <td className="muted" style={{ textAlign: 'right' }}>{fmtInt(m.volume)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="hint" style={{ marginTop: 4 }}>
            {data.note} 净持仓 = 多单 − 空单（红=净多，绿=净空）；日变化 = 较上一交易日快照。
          </div>
        </>
      )}
    </div>
  );
}
