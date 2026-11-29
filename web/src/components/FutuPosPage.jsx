// 机构多空 v4（极简大白话版）：
// 彻底消灭「净空收窄/扩大/净空减」等双重否定行话，直接用「偏多/偏空」「多单加减 vs 空单加减」「方向资金 vs 套保盘」
// 一眼看懂今天主力到底是在加仓看涨、顺势套保、还是真砸盘。
import { useEffect, useRef, useState } from 'react';
import echarts from '../lib/echarts.js';
import { api } from '../lib/api.js';
import { judgeActualBias } from './FutuPosBrief.jsx';

const VARIETY_NAMES = { IF: '沪深300', IH: '上证50', IC: '中证500', IM: '中证1000' };
const VARIETY_GROUP = { IF: '大盘', IH: '大盘', IC: '小盘', IM: '小盘' };
const fmtInt = (v) => (v == null ? '—' : Number(v).toLocaleString('zh-CN'));
const fmtWan = (v) => {
  if (v == null) return '—';
  const a = Math.abs(v);
  const s = a >= 10000 ? `${(a / 10000).toFixed(2)}万` : fmtInt(a);
  return `${v > 0 ? '+' : v < 0 ? '-' : ''}${s}`;
};
const fmtSigned = (v) => (v == null ? '—' : `${v > 0 ? '+' : ''}${Number(v).toLocaleString('zh-CN')}`);
const fmtPct = (v, d = 2) => (v == null ? '—' : `${v > 0 ? '+' : ''}${Number(v).toFixed(d)}%`);
const netCls = (net) => (net == null ? 'muted' : net > 0 ? 'up' : net < 0 ? 'down' : 'muted');

// 直白方向表达：绝不用「净空减」这种双重否定！
// netChg > 0 = 多单增幅 > 空单增幅 = 偏多；netChg < 0 = 空单增幅 > 多单增幅 = 偏空
const fmtDir = (netChg, unit = '手') => {
  if (netChg == null) return '—';
  if (netChg === 0) return '持平';
  return netChg > 0 ? `偏多 +${fmtInt(netChg)}${unit}` : `偏空 -${fmtInt(-netChg)}${unit}`;
};
const fmtPosAction = (v, side) => {
  if (v == null) return '—';
  if (v === 0) return `${side}不动`;
  return v > 0 ? `${side}加仓 +${fmtInt(v)}` : `${side}减仓 ${fmtInt(v)}`;
};

const KIND_CLS = {
  '投机/日内': { background: 'rgba(240,136,62,.14)', color: '#f0883e' },
  '套保/机构': { background: 'rgba(88,166,255,.14)', color: '#58a6ff' },
  '趋势/主动': { background: 'rgba(163,113,247,.16)', color: '#a371f7' },
  '外资': { background: 'rgba(46,204,143,.14)', color: '#2ecc8f' },
  '外资/机构': { background: 'rgba(46,204,143,.14)', color: '#2ecc8f' },
  其他: { background: 'var(--panel2)', color: 'var(--muted)' },
};
const KindTag = ({ kind }) => (
  <em style={{ fontStyle: 'normal', fontSize: 10, fontWeight: 700, padding: '1px 6px', borderRadius: 4, ...(KIND_CLS[kind] || KIND_CLS['其他']) }}>
    {kind}
  </em>
);

function evalSpotTone(spot) {
  if (!spot) return null;
  const idxAvg = spot.indices?.length ? spot.indices.reduce((a, i) => a + (i.pct ?? 0), 0) / spot.indices.length : null;
  let score = 0;
  if (idxAvg != null) score += idxAvg > 0.3 ? 2 : idxAvg < -0.3 ? -2 : 0;
  if (spot.zhaRate != null) score += spot.zhaRate < 0.3 ? 1 : -1;
  if (spot.advancers != null && spot.decliners != null) {
    const r = spot.advancers / Math.max(1, spot.advancers + spot.decliners);
    score += r > 0.55 ? 2 : r < 0.45 ? -2 : 0;
  }
  return score >= 3 ? '强' : score <= -3 ? '弱' : '中性';
}

function ScoreMeter({ score = 0 }) {
  // -5 ~ +5 刻度条，0 在中间，±2 为高置信门槛虚线
  const clamped = Math.max(-5, Math.min(5, Number(score) || 0));
  const pct = ((clamped + 5) / 10) * 100;
  const barColor = clamped >= 2 ? 'var(--up)' : clamped <= -2 ? 'var(--down)' : 'var(--accent)';
  return (
    <div style={{ marginTop: 8, marginBottom: 6 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10, color: 'var(--muted)', marginBottom: 3 }}>
        <span>-5 强偏空</span>
        <span>-2 偏空线</span>
        <span>0 中性</span>
        <span>+2 偏多线</span>
        <span>+5 强偏多</span>
      </div>
      <div style={{ position: 'relative', height: 10, borderRadius: 5, background: 'linear-gradient(90deg, rgba(46,204,143,.32) 0%, rgba(255,255,255,.07) 35%, rgba(255,255,255,.07) 65%, rgba(248,81,73,.32) 100%)', border: '1px solid var(--border)' }}>
        <div style={{ position: 'absolute', left: '30%', top: 0, bottom: 0, width: 1, background: 'rgba(46,204,143,.45)' }} />
        <div style={{ position: 'absolute', left: '50%', top: 0, bottom: 0, width: 1, background: 'rgba(255,255,255,.25)' }} />
        <div style={{ position: 'absolute', left: '70%', top: 0, bottom: 0, width: 1, background: 'rgba(248,81,73,.45)' }} />
        <div style={{
          position: 'absolute', top: -3, left: `calc(${pct}% - 7px)`,
          width: 14, height: 14, borderRadius: '50%', background: barColor,
          border: '2px solid #fff', boxShadow: '0 0 8px rgba(0,0,0,.45)',
        }} />
      </div>
    </div>
  );
}

