// 机构多空 · 期指持仓（结论先行版，2026-11-13 重构）：
// 用户目标是「机构在加空还是减空」——所以一页只讲四件事：
//   ① 今天的大结论（超大字）+ 依据  ② 四大品种各一个箭头  ③ 中信期货一张卡  ④ 一张净空走势线
//   明细（品种卡/榜单/全部会员/双图）全部默认折叠，术语换成人话。
import { useEffect, useRef, useState } from 'react';
import * as echarts from 'echarts';
import { api } from '../lib/api.js';

const VARIETY_NAMES = { IF: '沪深300', IH: '上证50', IC: '中证500', IM: '中证1000' };
const fmtInt = (v) => (v == null ? '—' : Number(v).toLocaleString('zh-CN'));
const fmtChg = (v) => (v == null ? '—' : (v > 0 ? '+' : '') + Number(v).toLocaleString('zh-CN'));
const netCls = (net) => (net == null ? 'muted' : net > 0 ? 'up' : net < 0 ? 'down' : 'muted');

/** 结论卡：把空单翻译成主力行为——在 A 股加仓还是减仓？操作大盘还是小盘？ */
function ConclusionCard({ data }) {
  const t = data?.totals || {};
  const net = t.net ?? 0;            // 前20净持仓（多−空），负=净空
  const netShort = net < 0 ? -net : 0;
  const chg = t.netChg;              // 较上日（正=净空收窄=对冲减仓）
  const byCode = Object.fromEntries((data?.varieties || []).map((v) => [v.code, v]));
  const bigChg = byCode.IF?.netChg != null && byCode.IH?.netChg != null ? byCode.IF.netChg + byCode.IH.netChg : null;
  const smallChg = byCode.IC?.netChg != null && byCode.IM?.netChg != null ? byCode.IC.netChg + byCode.IM.netChg : null;

  // ① 主力在 A 股加仓还是减仓（期指空单=股票多头的对冲；对冲减仓→对现货转乐观/回补）
  let verdict, tone, why;
  if (chg == null) {
    verdict = '等明天'; tone = 'muted';
    why = '今天只有一天快照，明天起自动给出「加仓/减仓」结论';
  } else if (chg >= 1000) {
    verdict = '主力回补 A 股'; tone = 'up';
    why = `空头对冲明显减仓：前 20 净空 ${fmtInt(netShort)} 手，较昨日收窄 ${fmtInt(chg)} 手——机构对现货态度转乐观`;
  } else if (chg > 0) {
    verdict = '主力小幅回补'; tone = 'up';
    why = `前 20 净空 ${fmtInt(netShort)} 手，较昨日收窄 ${fmtInt(chg)} 手——对冲盘边际松动`;
  } else if (chg > -1000) {
    verdict = '主力小幅减仓'; tone = 'down';
    why = `前 20 净空 ${fmtInt(netShort)} 手，较昨日扩大 ${fmtInt(-chg)} 手——对冲盘边际加重`;
  } else {
    verdict = '主力减仓 A 股'; tone = 'down';
    why = `空头对冲明显加仓：前 20 净空 ${fmtInt(netShort)} 手，较昨日扩大 ${fmtInt(-chg)} 手——机构对现货转向谨慎`;
  }
  // ② 大盘还是小盘（IF/IH=大盘，IC/IM=小盘；净空变化的方向分化）
  let style = null;
  if (bigChg != null && smallChg != null) {
    const diff = smallChg - bigChg;
    if (Math.abs(diff) < 1000) {
      style = { v: '大小盘同步', why: `大盘（IF/IH）${fmtChg(bigChg)} 手 vs 小盘（IC/IM）${fmtChg(smallChg)} 手，未形成分化` };
    } else if (diff > 0) {
      style = chg >= 0
        ? { v: '回补集中在小盘', why: `小盘（IC/IM）净空收窄 ${fmtInt(smallChg)} 手，大盘（IF/IH）仅 ${fmtInt(bigChg)} 手——中小盘风险偏好回升更强` }
        : { v: '撤离集中在大盘', why: `大盘（IF/IH）净空扩大 ${fmtInt(-bigChg)} 手，小盘（IC/IM）仅 ${fmtInt(-smallChg)} 手——大盘对冲更重` };
    } else {
      style = chg >= 0
        ? { v: '回补集中在大盘', why: `大盘（IF/IH）净空收窄 ${fmtInt(bigChg)} 手，小盘（IC/IM）仅 ${fmtInt(smallChg)} 手——权重股方向更受青睐` }
        : { v: '撤离集中在小盘', why: `小盘（IC/IM）净空扩大 ${fmtInt(-smallChg)} 手，大盘（IF/IH）仅 ${fmtInt(-bigChg)} 手——小盘对冲更重` };
    }
  }
  const citic = data?.citic;
  const citicTxt = citic
    ? `中信期货（最大空头席位）今日${citic.netChg > 0 ? '减空' : '加空'} ${fmtInt(Math.abs(citic.netChg))} 手，净空 ${fmtInt(citic.netShort)} 手`
    : '';
  return (
    <div className="panel" style={{ marginBottom: 10, textAlign: 'center', padding: '18px 14px', borderColor: tone === 'up' ? 'var(--up)' : tone === 'down' ? 'var(--down)' : 'var(--border)' }}>
      <div className="muted" style={{ fontSize: 12, marginBottom: 4 }}>今天机构在（前 20 大期货公司席位合计）</div>
      <div style={{ fontSize: 38, fontWeight: 800, lineHeight: 1.1 }} className={tone}>{verdict}</div>
      <div style={{ fontSize: 13, color: 'var(--text)', marginTop: 8 }}>{why}</div>
      {style && (
        <div style={{ marginTop: 10, paddingTop: 10, borderTop: '1px dashed var(--border)' }}>
          <div style={{ fontSize: 20, fontWeight: 800 }} className={tone}>{style.v}</div>
          <div style={{ fontSize: 12, color: 'var(--muted)', marginTop: 4 }}>{style.why}</div>
        </div>
      )}
      {citicTxt && <div style={{ fontSize: 12, color: 'var(--muted)', marginTop: 8 }}>{citicTxt}</div>}
      {data?.multiDay?.chg3 != null && (
        <div style={{ fontSize: 12, color: 'var(--muted)', marginTop: 4 }}>
          近 3 个交易日累计{data.multiDay.chg3 > 0 ? '收窄' : '扩大'} {fmtInt(Math.abs(data.multiDay.chg3))} 手
          {Math.abs(data.multiDay.streak) >= 2 && <> · 连续 {Math.abs(data.multiDay.streak)} 日{data.multiDay.streak > 0 ? '回补' : '减仓'}</>}
          （共 {data.multiDay.sampleDays} 日存档）
        </div>
      )}
    </div>
  );
}

