// 机构多空简报（内嵌到收盘复盘 / 操作手册）：
// 依据 2024-11~2026-11 近 2 年（485 交易日 / 1940 样本）实测回测口径，直接给出「实际偏多 / 实际偏空 / 实际中性」明确结论。
import { useEffect, useState } from 'react';
import { api } from '../lib/api.js';

const fmtInt = (v) => (v == null ? '—' : Number(v).toLocaleString('zh-CN'));

/** 基于 2 年回测校验后的「实际偏多/偏空」判定（被 FutuPosBrief 与 FutuPosPage 复用） */
export function judgeActualBias(data) {
  const t = data?.totals || {};
  const chg = t.netChg;
  if (chg == null) return { bias: 'neutral', tag: '数据待更新', reason: '盘后数据出齐后自动判定', stat: '', advice: '' };

  const act = data?.actionType?.code;
  const byCode = Object.fromEntries((data?.varieties || []).map((v) => [v.code, v]));
  const imChg = byCode.IM?.netChg ?? 0;
  const ihChg = byCode.IH?.netChg ?? 0;
  const spotIdx = data?.spot?.indices || [];
  const avgPct = spotIdx.length ? spotIdx.reduce((a, i) => a + (i.pct ?? 0), 0) / spotIdx.length : null;
  const bigUp = avgPct != null && avgPct >= 1.0;
  const bigDown = avgPct != null && avgPct <= -1.0;
  const spotDown = avgPct != null && avgPct <= -0.3;

  // 1. 纯做多（多增空减）—— 2 年回测 T+1 涨率 62.9%、T+5 涨率 63.8%
  if (act === 'bull_attack') {
    return {
      bias: 'bull', tag: '实际偏多（强）',
      reason: '多单加仓 + 空单撤退，纯正合力看多',
      stat: '2年回测：次日涨率 62.9% · 5日涨率 63.8%（均+0.58%）',
      advice: '多头共振信号，顺势持股或低吸主线。',
    };
  }
  // 2. 现货大跌 + 全市场总偏空 —— 恐慌反指，2 年回测次日涨率 61.1%、5日涨率 72.2%
  if (bigDown && chg < 0) {
    return {
      bias: 'bull', tag: '实际偏多（超跌反指）',
      reason: '大跌日恐慌加空，历史上往往是情绪冰点/反抽前夕',
      stat: '2年回测：大跌+总偏空后次日涨率 61.1% · 5日涨率 72.2%（均+0.72%）',
      advice: '不必杀跌，留意次日超跌修复机会。',
    };
  }
  // 3. 现货下跌 + 期指偏多 —— 逆势抄底回补，2 年回测次日涨率 59.1%
  if (spotDown && chg > 0) {
    return {
      bias: 'bull', tag: '实际偏多（逢跌回补）',
      reason: '指数下跌但机构逆势加多/平空，资金借回调承接',
      stat: '2年回测：现货跌+期指偏多次日涨率 59.1% · 3日均+0.27%',
      advice: '具备短线企稳修复基础，关注次日承接力度。',
    };
  }
  // 4. IM 强偏空（≤-2400）或 大涨日总偏空 —— 2 年回测最明确的短线偏空信号！
  if (imChg <= -2400 || (bigUp && chg < 0)) {
    const parts = [];
    if (bigUp && chg < 0) parts.push('大涨日空单猛增');
    if (imChg <= -2400) parts.push(`IM中证1000强偏空(${fmtInt(imChg)}手)`);
    return {
      bias: 'bear', tag: '实际偏空（防次日回踩）',
      reason: `${parts.join(' + ')}；虽含大涨套保成分，但历史次日兑现回踩概率显著偏高`,
      stat: imChg <= -2400
        ? '2年回测：IM强偏空次日跌率 61.8%（均-0.79%）；大涨+总偏空次日沪深300跌率 58.5%'
        : '2年回测：大涨+总偏空次日沪深300跌率 58.5%（均-0.16%）',
      advice: '短线防次日冲高回落/兑现，勿无脑追高，重个股分歧低吸、注意高抛兑现。',
    };
  }
  // 5. IH 强偏多（≥+916）
  if (ihChg >= 916 && chg > 0) {
    return {
      bias: 'bull', tag: '实际偏多（权重发力）',
      reason: `IH上证50大幅偏多(+${fmtInt(ihChg)}手) 带动整体偏暖`,
      stat: '2年回测：IH强偏多次日涨率 66.7%（均+0.29%）',
      advice: '大盘权重支撑较强，短线情绪偏暖。',
    };
  }
  // 6. 多空双增·空更强 或 多减空增
  if (act === 'both_up_short' || act === 'bear_attack') {
    return {
      bias: 'bear', tag: '实际偏空',
      reason: act === 'bear_attack' ? '多单撤退 + 空单加码，空头占优' : '多空双增但空单增速明显占优，上方套保/抛压加重',
      stat: '2年回测：该形态次日涨率 46.8%（跌率 53.2%），显著弱于基准 53.4% 涨率',
      advice: '短线偏谨慎，控制仓位、少追高位一致票。',
    };
  }
  // 7. 多空双增·多更强
  if (act === 'both_up_long') {
    return {
      bias: 'bull', tag: '实际小幅偏多',
      reason: '多空同步加仓且多单增速更快，增量资金略占上风',
      stat: '2年回测：次日涨率 54.3%（略高于基准 53.4%）',
      advice: '整体偏暖，按题材强度和自身节奏操作。',
    };
  }
  // 8. 多空双减（2 年回测 55%~56% 接近基准，无明确做空含义）
  if (act === 'both_down') {
    return {
      bias: 'neutral', tag: '实际中性（降仓观望）',
      reason: '多空同步减仓，属节前/震荡降杠杆，历史上无明显下跌导向',
      stat: '2年回测：多空双减次日涨率 55.0%~56.5%（与大盘基准接近）',
      advice: '期指不构成方向指引，按情绪周期和个股信号执行。',
    };
  }
  return {
    bias: chg > 0 ? 'bull' : chg < 0 ? 'bear' : 'neutral',
    tag: chg > 0 ? '实际小幅偏多' : chg < 0 ? '实际小幅偏空' : '实际中性',
    reason: '单日变动幅度一般，方向信号偏弱',
    stat: '2年回测：全品种简单日变动次日准确率 50.5%~53.0%',
    advice: '以个股情绪与主线为主，期指仅作辅助参考。',
  };
}