function ConclusionCard({ data }) {
  const t = data?.totals || {};
  const styleSig = data?.styleSignal;
  const spot = data?.spot;
  const byKind = data?.byKind || [];
  const chg = t.netChg;
  const lChg = t.longChg ?? 0;
  const sChg = t.shortChg ?? 0;

  // 拆出「套保盘」vs「方向盘（趋势+投机+外资）」
  const hedge = byKind.find((g) => g.kind === '套保/机构');
  const trend = byKind.find((g) => g.kind === '趋势/主动');
  const spec = byKind.find((g) => g.kind === '投机/日内');
  const foreign = byKind.find((g) => g.kind === '外资');
  const hedgeNetChg = hedge?.netChg ?? 0;

  // 优先使用后端 2 年实测共振评分仪（含 IM 增量蜘蛛网 + 基差日变 + 国家队 ETF 护盘锚），无 scorecard 时降级
  const sc = data?.scorecard;
  const fb = judgeActualBias(data);
  const level = sc ? sc.level : fb.bias;
  const tone = level === 'bull' ? 'up' : level === 'bear' ? 'down' : 'muted';
  const headline = sc ? sc.tag : fb.tag;
  const badge = chg != null ? fmtDir(chg) : '';
  const plainWhy = sc ? sc.summary : `${fb.reason}${fb.stat ? `（${fb.stat}）` : ''}。`;
  const advice = sc ? sc.advice : fb.advice;
  const factors = sc?.factors || [];
  const nfAnchor = sc?.natflowAnchor;
  const overnight = sc?.overnight;

  const maxBar = Math.max(Math.abs(lChg), Math.abs(sChg), 1);
  const borderColor = tone === 'up' ? 'var(--up)' : tone === 'down' ? 'var(--down)' : undefined;

  return (
    <div className="panel" style={{ marginBottom: 10, borderColor, borderWidth: borderColor ? 2 : 1, padding: '12px 14px' }}>
      {/* 第一行：明日方向实测评分仪主结论 */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <b style={{ fontSize: 21 }} className={tone}>{headline}</b>
        {badge && <span className={`v2-pill ${netCls(chg)}`} style={{ fontWeight: 700 }}>{badge}</span>}
        {styleSig?.label && <span className="v2-pill">{styleSig.label}</span>}
        {data?.multiDay?.chg3 != null && (
          <span className="v2-pill">
            近3日累计 <b className={netCls(data.multiDay.chg3)}>{fmtDir(data.multiDay.chg3, '')}</b>
          </span>
        )}
      </div>

      {/* -5 ~ +5 红绿刻度仪 */}
      {sc && <ScoreMeter score={sc.score} />}

      {/* 透明加减分因子胶囊（点击/悬停看 2 年实测依据） */}
      {factors.length > 0 && (
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
          {factors.map((f, i) => (
            <span
              key={i}
              title={`${f.detail} · ${f.stat}`}
              style={{
                fontSize: 11.5, padding: '3px 8px', borderRadius: 5, fontWeight: 600,
                background: f.delta > 0 ? 'rgba(248,81,73,.14)' : 'rgba(46,204,143,.14)',
                border: `1px solid ${f.delta > 0 ? 'rgba(248,81,73,.35)' : 'rgba(46,204,143,.35)'}`,
                color: f.delta > 0 ? 'var(--up)' : 'var(--down)',
              }}
            >
              {f.name} <b>{f.delta > 0 ? '+' : ''}{f.delta}</b>
              <small style={{ opacity: 0.78, fontWeight: 400, marginLeft: 4 }}>{f.stat}</small>
            </span>
          ))}
        </div>
      )}

      {/* 第二行：大白话解释 + 明日操作参考 */}
      {plainWhy && <div style={{ fontSize: 12.5, marginTop: 8, lineHeight: 1.55 }}>{plainWhy}</div>}
      {advice && (
        <div style={{ fontSize: 12, marginTop: 6, padding: '6px 10px', borderRadius: 6, background: 'var(--panel2)', borderLeft: `3px solid ${borderColor || 'var(--muted)'}` }}>
          <b>💡 次日操作参考：</b>{advice}
        </div>
      )}

      {/* 抄底安全度 & 最优标的指南（399天 6指数实测） */}
      {sc?.dipAdvisor && (
        <div style={{
          marginTop: 8, padding: '8px 10px', borderRadius: 6, background: 'var(--panel2)',
          borderLeft: `3px solid ${sc.dipAdvisor.tone === 'up' ? 'var(--up)' : sc.dipAdvisor.tone === 'down' ? 'var(--down)' : 'var(--muted)'}`,
        }}>
          <div style={{ fontSize: 12.5, fontWeight: 700 }} className={sc.dipAdvisor.tone}>{sc.dipAdvisor.title}</div>
          <div style={{ fontSize: 12, marginTop: 3 }}><b>标的建议：</b>{sc.dipAdvisor.pick}</div>
          <div className="muted" style={{ fontSize: 10.5, marginTop: 2 }}>{sc.dipAdvisor.stat}</div>
        </div>
      )}

      {/* 跨市场硬核联动条：国家队宽基 ETF 护盘锚 + 隔夜外盘开盘跳空提示 */}
      {(nfAnchor || overnight) && (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
          {nfAnchor && (
            <div style={{ flex: '1 1 240px', background: 'var(--panel2)', borderRadius: 6, padding: '6px 10px', fontSize: 11.5 }}>
              <span className="muted">🛡 国家队宽基ETF（{nfAnchor.date.slice(4, 6)}/{nfAnchor.date.slice(6, 8)}）：</span>
              <b className={nfAnchor.tone}>{nfAnchor.label}</b>
              <div className="muted" style={{ fontSize: 10, marginTop: 2 }}>400天实测：高强度申购次日沪深300涨率 66.7%，大额赎回降至 48.4%</div>
            </div>
          )}
          {overnight && (
            <div style={{ flex: '1 1 260px', background: 'var(--panel2)', borderRadius: 6, padding: '6px 10px', fontSize: 11.5 }}>
              <span className="muted">🌙 隔夜外盘开盘锚：</span>
              <b className={overnight.tone}>{overnight.openBias}</b>
              <span className="muted" style={{ marginLeft: 6 }}>
                {overnight.items.map((x) => `${x.name.replace(/期货|指数/g, '')} ${fmtPct(x.pct)}`).join(' · ')}
              </span>
              <div className="muted" style={{ fontSize: 10, marginTop: 2 }}>{overnight.note}</div>
            </div>
          )}
        </div>
      )}

      {/* 第三行：两栏直观对比 —「今天加了什么单」vs「是谁干的」 */}
      <div className="row2" style={{ marginTop: 10, gap: 10 }}>
        <div style={{ background: 'var(--panel2)', borderRadius: 8, padding: '8px 10px' }}>
          <div style={{ fontSize: 11, color: 'var(--muted)', marginBottom: 6 }}>① 今天到底加了什么单？（全品种前20合计）</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
                <span>🔴 多单（看涨）</span>
                <b className={lChg >= 0 ? 'up' : 'down'}>{fmtPosAction(lChg, '')} 手</b>
              </div>
              <div style={{ height: 6, background: 'rgba(255,255,255,.06)', borderRadius: 3, marginTop: 3, overflow: 'hidden' }}>
                <div style={{ height: '100%', width: `${Math.round((Math.abs(lChg) / maxBar) * 100)}%`, background: lChg >= 0 ? 'var(--up)' : '#666', borderRadius: 3 }} />
              </div>
            </div>
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
                <span>🟢 空单（看跌/套保）</span>
                <b className={sChg > 0 ? 'down' : 'up'}>{fmtPosAction(sChg, '')} 手</b>
              </div>
              <div style={{ height: 6, background: 'rgba(255,255,255,.06)', borderRadius: 3, marginTop: 3, overflow: 'hidden' }}>
                <div style={{ height: '100%', width: `${Math.round((Math.abs(sChg) / maxBar) * 100)}%`, background: sChg > 0 ? 'var(--down)' : '#666', borderRadius: 3 }} />
              </div>
            </div>
          </div>
          <div className="muted" style={{ fontSize: 10.5, marginTop: 6 }}>
            相抵结果：<b className={netCls(chg)}>{fmtDir(chg)}</b> · 当前净空占比 <b>{t.netShortRatio ?? '—'}%</b>
            {t.ratioPctile != null && `（近${data.multiDay?.sampleDays || 20}日 ${t.ratioPctile}% 分位）`}
          </div>
        </div>

        <div style={{ background: 'var(--panel2)', borderRadius: 8, padding: '8px 10px' }}>
          <div style={{ fontSize: 11, color: 'var(--muted)', marginBottom: 6 }}>② 是谁干的？（套保盘 vs 赌方向资金）</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 5, fontSize: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span>🛡 <b>套保/机构</b>（买股锁风险为主）</span>
              <b className={netCls(hedgeNetChg)}>{fmtDir(hedgeNetChg, '')}</b>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span>🎯 <b>趋势/主动</b>（东证/永安等赌方向）</span>
              <b className={netCls(trend?.netChg)}>{fmtDir(trend?.netChg, '')}</b>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span>⚡ <b>投机/日内</b>（中信等短线情绪）</span>
              <b className={netCls(spec?.netChg)}>{fmtDir(spec?.netChg, '')}</b>
            </div>
            {foreign && (
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span>🌍 <b>外资通道</b>（瑞银/中金等）</span>
                <b className={netCls(foreign.netChg)}>{fmtDir(foreign.netChg, '')}</b>
              </div>
            )}
          </div>
          {spot && (
            <div className="muted" style={{ fontSize: 10.5, marginTop: 6 }}>
              今日现货：{(spot.indices || []).slice(0, 2).map((i) => `${i.name} ${fmtPct(i.pct)}`).join(' · ')}
              {spot.ztCount != null && ` · 涨停${spot.ztCount}/跌停${spot.dtCount ?? 0}`}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// 双创补充观测（创业板 + 科创板50：中金所尚未上市双创期指，用 ETF 期权 PCR + 双创宽基 ETF 净申赎补齐）
function DualTechPanel({ dualTech }) {
  if (!dualTech) return null;
  const items = [
    { key: 'cyb', d: dualTech.cyb, proxy: 'IM / IC' },
    { key: 'kc50', d: dualTech.kc50, proxy: 'IM / IC' },
  ];
  return (
    <div className="panel" style={{ marginBottom: 10 }}>
      <h3 style={{ marginBottom: 8 }}>
        🚀 双创补充观测（创业板 · 科创板50）
        <span className="page-tag">中金所暂无双创期指 · 用 ETF 期权 PCR + 宽基 ETF 净申赎替代</span>
      </h3>
      <div className="row2" style={{ gap: 10 }}>
        {items.map(({ key, d }) => (
          <div key={key} style={{ background: 'var(--panel2)', borderRadius: 8, padding: '10px 12px', border: '1px solid var(--border)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
              <b style={{ fontSize: 13.5 }}>{d.name}</b>
              <span className="muted" style={{ fontSize: 10.5 }}>{d.optCode}</span>
            </div>
            <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', alignItems: 'baseline', marginBottom: 6 }}>
              <div>
                <div className="muted" style={{ fontSize: 10 }}>期权成交 PCR（沽/购）</div>
                <b style={{ fontSize: 18 }} className={d.pcrTone}>
                  {d.pcrVol != null ? `${d.pcrVol}%` : '—'}
                </b>
                <span className="muted" style={{ fontSize: 11, marginLeft: 6 }}>{d.pcrLabel}</span>
              </div>
              <div>
                <div className="muted" style={{ fontSize: 10 }}>持仓 PCR</div>
                <b style={{ fontSize: 14 }}>{d.pcrHold != null ? `${d.pcrHold}%` : '—'}</b>
              </div>
              {d.moneyYi != null && (
                <div>
                  <div className="muted" style={{ fontSize: 10 }}>期权成交额</div>
                  <b style={{ fontSize: 13 }}>{d.moneyYi} 亿</b>
                </div>
              )}
            </div>
            <div className="muted" style={{ fontSize: 11, display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              {d.callWan != null && <span>认购 <b>{d.callWan}万张</b> / 认沽 <b>{d.putWan}万张</b></span>}
              <span>
                宽基ETF({dualTech.etfDate ? `${dualTech.etfDate.slice(4, 6)}/${dualTech.etfDate.slice(6, 8)}` : '最新'})：
                <b className={netCls(d.etfNet1)}>{d.etfNet1 != null ? `${d.etfNet1 >= 0 ? '+' : ''}${d.etfNet1}亿` : '—'}</b>
                {d.etfNet5 != null && <>（5日 <b className={netCls(d.etfNet5)}>{d.etfNet5 >= 0 ? '+' : ''}{d.etfNet5}亿</b>）</>}
              </span>
            </div>
          </div>
        ))}
      </div>
      <div className="hint" style={{ fontSize: 10.5, marginTop: 6 }}>
        💡 期权 PCR 判读：PCR ≥ 80% 为认沽极度恐慌（常接近阶段底）；PCR ≤ 35% 为认购过热（警惕回落）；40%~60% 偏多活跃。
      </div>
    </div>
  );
}

// 交易侠风格：左右对称多空能量条（Butterfly Bar）—— 一眼看清今天谁在领涨做多、谁在砸空
function ButterflyPanel({ topMovers }) {
  const bull = topMovers?.bullTop || [];
  const bear = topMovers?.bearTop || [];
  if (!bull.length && !bear.length) return null;
  const maxAbs = Math.max(
    ...bull.map((x) => Math.abs(x.netChg || 0)),
    ...bear.map((x) => Math.abs(x.netChg || 0)),
    1,
  );
  const rows = Math.max(bull.length, bear.length);

  return (
    <div className="panel" style={{ marginBottom: 10 }}>
      <h3 style={{ marginBottom: 8 }}>
        ⚔ 今日多空主力博弈能量条（Butterfly Bar）
        <span className="page-tag">左红=今日偏多加仓最猛 Top8 · 右绿=今日偏空加空最猛 Top8</span>
      </h3>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
        {Array.from({ length: rows }).map((_, i) => {
          const b = bull[i];
          const s = bear[i];
          const bw = b ? Math.max(6, Math.round((Math.abs(b.netChg) / maxAbs) * 100)) : 0;
          const sw = s ? Math.max(6, Math.round((Math.abs(s.netChg) / maxAbs) * 100)) : 0;
          return (
            <div key={i} style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, alignItems: 'center', fontSize: 11.5 }}>
              {/* 左：偏多加仓（柱向右对齐中轴） */}
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                {b ? (
                  <>
                    <span style={{ minWidth: 56, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', fontWeight: 600 }} title={`${b.seat} (${b.kind})`}>
                      {b.seat.replace('期货', '')}
                    </span>
                    <span className="up bold" style={{ minWidth: 46, textAlign: 'right', fontSize: 11 }}>+{fmtInt(b.netChg)}</span>
                    <div style={{ flex: 1, height: 12, background: 'rgba(255,255,255,.04)', borderRadius: 3, display: 'flex', justifyContent: 'flex-end', overflow: 'hidden' }}>
                      <div style={{ width: `${bw}%`, height: '100%', background: 'linear-gradient(90deg, rgba(248,81,73,.35), rgba(248,81,73,.88))', borderRadius: 3 }} />
                    </div>
                  </>
                ) : <div />}
              </div>
              {/* 右：偏空加空（柱向左对齐中轴） */}
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                {s ? (
                  <>
                    <div style={{ flex: 1, height: 12, background: 'rgba(255,255,255,.04)', borderRadius: 3, overflow: 'hidden' }}>
                      <div style={{ width: `${sw}%`, height: '100%', background: 'linear-gradient(90deg, rgba(46,204,143,.88), rgba(46,204,143,.35))', borderRadius: 3 }} />
                    </div>
                    <span className="down bold" style={{ minWidth: 48, fontSize: 11 }}>{fmtInt(s.netChg)}</span>
                    <span style={{ minWidth: 56, textAlign: 'right', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', fontWeight: 600 }} title={`${s.seat} (${s.kind})`}>
                      {s.seat.replace('期货', '')}
                    </span>
                  </>
                ) : <div />}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// 重点机构分品种透视面板
function InstPanel({ data }) {
  const keyInsts = data?.keyInsts || (data?.citic ? [data.citic] : []);
  const [activeSeat, setActiveSeat] = useState(keyInsts[0]?.seat || '中信期货');
  const cur = keyInsts.find((x) => x.seat === activeSeat) || keyInsts[0];

  if (!keyInsts.length) return null;

  return (
    <div className="panel" style={{ marginBottom: 10 }}>
      <h3 style={{ marginBottom: 8 }}>
        🏛 重点大机构今天买了啥 / 空了啥
        <span className="page-tag">点击切换机构 · 红=偏多加仓 / 绿=偏空加空</span>
      </h3>

      <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', marginBottom: 8 }}>
        {keyInsts.map((m) => (
          <button
            key={m.seat}
            className={`mini ${cur?.seat === m.seat ? 'active-mini' : ''}`}
            onClick={() => setActiveSeat(m.seat)}
          >
            {m.seat.replace('期货', '')}
            <span className={netCls(m.netChg)} style={{ marginLeft: 4, fontSize: 10, fontWeight: 700 }}>
              {m.netChg == null ? '' : m.netChg > 0 ? `多+${fmtInt(m.netChg)}` : `空-${fmtInt(-m.netChg)}`}
            </span>
          </button>
        ))}
      </div>

      {cur && (
        <div style={{ background: 'var(--panel2)', borderRadius: 8, padding: '8px 10px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 6, fontSize: 12 }}>
            <b>{cur.seat}</b>
            <KindTag kind={cur.kind} />
            <span className={netCls(cur.netChg)} style={{ fontWeight: 700 }}>
              今日净动作：{fmtDir(cur.netChg)}
            </span>
            <span className="muted" style={{ fontSize: 11 }}>
              （多单 {fmtSigned(cur.longChg)} · 空单 {fmtSigned(cur.shortChg)} · 总{cur.net < 0 ? `净空 ${fmtInt(-cur.net)}` : `净多 ${fmtInt(cur.net)}`} 手）
            </span>
          </div>
          {(cur.detail || []).length > 0 && (
            <table className="tbl compact">
              <thead>
                <tr>
                  <th>品种</th>
                  <th style={{ textAlign: 'right' }}>今天多单变化</th>
                  <th style={{ textAlign: 'right' }}>今天空单变化</th>
                  <th style={{ textAlign: 'right' }}>今日净方向</th>
                  <th style={{ textAlign: 'right' }}>总持仓净额</th>
                </tr>
              </thead>
              <tbody>
                {cur.detail.map((d) => (
                  <tr key={d.variety}>
                    <td className="name"><b>{d.variety}</b> <small className="muted">{VARIETY_NAMES[d.variety]}</small></td>
                    <td className={d.longChg >= 0 ? 'up' : 'down'} style={{ textAlign: 'right' }}>{fmtSigned(d.longChg)}</td>
                    <td className={d.shortChg > 0 ? 'down' : 'up'} style={{ textAlign: 'right' }}>{fmtSigned(d.shortChg)}</td>
                    <td className={netCls(d.netChg)} style={{ textAlign: 'right', fontWeight: 700 }}>{fmtDir(d.netChg, '')}</td>
                    <td className={netCls(d.net)} style={{ textAlign: 'right' }}>{d.net < 0 ? `净空 ${fmtInt(-d.net)}` : `净多 ${fmtInt(d.net)}`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </div>
  );
}

// 双轴 ECharts 走势图：支持「全合约汇总」「净空占比×现货」「净空手数×现货」「基差×年化贴水」
function DualTrendChart({ mode, metric, rows, varietyName }) {
  const ref = useRef(null);
  const chart = useRef(null);
  const dataKey = `${mode}_${metric}_${(rows || []).length}_${rows?.at(-1)?.date || ''}_${rows?.at(-1)?.net || 0}`;

  useEffect(() => {
    if (!ref.current || !rows?.length) return;
    if (!chart.current) chart.current = echarts.init(ref.current);

    const dates = rows.map((r) => `${r.date.slice(4, 6)}/${r.date.slice(6, 8)}`);
    const step = Math.max(1, Math.floor(dates.length / 6));

    let option;
    if (mode === 'ALL') {
      const asc = [...rows].reverse();
      const d2 = asc.map((r) => `${r.date.slice(4, 6)}/${r.date.slice(6, 8)}`);
      option = {
        animation: false,
        tooltip: {
          trigger: 'axis', confine: true,
          formatter: (ps) => {
            const idx = ps[0]?.dataIndex ?? 0;
            const r = asc[idx];
            if (!r) return '';
            return `<b>${r.date.slice(0, 4)}-${r.date.slice(4, 6)}-${r.date.slice(6, 8)}</b><br/>`
              + `今日净方向：<b style="color:${(r.netChg || 0) >= 0 ? '#f85151' : '#2ecc8f'}">${fmtDir(r.netChg)}</b><br/>`
              + `全合约净空：<b>${fmtInt(Math.abs(r.net))}</b> 手（占比 <b>${r.netShortRatio ?? '—'}%</b>）`;
          },
        },
        legend: { top: 0, textStyle: { fontSize: 10, color: '#8b949e' }, itemWidth: 12 },
        grid: { left: 44, right: 52, top: 28, bottom: 22 },
        xAxis: { type: 'category', data: d2, axisLabel: { fontSize: 10, color: '#8b949e', interval: Math.max(0, Math.floor(d2.length / 6) - 1) }, axisLine: { lineStyle: { color: '#30363d' } } },
        yAxis: [
          { type: 'value', name: '占比%', scale: true, nameTextStyle: { fontSize: 10, color: '#8b949e' }, axisLabel: { fontSize: 10, color: '#e3b341', formatter: (v) => `${v}%` }, splitLine: { lineStyle: { color: '#21262d' } } },
          { type: 'value', name: '日变(手)', nameTextStyle: { fontSize: 10, color: '#8b949e' }, axisLabel: { fontSize: 10, color: '#8b949e', formatter: (v) => `${(v / 10000).toFixed(1)}万` }, splitLine: { show: false } },
        ],
        series: [
          {
            name: '每日净方向(红偏多/绿偏空)', type: 'bar', yAxisIndex: 1, barMaxWidth: 14,
            data: asc.map((r) => ({
              value: r.netChg ?? 0,
              itemStyle: { color: (r.netChg ?? 0) >= 0 ? 'rgba(248,81,73,.72)' : 'rgba(46,204,143,.65)' },
            })),
          },
          {
            name: '净空占比%', type: 'line', yAxisIndex: 0, smooth: true, symbol: 'circle', symbolSize: 4,
            data: asc.map((r) => r.netShortRatio),
            lineStyle: { color: '#e3b341', width: 2.2 },
            itemStyle: { color: '#e3b341' },
          },
        ],
      };
    } else if (metric === 'basis') {
      option = {
        animation: false,
        tooltip: {
          trigger: 'axis', confine: true,
          formatter: (ps) => {
            const idx = ps[0]?.dataIndex ?? 0;
            const r = rows[idx];
            if (!r) return '';
            const bTxt = r.basis != null ? `${r.basis >= 0 ? '升水' : '贴水'} ${Math.abs(r.basis)} 点 (${fmtPct(r.basisPct)})` : '—';
            return `<b>${r.date.slice(0, 4)}-${r.date.slice(4, 6)}-${r.date.slice(6, 8)}</b><br/>`
              + `现货：${r.indexClose ?? '—'} · 期货：${r.settle ?? '—'}<br/>`
              + `基差：<b style="color:${(r.basis || 0) >= 0 ? '#f85151' : '#2ecc8f'}">${bTxt}</b><br/>`
              + `年化基差率：<b>${r.annBasisPct != null ? fmtPct(r.annBasisPct, 1) : '—'}</b>（距交割 ${r.dte ?? '—'} 天）`;
          },
        },
        legend: { top: 0, textStyle: { fontSize: 10, color: '#8b949e' }, itemWidth: 12 },
        grid: { left: 46, right: 48, top: 28, bottom: 22 },
        xAxis: { type: 'category', data: dates, axisLabel: { fontSize: 10, color: '#8b949e', interval: step }, axisLine: { lineStyle: { color: '#30363d' } } },
        yAxis: [
          { type: 'value', name: '基差(点)', nameTextStyle: { fontSize: 10, color: '#8b949e' }, axisLabel: { fontSize: 10, color: '#8b949e' }, splitLine: { lineStyle: { color: '#21262d' } } },
          { type: 'value', name: '年化%', nameTextStyle: { fontSize: 10, color: '#8b949e' }, axisLabel: { fontSize: 10, color: '#58a6ff', formatter: (v) => `${v}%` }, splitLine: { show: false } },
        ],
        series: [
          {
            name: '基差(红升/绿贴)', type: 'bar', yAxisIndex: 0, barMaxWidth: 8,
            data: rows.map((r) => ({
              value: r.basis,
              itemStyle: { color: (r.basis ?? 0) >= 0 ? 'rgba(248,81,73,.75)' : 'rgba(46,204,143,.7)' },
            })),
          },
          {
            name: '年化基差率%', type: 'line', yAxisIndex: 1, smooth: true, symbol: 'none',
            data: rows.map((r) => r.annBasisPct),
            lineStyle: { color: '#58a6ff', width: 2 },
            markLine: { symbol: 'none', silent: true, data: [{ yAxis: 0 }], lineStyle: { color: '#666', type: 'dashed', width: 1 }, label: { show: false } },
          },
        ],
      };
    } else {
      const isRatio = metric === 'ratio';
      const hasIdx = rows.some((r) => r.indexClose != null);
      option = {
        animation: false,
        tooltip: {
          trigger: 'axis', confine: true,
          formatter: (ps) => {
            const idx = ps[0]?.dataIndex ?? 0;
            const r = rows[idx];
            if (!r) return '';
            const bTxt = r.basis != null ? `${r.basis >= 0 ? '升水' : '贴水'}${Math.abs(r.basis)}点` : '—';
            return `<b>${r.date.slice(0, 4)}-${r.date.slice(4, 6)}-${r.date.slice(6, 8)}</b><br/>`
              + `当日方向：<b style="color:${(r.netChg || 0) >= 0 ? '#f85151' : '#2ecc8f'}">${fmtDir(r.netChg)}</b><br/>`
              + `净空：<b>${fmtInt(Math.abs(r.net ?? 0))}</b> 手 · 占比 <b>${r.netShortRatio ?? '—'}%</b><br/>`
              + `${varietyName}：<b>${r.indexClose ?? '—'}</b>${r.indexChg != null ? ` (${fmtPct(r.indexChg)})` : ''} · 基差 ${bTxt}`;
          },
        },
        legend: { top: 0, textStyle: { fontSize: 10, color: '#8b949e' }, itemWidth: 12 },
        grid: { left: 48, right: hasIdx ? 50 : 16, top: 28, bottom: 22 },
        xAxis: { type: 'category', data: dates, axisLabel: { fontSize: 10, color: '#8b949e', interval: step }, axisLine: { lineStyle: { color: '#30363d' } } },
        yAxis: [
          {
            type: 'value', scale: true, name: isRatio ? '净空占比%' : '净空(手)',
            nameTextStyle: { fontSize: 10, color: '#e3b341' },
            axisLabel: { fontSize: 10, color: '#e3b341', formatter: (v) => (isRatio ? `${v}%` : `${(v / 10000).toFixed(1)}万`) },
            splitLine: { lineStyle: { color: '#21262d' } },
          },
          ...(hasIdx ? [{
            type: 'value', scale: true, name: varietyName,
            nameTextStyle: { fontSize: 10, color: '#38bdf8' },
            axisLabel: { fontSize: 10, color: '#38bdf8' },
            splitLine: { show: false },
          }] : []),
        ],
        series: [
          {
            name: isRatio ? '净空占比%' : '净空单(手)',
            type: 'line', yAxisIndex: 0, smooth: true, symbol: 'none',
            data: rows.map((r) => (isRatio ? r.netShortRatio : -(r.net ?? 0))),
            lineStyle: { color: '#e3b341', width: 2.2 },
            areaStyle: { color: 'rgba(227,179,65,.10)' },
          },
          ...(hasIdx ? [{
            name: `${varietyName}指数`,
            type: 'line', yAxisIndex: 1, smooth: true, symbol: 'none',
            data: rows.map((r) => r.indexClose),
            lineStyle: { color: '#38bdf8', width: 1.8 },
          }] : []),
        ],
      };
    }

    chart.current.setOption(option, true);
    const ro = () => chart.current?.resize();
    window.addEventListener('resize', ro);
    return () => window.removeEventListener('resize', ro);
  }, [dataKey]); // eslint-disable-line react-hooks/exhaustive-deps

  return <div ref={ref} style={{ width: '100%', height: 235 }} />;
}

function TrendPanel({ mode, onMode, recent }) {
  const [contract, setContract] = useState('');
  const [metric, setMetric] = useState('ratio');
  const [trend, setTrend] = useState(null);

  useEffect(() => {
    if (mode === 'ALL') return;
    setTrend(null);
    const q = `futupos/trend?variety=${mode}&days=60${contract ? '&contract=' + contract : ''}`;
    api(q).then(setTrend).catch(() => setTrend(null));
  }, [mode, contract]);

  const latest = trend?.latest;

  return (
    <div className="panel" style={{ marginBottom: 10 }}>
      <div className="v2-sec-head" style={{ marginBottom: 6, flexWrap: 'wrap', gap: 6 }}>
        <h3 style={{ margin: 0 }}>
          📈 {mode === 'ALL' ? '近25日每天偏多还是偏空（全合约汇总）' : `${mode} ${VARIETY_NAMES[mode]} · 60日走势对比`}
        </h3>
        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', alignItems: 'center' }}>
          <button className={`mini ${mode === 'ALL' ? 'active-mini' : ''}`} onClick={() => { onMode('ALL'); setContract(''); }}>全合约汇总</button>
          {['IF', 'IH', 'IC', 'IM'].map((v) => (
            <button key={v} className={`mini ${mode === v ? 'active-mini' : ''}`} onClick={() => { onMode(v); setContract(''); }}>{v}</button>
          ))}
          {mode !== 'ALL' && (trend?.contracts?.length || 0) > 1 && (
            <select
              className="date-select"
              style={{ fontSize: 11, padding: '2px 6px' }}
              value={contract || trend.contract || ''}
              onChange={(e) => setContract(e.target.value)}
            >
              {trend.contracts.map((c) => <option key={c} value={c}>{c}{c === trend.contract && !contract ? '(主力)' : ''}</option>)}
            </select>
          )}
        </div>
      </div>

      {mode !== 'ALL' && (
        <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', marginBottom: 6 }}>
          {[
            ['ratio', '净空占比 × 现货'],
            ['net', '净空手数 × 现货'],
            ['basis', '基差 & 年化贴水'],
          ].map(([k, lbl]) => (
            <button key={k} className={`mini ${metric === k ? 'active-mini' : ''}`} onClick={() => setMetric(k)}>{lbl}</button>
          ))}
          {latest && (
            <span className="muted" style={{ fontSize: 11, marginLeft: 'auto' }}>
              {trend.contract} · 净空占比 <b>{latest.netShortRatio ?? '—'}%</b>
              {trend.ratioPctile != null && `（60日${trend.ratioPctile}%分位）`}
              {' · '}基差{' '}
              <b className={latest.basis == null ? 'muted' : latest.basis >= 0 ? 'up' : 'down'}>
                {latest.basis != null ? `${latest.basis >= 0 ? '升水' : '贴水'} ${Math.abs(latest.basis)}点` : '—'}
              </b>
              {latest.annBasisPct != null && <>（年化 <b>{fmtPct(latest.annBasisPct, 1)}</b>）</>}
            </span>
          )}
        </div>
      )}

      {mode === 'ALL' ? (
        (recent || []).length > 1
          ? <DualTrendChart mode="ALL" metric="ratio" rows={recent} varietyName="全合约" />
          : <div className="empty">多日存档积累中…</div>
      ) : (
        trend?.rows?.length
          ? <DualTrendChart mode={mode} metric={metric} rows={trend.rows} varietyName={VARIETY_NAMES[mode]} />
          : <div className="empty">加载中…</div>
      )}

      <div className="hint" style={{ fontSize: 10.5, marginTop: 4 }}>
        {mode === 'ALL'
          ? '红柱 = 当天偏多（多单加得多或空单撤得多）；绿柱 = 当天偏空（空单加得多）；黄线 = 空头拥挤度（净空占比）。'
          : '💡 看法很简单：蓝线是大盘指数，黄线是空头占比。大跌时黄线冲高 + 深度贴水 = 恐慌套保见底信号；大涨时黄线微升多为顺势套保。'}
      </div>
    </div>
  );
}

export default function FutuPosPage() {
  const [data, setData] = useState(null);
  const [date, setDate] = useState('');
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState(null);
  const [trendMode, setTrendMode] = useState('ALL');

  const load = (d) => {
    setLoading(true); setErr(null);
    api('futupos' + (d ? '?date=' + d : ''))
      .then((x) => { setData(x); if (!d && x?.dates?.length && x.date) setDate(x.date); })
      .catch(() => setErr('加载失败'))
      .finally(() => setLoading(false));
  };
  useEffect(() => { load(''); }, []);

  const dates = data?.dates || [];

  return (
    <div className="page">
      <h2 className="page-title">
        🏦 机构多空
        {data?.date && <span className="page-tag">{data.date.slice(4, 6)}/{data.date.slice(6, 8)} · 期指前20席位</span>}
        <span className="flex-sp" />
        {dates.length > 0 && (
          <select className="date-select" value={date} onChange={(e) => { setDate(e.target.value); load(e.target.value); }}>
            {dates.map((d) => <option key={d} value={d}>{d.slice(4, 6)}/{d.slice(6, 8)}</option>)}
          </select>
        )}
        <button className="mini" onClick={() => load(date)} disabled={loading}>{loading ? '…' : '刷新'}</button>
      </h2>

      {err && <div className="empty">{err}</div>}
      {!data && !err && <div className="empty">加载中…</div>}
      {data && !data.date && <div className="empty">暂无快照数据（收盘 17 点更新）</div>}

      {data?.date && (
        <>
          <ConclusionCard data={data} />

          {/* 四大指数期指卡片：直接写「偏多 / 偏空」与「多单加减 · 空单加减」 */}
          <div className="cards" style={{ marginBottom: 10 }}>
            {(data.varieties || []).map((v) => {
              const chg = v.netChg;
              const active = trendMode === v.code;
              const l = v.longChg ?? 0, s = v.shortChg ?? 0;
              const tag = l > 0 && s > 0 ? '多空双增' : l > 0 && s <= 0 ? '多增空减' : l <= 0 && s > 0 ? '多减空增' : '多空双减';
              return (
                <div
                  className="card"
                  key={v.code}
                  style={{ cursor: 'pointer', borderColor: active ? 'var(--accent)' : undefined }}
                  onClick={() => setTrendMode(v.code)}
                  title="点击切换下方走势图至该品种"
                >
                  <div className="k" style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span><b>{v.code}</b> {VARIETY_NAMES[v.code]}</span>
                    <span className="muted">{VARIETY_GROUP[v.code]} · {tag}</span>
                  </div>
                  <div className={`v ${netCls(chg)}`} style={{ fontSize: 16, marginTop: 2 }}>
                    {fmtDir(chg, '')}
                  </div>
                  <div className="note" style={{ fontSize: 10.5 }}>
                    多单 <b className={l >= 0 ? 'up' : 'down'}>{fmtWan(l)}</b> · 空单 <b className={s > 0 ? 'down' : 'up'}>{fmtWan(s)}</b>
                  </div>
                  <div className="note" style={{ fontSize: 10 }}>
                    净空余额 {fmtInt(v.netShort)} 手{v.netShortRatio != null ? `（占 ${v.netShortRatio}%）` : ''}
                  </div>
                </div>
              );
            })}
          </div>

          <DualTechPanel dualTech={data.scorecard?.dualTech} />

          <ButterflyPanel topMovers={data.topMovers} />

          <TrendPanel mode={trendMode} onMode={setTrendMode} recent={data.recent} />

          <InstPanel data={data} />

          <details className="panel v2-fold">
            <summary>📋 展开完整席位榜单 · 近 {data.recent?.length || 0} 日流水（{data.members?.length ?? 0} 家会员）</summary>
            <div style={{ marginTop: 8 }}>
              <div className="row2" style={{ marginBottom: 10 }}>
                {[{ k: 'short', t: '🧊 净空 Top10', rows: data.netShortTop, c: 'down' }, { k: 'long', t: '🔥 净多 Top10', rows: data.netLongTop, c: 'up' }].map((sec) => (
                  <div key={sec.k}>
                    <h3 style={{ fontSize: 12, marginBottom: 4 }}>{sec.t}</h3>
                    <table className="tbl compact">
                      <thead><tr><th>会员</th><th>类型</th><th style={{ textAlign: 'right' }}>净持仓</th><th style={{ textAlign: 'right' }}>今日方向</th></tr></thead>
                      <tbody>
                        {(sec.rows || []).map((m) => (
                          <tr key={m.seat}>
                            <td className="name">{m.seat}</td>
                            <td><KindTag kind={m.kind} /></td>
                            <td className={`${sec.c} bold`} style={{ textAlign: 'right' }}>{fmtInt(sec.k === 'short' ? m.netShort : m.netLong)}</td>
                            <td className={netCls(m.netChg)} style={{ textAlign: 'right' }}>{m.isNew ? '新进' : fmtDir(m.netChg, '')}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ))}
              </div>

              {(data.recent || []).length > 1 && (
                <table className="tbl compact" style={{ marginBottom: 8 }}>
                  <thead>
                    <tr>
                      <th>日期</th>
                      <th style={{ textAlign: 'right' }}>多单</th>
                      <th style={{ textAlign: 'right' }}>空单</th>
                      <th style={{ textAlign: 'right' }}>净空余额</th>
                      <th style={{ textAlign: 'right' }}>净空占比</th>
                      <th style={{ textAlign: 'right' }}>当日净方向</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.recent.slice(0, 15).map((r) => (
                      <tr key={r.date}>
                        <td className="name">{r.date.slice(4, 6)}/{r.date.slice(6, 8)}</td>
                        <td style={{ textAlign: 'right' }}>{fmtInt(r.long)}</td>
                        <td style={{ textAlign: 'right' }}>{fmtInt(r.short)}</td>
                        <td className={netCls(r.net)} style={{ textAlign: 'right', fontWeight: 700 }}>{fmtInt(Math.abs(r.net))}</td>
                        <td className="muted" style={{ textAlign: 'right' }}>{r.netShortRatio != null ? `${r.netShortRatio}%` : '—'}</td>
                        <td className={netCls(r.netChg)} style={{ textAlign: 'right', fontWeight: 700 }}>{fmtDir(r.netChg, '')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}

              {data.caliber && (
                <div className="hint" style={{ fontSize: 10.5 }}>
                  口径核对：四品种全合约合计净持仓 <b>{fmtSigned(data.caliber.own)}</b> 手 ·
                  仅主力合约合计 <b>{fmtSigned(data.caliber.mainNetSum)}</b> 手 ·
                  中信全合约 <b>{fmtSigned(data.caliber.citicAll)}</b> 手（{data.caliber.verified}）
                </div>
              )}
            </div>
          </details>
        </>
      )}
    </div>
  );
}