/** 期指 × 现货交叉验证卡：单看期指分不清「对冲拆除」还是「主动做多」，用现货当日状态印证 */
function CrossCard({ data }) {
  const spot = data?.spot;
  const chg = data?.totals?.netChg;
  if (!spot || chg == null) return null;
  const idxAvg = spot.indices?.length ? spot.indices.reduce((a, i) => a + (i.pct ?? 0), 0) / spot.indices.length : null;
  let score = 0;
  if (idxAvg != null) score += idxAvg > 0.3 ? 1 : idxAvg < -0.3 ? -1 : 0;
  if (spot.zhaRate != null) score += spot.zhaRate < 0.3 ? 1 : spot.zhaRate > 0.45 ? -1 : 0;
  if (spot.ztCount != null && spot.dtCount != null) score += spot.ztCount > spot.dtCount * 3 ? 1 : -1;
  if (spot.advancers != null && spot.decliners != null) score += spot.advancers > spot.decliners ? 1 : -1;
  const spotTone = score >= 2 ? '强' : score <= -2 ? '弱' : '中性';
  const futDir = chg > 0 ? 1 : chg < 0 ? -1 : 0; // 1=回补(对冲减仓)，-1=减仓(对冲加仓)
  let verdict, tone, why;
  if (futDir > 0 && spotTone === '强') {
    verdict = '共振：回补可信'; tone = 'up';
    why = '期指空头在撤 + 现货涨停/上涨家数占优——机构回补有现货配合，信号质量高';
  } else if (futDir > 0 && spotTone === '弱') {
    verdict = '背离：慎信回补'; tone = 'muted';
    why = '期指空头在撤，但现货跌多涨少/炸板高——更可能是「股票已卖出、不再需要对冲」而非主动做多，等现货转强再确认';
  } else if (futDir > 0) {
    verdict = '待确认'; tone = 'muted';
    why = '期指回补，但现货多空分化不明显，看次日现货是否配合';
  } else if (futDir < 0 && spotTone === '弱') {
    verdict = '共振：对冲加仓'; tone = 'down';
    why = '期指空头加码 + 现货走弱——机构对冲需求上升，对现货谨慎，防退潮';
  } else if (futDir < 0 && spotTone === '强') {
    verdict = '背离：别当看空'; tone = 'muted';
    why = '期指加空但现货很强——加空更可能是持股对冲（防回调），不是看空信号，防逼空';
  } else {
    verdict = '待确认'; tone = 'muted';
    why = '期指减仓（对冲加仓），现货分化不明显，继续观察';
  }
  return (
    <div className="panel" style={{ marginBottom: 10, borderColor: tone === 'up' ? 'var(--up)' : tone === 'down' ? 'var(--down)' : 'var(--border)' }}>
      <h3>🔀 期指 × 现货 交叉验证</h3>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap' }}>
        <b style={{ fontSize: 20 }} className={tone}>{verdict}</b>
        <span style={{ fontSize: 12, color: 'var(--text)', flex: 1, minWidth: 240 }}>{why}</span>
      </div>
      <div className="note" style={{ marginTop: 6 }}>
        现货当日：{spot.indices?.slice(0, 2).map((i) => `${i.name} ${i.pct > 0 ? '+' : ''}${i.pct}%`).join(' · ') || '—'}
        {spot.ztCount != null && <> · 涨停 {spot.ztCount} / 跌停 {spot.dtCount ?? 0}</>}
        {spot.zhaRate != null && <> · 炸板率 {(spot.zhaRate * 100).toFixed(0)}%</>}
        {spot.advancers != null && spot.decliners != null && <> · 涨/跌 {spot.advancers}/{spot.decliners}</>}
        {spot.amount2m != null && <> · 两市 {Math.round(spot.amount2m / 1e8)} 亿{spot.amountDeltaPct != null && <>（{spot.amountDeltaPct > 0 ? '+' : ''}{spot.amountDeltaPct}%）</>}</>}
        {spot.cycleStage && <> · {spot.cycleStage}</>}
      </div>
    </div>
  );
}