export default function FutuPosBrief({ mode = 'review', date = '' }) {
  const [data, setData] = useState(null);
  useEffect(() => {
    api(date ? `futupos?date=${date}` : 'futupos').then((x) => setData(x)).catch(() => {});
  }, [date]);
  if (!data?.date) return null;

  const chg = data.totals?.netChg;
  const md = data.multiDay;
  const styleSig = data.styleSignal;
  const citic = data.citic;
  const sc = data.scorecard;
  const fallback = judgeActualBias(data);
  const bias = sc ? sc.level : fallback.bias;
  const tag = sc ? sc.tag : fallback.tag;
  const reason = sc ? sc.summary : fallback.reason;
  const advice = sc ? sc.advice : fallback.advice;
  const factors = sc?.factors || [];
  const tone = bias === 'bull' ? 'up' : bias === 'bear' ? 'down' : 'muted';

  return (
    <div className="panel" style={{ marginBottom: 10, borderColor: tone === 'up' ? 'var(--up)' : tone === 'down' ? 'var(--down)' : 'var(--border)' }}>
      <h3>
        🏦 机构多空（2年实测共振评分）
        <span className="page-tag">数据日 {data.date.slice(4, 6)}/{data.date.slice(6, 8)}</span>
        <span className="page-tag">T 日盘后</span>
      </h3>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap' }}>
        <b style={{ fontSize: 16 }} className={tone}>{tag}</b>
        {styleSig?.label && <span style={{ fontSize: 12 }} className="muted">{styleSig.label}</span>}
        {sc?.natflowAnchor && (
          <span className="v2-pill" style={{ fontSize: 11 }}>
            国家队ETF：<b className={sc.natflowAnchor.tone}>{sc.natflowAnchor.label}</b>
          </span>
        )}
      </div>
      {factors.length > 0 && (
        <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', marginTop: 6 }}>
          {factors.map((f, i) => (
            <span
              key={i}
              title={`${f.detail} · ${f.stat}`}
              style={{
                fontSize: 11, padding: '2px 7px', borderRadius: 4, fontWeight: 600,
                background: f.delta > 0 ? 'rgba(248,81,73,.12)' : 'rgba(46,204,143,.12)',
                color: f.delta > 0 ? 'var(--up)' : 'var(--down)',
              }}
            >
              {f.name} {f.delta > 0 ? '+' : ''}{f.delta}
            </span>
          ))}
        </div>
      )}
      <div style={{ fontSize: 12, marginTop: 5 }} className="muted">{reason}</div>
      <div className="note" style={{ marginTop: 4 }}>
        多单 {data.totals?.longChg >= 0 ? '+' : ''}{fmtInt(data.totals?.longChg)} · 空单 {data.totals?.shortChg >= 0 ? '+' : ''}{fmtInt(data.totals?.shortChg)}
        {chg != null && <> · 相抵{chg > 0 ? `偏多 +${fmtInt(chg)}` : `偏空 -${fmtInt(-chg)}`}手</>}
        {md?.chg3 != null && <> · 近3日{md.chg3 > 0 ? `偏多 +${fmtInt(md.chg3)}` : `偏空 -${fmtInt(-md.chg3)}`}</>}
        {citic && <> · 中信{citic.netChg > 0 ? `偏多 +${fmtInt(citic.netChg)}` : `偏空 -${fmtInt(-citic.netChg)}`}</>}
      </div>
      {advice && (
        <div className="hint" style={{ marginTop: 4 }}>
          → {mode === 'playbook' ? '明日思路' : '次日参考'}：{advice}
        </div>
      )}
    </div>
  );
}