/** 四品种箭头行：每个品种一句话（IF/IH=大盘，IC/IM=小盘） */
const VARIETY_GROUP = { IF: '大盘', IH: '大盘', IC: '小盘', IM: '小盘' };
function VarietyArrows({ varieties }) {
  return (
    <div className="cards" style={{ marginBottom: 10 }}>
      {(varieties || []).map((v) => {
        const chg = v.netChg;
        const down = chg != null && chg < 0; // 净空扩大 = 加空
        const arrow = chg == null ? '·' : down ? '↘' : '↗';
        const label = chg == null ? '待定' : down ? '加空' : '减空';
        const tone = chg == null ? 'muted' : down ? 'down' : 'up';
        return (
          <div className="card" key={v.code} style={{ textAlign: 'center' }}>
            <div className="k">{v.code} · {VARIETY_NAMES[v.code] || v.name} <em style={{ fontStyle: 'normal', fontSize: 10, color: 'var(--accent)' }}>{VARIETY_GROUP[v.code]}</em></div>
            <div style={{ fontSize: 24, fontWeight: 800, margin: '2px 0' }} className={tone}>{arrow} {label}</div>
            <div className="note">净空 {fmtInt(v.netShort)} 手{chg != null && <> · 较上日 <span className={netCls(chg)}>{fmtChg(chg)}</span></>}</div>
          </div>
        );
      })}
    </div>
  );
}

/** 极简净空走势：只画一条线，60 日 */
function MiniTrendChart({ rows }) {
  const ref = useRef(null);
  const chart = useRef(null);
  const dataKey = (rows || []).length + '_' + (rows?.at(-1)?.date || '');
  useEffect(() => {
    if (!ref.current || !rows || !rows.length) return;
    if (!chart.current) chart.current = echarts.init(ref.current);
    const dates = rows.map((r) => r.date.slice(4, 6) + '/' + r.date.slice(6, 8));
    const rowMap = new Map(rows.map((r) => [r.date, r]));
    chart.current.setOption({
      animation: false,
      tooltip: {
        trigger: 'axis', confine: true,
        formatter: (ps) => {
          const r = rowMap.get(rows[ps[0].dataIndex].date) || {};
          return `<b>${ps[0].name}</b><br/>净空单：<b style="color:#e3b341">${fmtInt(Math.abs(r.net ?? 0))} 手</b>`
            + `<br/><span style="color:#8b949e">多 ${fmtInt(r.long)} · 空 ${fmtInt(r.short)}${r.basis != null ? ` · 基差 ${r.basis >= 0 ? '+' : ''}${r.basis}` : ''}</span>`;
        },
      },
      grid: { left: 8, right: 16, top: 14, bottom: 20 },
      xAxis: { type: 'category', data: dates, axisLabel: { fontSize: 10, color: '#8b949e', interval: Math.floor(dates.length / 6) }, axisLine: { lineStyle: { color: '#30363d' } } },
      yAxis: { type: 'value', axisLabel: { fontSize: 10, color: '#8b949e', formatter: (v) => (Math.abs(v) / 10000).toFixed(1) + '万' }, splitLine: { lineStyle: { color: '#21262d' } } },
      series: [{
        name: '净空单', type: 'line', data: rows.map((r) => -(r.net ?? 0)), smooth: true, symbol: 'none',
        lineStyle: { color: '#e3b341', width: 2.4 },
        areaStyle: { color: { type: 'linear', x: 0, y: 0, x2: 0, y2: 1, colorStops: [{ offset: 0, color: 'rgba(227,179,65,.22)' }, { offset: 1, color: 'rgba(227,179,65,.02)' }] } },
        markLine: { silent: true, symbol: 'none', data: [{ yAxis: 0 }], lineStyle: { color: '#8b949e', type: 'dashed' }, label: { show: false } },
      }],
    }, true);
    const ro = () => chart.current?.resize();
    window.addEventListener('resize', ro);
    return () => window.removeEventListener('resize', ro);
  }, [dataKey]); // eslint-disable-line react-hooks/exhaustive-deps
  return <div ref={ref} style={{ width: '100%', height: 200 }} />;
}

/** 趋势区块：品种切换 + 一条净空线（线往上 = 空头加仓） */
function MiniTrend() {
  const [variety, setVariety] = useState('IF');
  const [data, setData] = useState(null);
  useEffect(() => {
    api('futupos/trend?variety=' + variety + '&days=60').then(setData).catch(() => setData(null));
  }, [variety]);
  const latest = data?.latest;
  return (
    <div className="panel" style={{ marginBottom: 10 }}>
      <h3>
        净空单 60 日走势
        <span className="page-tag">线往上 = 空头加仓</span>
      </h3>
      <div className="toolbar" style={{ gap: 6, marginBottom: 6 }}>
        {['IF', 'IH', 'IC', 'IM'].map((v) => (
          <button key={v} className={`chip ${variety === v ? 'on' : ''}`} onClick={() => setVariety(v)}>{v}</button>
        ))}
        {latest && <span className="muted" style={{ fontSize: 11, marginLeft: 'auto' }}>
          当前净空 {fmtInt(Math.abs(latest.net))} 手 · 基差 {latest.basis != null ? (latest.basis >= 0 ? '升水 ' : '贴水 ') + Math.abs(latest.basis) : '—'}
        </span>}
      </div>
      {data?.rows?.length ? <MiniTrendChart rows={data.rows} /> : <div className="empty">加载中…</div>}
      {data?.streakText && <div className="hint" style={{ marginTop: 2 }}>{data.streakText}（{data.contract} 口径）</div>}
    </div>
  );
}

/** 明细区：默认折叠，研究员向 */
function Details({ data, date, setDate, dates, load, loading }) {
  const [open, setOpen] = useState(false);
  const sig = data?.signal;
  return (
    <div className="panel">
      <button className="chip" onClick={() => setOpen(!open)} style={{ width: '100%', textAlign: 'left' }}>
        {open ? '▾ 收起明细' : '▸ 展开明细'}（品种卡 / 多空榜单 / 全部 {data?.members?.length ?? 0} 家会员 / 双图）
      </button>
      {open && (
        <>
          <div className="toolbar" style={{ flexWrap: 'wrap', gap: 6, margin: '8px 0' }}>
            {dates.length > 0 && (
              <select className="date-select" value={date} onChange={(e) => { setDate(e.target.value); load(e.target.value); }}>
                {dates.map((d) => <option key={d} value={d}>{d.slice(4, 6)}/{d.slice(6, 8)}</option>)}
              </select>
            )}
            <button className="mini" onClick={() => load(date)}>刷新</button>
            {loading && <span className="muted" style={{ fontSize: 11 }}>加载中…</span>}
            <span className="muted" style={{ fontSize: 11 }}>{sig?.text}</span>
          </div>
          {/* 结论怎么算的（推导过程透明化） */}
          <div className="panel" style={{ background: 'var(--panel2)', marginBottom: 8 }}>
            <h3>🧮 结论怎么算的</h3>
            <div style={{ fontSize: 12, lineHeight: 1.9 }}>
              <div><b>净持仓</b> = 多单 − 空单（今天前 20 全部席位：{fmtInt(data?.totals?.long)} − {fmtInt(data?.totals?.short)} = {fmtInt(data?.totals?.net)}，即净空 {fmtInt(Math.abs(data?.totals?.net ?? 0))} 手）</div>
              <div><b>较昨日</b> = 今日净持仓 − 昨日存档净持仓 = {fmtInt(data?.totals?.net)} − ({fmtInt(data?.recent?.[1]?.net ?? '—')}) = <span className={netCls(data?.totals?.netChg)}>{fmtChg(data?.totals?.netChg)}</span>（正=净空收窄=回补倾向）</div>
              <div><b>回补/减仓判定</b>：较昨日收窄 ≥1000 手 → 回补；扩大 ≥1000 手 → 减仓；之间 → 小幅</div>
              <div><b>近 3 日累计</b> = 今日净持仓 − 3 个存档前的净持仓（{fmtD(data?.recent?.[3]?.date)}）= {fmtChg(data?.multiDay?.chg3)}</div>
              <div><b>大盘/小盘</b>：IF+IH（大盘）净空变化 {(byCode(data, 'IF') + byCode(data, 'IH'))} 手 vs IC+IM（小盘）{(byCode(data, 'IC') + byCode(data, 'IM'))} 手，差 ≥1000 手即判定集中方向</div>
              <div><b>中信期货</b>：Δ净持仓 = Δ多单 − Δ空单 = {fmtChg(data?.citic?.longChg)} − ({fmtChg(data?.citic?.shortChg)}) = <span className={netCls(data?.citic?.netChg)}>{fmtChg(data?.citic?.netChg)}</span>（正=净空收窄=减空，负=净空扩大=加空）</div>
              <div className="muted" style={{ marginTop: 4 }}>口径：交易所只公布前 20 名会员；空单是股票多头的对冲（也可能是投机做空）；单日增减噪声大，故同时看近 3 日累计与连续天数。</div>
            </div>
          </div>
          {/* 近 8 日存档（按前几天数据判断的依据） */}
          {(data?.recent || []).length > 1 && (
            <div className="panel" style={{ marginBottom: 8 }}>
              <h3>近 {data.recent.length} 日前 20 净空单存档</h3>
              <table className="tbl compact">
                <thead><tr><th>日期</th><th style={{ textAlign: 'right' }}>多单</th><th style={{ textAlign: 'right' }}>空单</th><th style={{ textAlign: 'right' }}>净持仓</th><th style={{ textAlign: 'right' }}>较上日</th><th>源</th></tr></thead>
                <tbody>
                  {data.recent.map((r) => (
                    <tr key={r.date}>
                      <td className="name">{r.date.slice(4, 6)}/{r.date.slice(6, 8)}</td>
                      <td style={{ textAlign: 'right' }}>{fmtInt(r.long)}</td>
                      <td style={{ textAlign: 'right' }}>{fmtInt(r.short)}</td>
                      <td className={netCls(r.net)} style={{ textAlign: 'right', fontWeight: 700 }}>{r.net > 0 ? '+' : ''}{fmtInt(r.net)}</td>
                      <td className={netCls(r.netChg)} style={{ textAlign: 'right' }}>{fmtChg(r.netChg)}</td>
                      <td className="muted" style={{ fontSize: 10 }}>{r.source === 'cffex-csv' ? '中金所CSV' : '东财'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {/* 品种详情卡 */}
          <div className="cards" style={{ marginBottom: 8 }}>
            {(data?.varieties || []).map((v) => (
              <div className="card" key={v.code}>
                <div className="k">{v.code} · {VARIETY_NAMES[v.code]}</div>
                <div className={`v ${netCls(v.net)}`} style={{ fontSize: 18 }}>{v.net > 0 ? '净多 ' : '净空 '}{fmtInt(Math.abs(v.net))}<small>手</small></div>
                <div className="note">多 {fmtInt(v.long)} · 空 {fmtInt(v.short)} · 空/多 {v.ratio ?? '—'}{v.netChg != null && <> · 较上日 <span className={netCls(v.netChg)}>{fmtChg(v.netChg)}</span></>}<br />{v.contracts.length} 个合约合计</div>
              </div>
            ))}
            <div className="card">
              <div className="k">前 20 合计</div>
              <div className={`v ${netCls(data?.totals?.net)}`} style={{ fontSize: 18 }}>净空 {fmtInt(Math.abs(data?.totals?.net ?? 0))}<small>手</small></div>
              <div className="note">多 {fmtInt(data?.totals?.long)} · 空 {fmtInt(data?.totals?.short)}</div>
            </div>
          </div>
          {/* 中信分品种 */}
          {data?.citic && (
            <div className="panel" style={{ background: 'var(--panel2)', borderColor: 'var(--accent)' }}>
              <h3>🏦 中信期货 · 分品种净空</h3>
              <div className="cards" style={{ marginBottom: 0 }}>
                {(data.citic.detail || []).map((g) => (
                  <div key={g.variety} style={{ background: 'var(--panel)', borderRadius: 6, padding: '5px 9px' }}>
                    <div className="muted" style={{ fontSize: 10, fontWeight: 700 }}>{g.variety} {VARIETY_NAMES[g.variety]}</div>
                    <div style={{ fontSize: 13, fontWeight: 700 }} className={netCls(g.net)}>{g.net > 0 ? '净多 ' : '净空 '}{fmtInt(Math.abs(g.net))}</div>
                    <div style={{ fontSize: 10, color: 'var(--muted)' }}>多 {fmtInt(g.long)} · 空 {fmtInt(g.short)} · {g.netChg > 0 ? '减空 ' : '加空 '}{fmtInt(Math.abs(g.netChg))}</div>
                  </div>
                ))}
              </div>
            </div>
          )}
          {/* 净空/净多双榜 */}
          <div className="row2">
            {[
              { key: 'short', title: '🧊 净空单 Top（空方席位）', rows: data?.netShortTop, cls: 'down' },
              { key: 'long', title: '🔥 净多单 Top（多方席位）', rows: data?.netLongTop, cls: 'up' },
            ].map((sec) => (
              <div className="panel" key={sec.key}>
                <h3>{sec.title}</h3>
                <table className="tbl compact">
                  <thead><tr><th>会员</th><th>类型</th><th style={{ textAlign: 'right' }}>净额(手)</th><th style={{ textAlign: 'right' }}>日变化</th></tr></thead>
                  <tbody>
                    {(sec.rows || []).map((m) => (
                      <tr key={m.seat}>
                        <td className="name">{m.seat}</td>
                        <td><KindTag kind={m.kind} /></td>
                        <td className={sec.cls} style={{ textAlign: 'right', fontWeight: 700 }}>{fmtInt(sec.key === 'short' ? m.netShort : m.netLong)}</td>
                        <td className={netCls(sec.key === 'short' ? -m.netChg : m.netChg)} style={{ textAlign: 'right' }}>{fmtChg(m.netChg)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ))}
          </div>
          {/* 全部会员 */}
          <div className="panel">
            <h3>全部上榜会员（跨品种跨合约合计）</h3>
            <table className="tbl compact">
              <thead><tr><th>会员</th><th>类型</th><th style={{ textAlign: 'right' }}>多单</th><th style={{ textAlign: 'right' }}>空单</th><th style={{ textAlign: 'right' }}>净持仓</th><th style={{ textAlign: 'right' }}>日变化</th></tr></thead>
              <tbody>
                {(data?.members || []).map((m) => (
                  <tr key={m.seat} className={m.seat === data.citic?.seat ? 'row-today' : ''}>
                    <td className="name">{m.seat}{m.seat === data.citic?.seat && <small> · 重点关注</small>}</td>
                    <td><KindTag kind={m.kind} /></td>
                    <td style={{ textAlign: 'right' }}>{fmtInt(m.long)}</td>
                    <td style={{ textAlign: 'right' }}>{fmtInt(m.short)}</td>
                    <td className={netCls(m.net)} style={{ textAlign: 'right', fontWeight: 700 }}>{m.net > 0 ? '+' : ''}{fmtInt(m.net)}</td>
                    <td className={netCls(m.netChg)} style={{ textAlign: 'right' }}>{fmtChg(m.netChg)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="hint" style={{ marginTop: 4 }}>
            {data?.note} 净持仓 = 多单 − 空单（红=净多，绿=净空）；席位为客户混合持仓（对冲+投机），属性分类人工整理仅供参考。
            <br />解读局限（重要）：空单减少通常解读为「对冲需求下降、机构对现货转乐观」，但也可能源于「股票现货已卖出、不再需要对冲」——两种情况现货行为相反，需结合当日现货涨跌、成交额、涨停/跌停家数交叉验证（后续版本接入）。
          </div>
        </>
      )}
    </div>
  );
}

const fmtD = (d) => (d ? d.slice(4, 6) + '/' + d.slice(6, 8) : '—');
const byCode = (data, code) => {
  const v = (data?.varieties || []).find((x) => x.code === code);
  return v?.netChg != null ? (v.netChg > 0 ? '+' : '') + v.netChg.toLocaleString() : '—';
};

const KIND_CLS = {
  '投机/日内': { background: 'rgba(240,136,62,.12)', color: '#f0883e' },
  '套保/机构': { background: 'rgba(88,166,255,.12)', color: '#58a6ff' },
  '趋势/主动': { background: 'rgba(163,113,247,.14)', color: '#a371f7' },
  '外资': { background: 'rgba(46,204,143,.12)', color: '#2ecc8f' },
  '外资/机构': { background: 'rgba(46,204,143,.12)', color: '#2ecc8f' },
  其他: { background: 'var(--panel2)', color: 'var(--muted)' },
};
const KindTag = ({ kind }) => {
  const s = KIND_CLS[kind] || KIND_CLS['其他'];
  return <em style={{ fontStyle: 'normal', fontSize: 10, fontWeight: 700, padding: '1px 6px', borderRadius: 4, ...s }}>{kind}</em>;
};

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
  useEffect(() => {
    const t = setInterval(() => { if (date) load(date); }, 5 * 60_000);
    return () => clearInterval(t);
  }, [date]); // eslint-disable-line react-hooks/exhaustive-deps

  const dates = data?.dates || [];
  const citic = data?.citic;

  return (
    <div className="page">
      <h2 className="page-title">
        机构多空
        {data?.date && <span className="page-tag">数据日 {data.date.slice(4, 6)}/{data.date.slice(6, 8)}</span>}
      </h2>

      {err && <div className="empty">{err}</div>}
      {!data && !err && <div className="empty">加载中…</div>}
      {data && !data.date && <div className="empty">暂无快照数据（收盘后自动落盘，约 17 点更新齐）</div>}

      {data?.date && (
        <>
          {/* ① 结论 */}
          <ConclusionCard data={data} />
          {/* ①.5 期指 × 现货交叉验证 */}
          <CrossCard data={data} />
          {/* ② 四品种箭头 */}
          <VarietyArrows varieties={data.varieties} />
          {/* ③ 中信 */}
          {citic && (
            <div className="panel" style={{ marginBottom: 10, borderColor: 'var(--accent)' }}>
              <h3>🏦 中信期货 · 全市场最大空头席位</h3>
              <div style={{ display: 'flex', alignItems: 'baseline', gap: 14, flexWrap: 'wrap' }}>
                <div>
                  <div style={{ fontSize: 26, fontWeight: 800 }} className={citic.netShort > 0 ? 'down' : 'up'}>
                    {citic.netShort > 0 ? '净空 ' : '净多 '}{fmtInt(Math.abs(citic.netShort || citic.netLong))}
                    <small style={{ fontSize: 12, color: 'var(--muted)' }}> 手</small>
                  </div>
                  <div className="note" style={{ fontSize: 11 }}>多单 {fmtInt(citic.long)} · 空单 {fmtInt(citic.short)}</div>
                </div>
                <div style={{ fontSize: 13 }}>
                  今日<span className={netCls(citic.netChg)}>{citic.netChg > 0 ? '减空 ' : '加空 '}{fmtInt(Math.abs(citic.netChg))} 手</span>
                  <span className="muted" style={{ fontSize: 11 }}>（投机/日内属性为主，别过度解读）</span>
                </div>
              </div>
            </div>
          )}
          {/* ④ 极简趋势 */}
          <MiniTrend />
          {/* ⑤ 折叠明细 */}
          <Details data={data} date={date} setDate={setDate} dates={dates} load={load} loading={loading} />
        </>
      )}
    </div>
  );
}
