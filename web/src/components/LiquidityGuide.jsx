// 杠杆与流动性 · 使用指南与历史参考
//
// 定位：回答「这些数字怎么用」「历史上什么时候是底」。默认折叠，不打扰看数。
// 数据口径：历史数字全部来自东方财富两融汇总（RPTA_RZRQ_LSHJ）2015-04 ~ 2026-10
// 共 2800 个交易日的实测值（调研时拉全量核对，非拍脑袋）；阈值是据实盘历史
// 归纳的经验区，不是精确预测——免费数据的边界内，这已是可验证的最强口径。
import { useState } from 'react';

const LEVEL_ROWS = [
  { k: '杠杆水位（融资余额/流通市值）', low: '≤ 2.2% 出清区', mid: '2.2% ~ 2.6% 中性', high: '≥ 2.8% 过热区' },
  { k: '融资余额距区间顶回撤', low: '超过 -30% 深度出清', mid: '-15% ~ -30% 进行中', high: '小于 -10% 高位' },
  { k: '融资买入额趋势', low: '缩至地量后回升', mid: '平稳', high: '持续放大后骤降' },
  { k: '两市成交额', low: '地量后突然爆量', mid: '平稳', high: '天量后连续缩量' },
  { k: 'VIX 恐慌指数', low: '冲高（>25）后快速回落', mid: '15 ~ 25', high: '升破 25' },
];

const HISTORY_ROWS = [
  { when: '2015-06~07', bal: '2.27 万亿', ratio: '4.70%（历史最高）', after: '强平螺旋启动，3 个月缩水 60% 至 0.90 万亿——高杠杆遇上下跌就是多杀多' },
  { when: '2019-02-01', bal: '0.711 万亿', ratio: '1.90%（历史最低）', after: '上证 2440 大底后两周，随后春季行情——极低水位=出清最彻底' },
  { when: '2024-02-08', bal: '1.375 万亿', ratio: '2.17%', after: '小微盘流动性危机 V 型底，随后强力修复' },
  { when: '2024-09-23', bal: '1.361 万亿', ratio: '2.20%', after: '政策底前夜：9-24 后 6 个交易日融资净买入 +2200 亿，余额 +25%' },
  { when: '2025-04-30', bal: '1.776 万亿', ratio: '2.30%', after: '关税冲击底，随后两个月修复' },
  { when: '2026-06-25', bal: '3.01 万亿', ratio: '2.81%（绝对值历史顶）', after: '超越 2015 的历史最高值；之后回撤至今' },
];

const GLOSSARY = [
  { term: '杠杆水位', def: '融资余额 ÷ 流通市值。衡量全市场杠杆程度的核心指标，已随市场规模归一化，可跨年度比较。' },
  { term: '融资余额 / 融资买入额', def: '余额=场外还没还的融资盘总规模（存量）；买入额=当天新借了多少（流量）。买入额萎缩比余额下降更超前。' },
  { term: '偿还/买入比', def: '当天还款 ÷ 当天新借。大于 1 = 还钱的多于新借的，通常是去杠杆或被动强平信号；1.5 以上要警惕。' },
  { term: '融资净买入', def: '当天新借 − 还款。连续为负 = 杠杆资金持续撤离；由负转正的第一天往往是资金回流信号。' },
  { term: '维持担保比例 / 强平', def: '担保物价值 ÷ 负债。跌到约 130% 平仓线时券商会强制卖出融资盘，形成「下跌→强平→再下跌」的多杀多。' },
  { term: '爆仓压力评分', def: '本页把强平风险拆成三个公开可观测因子加权：杠杆水位百分位(50) + 融资重仓股强平信号(30) + 去杠杆速度(20)。' },
  { term: '距顶回撤 / 区间位置', def: '当前融资余额距区间最高点跌了多少；区间位置=当前水位在 2015 至今 [最低, 最高] 中的相对位置（0%=历史底，100%=历史顶）。' },
  { term: '两市成交额', def: '沪市+深市当天成交总量。超短线的生命线：放量上攻可跟随、缩量反弹慎追、地量后爆量是变盘信号。' },
  { term: '期限利差 10Y−2Y', def: '美债长端减短端。倒挂（负值）历史上多伴随衰退预期；持续为正且走阔通常对应风险偏好修复。' },
  { term: 'VIX 恐慌指数', def: '标普500 期权隐含波动率。25 以上=外围风险厌恶升温，A股次日易受隔夜情绪拖累；15 以下=风险偏好高涨。' },
  { term: '美元指数(广义)', def: '美元对一篮子货币。走强=全球流动性收紧、新兴市场承压；近1年 90% 分位以上的强美元要警惕外资流出。' },
];

const BOTTOM_SIGNALS = [
  '杠杆水位跌到 2.2% ~ 2.3% 附近——近年底部区域（历史极值 1.8%；2015 式深坑除外）',
  '融资余额距高点回撤超过 25% ~ 30%（2015 那轮回撤 60% 才是终局）',
  '融资净买入连续为负多日后，降幅开始收敛——强平抛压进入尾声',
  '两市成交额缩到明显地量后突然爆量——资金回来了',
  'VIX 从 25 上方快速回落——外围 risk-off 解除',
  '爆仓面板里的融资重仓股不再批量跌停',
];

export default function LiquidityGuide({ margin }) {
  const [open, setOpen] = useState(false);

  // 当前状态对照（用实时数据，不用写死的数字）
  let verdict = null;
  if (margin?.ratio != null) {
    if (margin.ratio <= 2.2) verdict = { t: '已进入近年底部区域', cls: 'up', d: '水位 ≤2.2%：历史上这个位置多是出清尾声。配合「净买入降幅收敛 + 地量后爆量」，就是出手区间。' };
    else if (margin.ratio <= 2.6) verdict = { t: '中性区', cls: '', d: '既非出清区也非过热区。按情绪周期节奏操作；等水位降到 2.3% 以下再考虑加重仓。' };
    else if (margin.ratio <= 2.8) verdict = { t: '偏热区', cls: 'warn', d: '杠杆资金充裕，同等跌幅下强平连锁反应更快。追高要控制仓位，盯紧回撤速度。' };
    else verdict = { t: '过热区', cls: 'up', d: '水位 ≥2.8%：历史高位区，防多杀多，不追高。' };
  }

  return (
    <div className="panel" style={{ marginBottom: 12 }}>
      <h3 style={{ cursor: 'pointer', userSelect: 'none' }} onClick={() => setOpen(!open)}>
        {open ? '▾' : '▸'} 使用指南 · 历史行情参考 · 「市场最低位」怎么判
      </h3>
      {!open && <div className="muted" style={{ fontSize: 12 }}>点击展开：五个指标的读数区间、11 年真实行情对照、底部判据清单</div>}
      {open && (
        <>
          {/* ===== 当前状态对照（实时） ===== */}
          {verdict && (
            <div className="panel" style={{ background: 'var(--panel2)', marginTop: 10 }}>
              <h3>当前状态对照</h3>
              <div style={{ fontSize: 15, fontWeight: 700 }} className={verdict.cls}>{verdict.t}</div>
              <div className="note" style={{ marginTop: 4 }}>
                杠杆水位 {margin.ratio}%（近 {margin.samples} 个交易日 {margin.pctAll}% 分位）· 距区间顶回撤 {margin.drawdownPct}%
                {margin.peakDate ? `（顶 ${margin.peakDate}，${margin.peakYi?.toLocaleString()} 亿）` : ''}
              </div>
              {margin.extremes && (
                <div className="note">
                  历史极值（{margin.extremes.windowStart.slice(0, 4)} 至今 {margin.extremes.samples} 个交易日）：
                  底 {margin.extremes.ratioMin.value}%（{margin.extremes.balanceMin.date}，{margin.extremes.balanceMin.yi.toLocaleString()} 亿）
                  · 顶 {margin.extremes.ratioMax.value}%（{margin.extremes.balanceMax.date}，{margin.extremes.balanceMax.yi.toLocaleString()} 亿）
                  · 当前位置 {margin.extremes.ratioPosition}%，距顶 {margin.extremes.distToTop.pp} pp、距底 {margin.extremes.distToBottom.pp} pp
                </div>
              )}
              <div className="note">{verdict.d}</div>
            </div>
          )}

          {/* ===== 名词解释 ===== */}
          <h3 style={{ marginTop: 14 }}>名词解释（先扫一眼再看数）</h3>
          <table className="tbl compact">
            <thead><tr><th>术语</th><th>什么意思</th></tr></thead>
            <tbody>
              {GLOSSARY.map((g) => (
                <tr key={g.term}>
                  <td className="name" style={{ maxWidth: 110 }}>{g.term}</td>
                  <td className="reasons-cell">{g.def}</td>
                </tr>
              ))}
            </tbody>
          </table>

          {/* ===== 五个指标速查 ===== */}
          <h3 style={{ marginTop: 14 }}>五个指标怎么读</h3>
          <table className="tbl compact">
            <thead><tr><th>指标</th><th>出清 / 机会区</th><th>中性</th><th>过热 / 风险区</th></tr></thead>
            <tbody>
              {LEVEL_ROWS.map((r) => (
                <tr key={r.k}>
                  <td className="name">{r.k}</td>
                  <td className="down">{r.low}</td>
                  <td className="muted">{r.mid}</td>
                  <td className="up">{r.high}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="hint" style={{ marginTop: 6 }}>
            杠杆水位是唯一穿越牛熊的可比指标（余额绝对值随市场规模膨胀，水位已做归一化）：
            2015 年顶 4.7%、2019 年低 1.9%、近年底部 2.2%~2.3%、2026-06 顶 2.81%。
          </div>

          {/* ===== 历史行情参考 ===== */}
          <h3 style={{ marginTop: 14 }}>历史行情参考（东财两融汇总 2015-04 ~ 2026-10 实测）</h3>
          <table className="tbl compact">
            <thead><tr><th>时点</th><th>融资余额</th><th>杠杆水位</th><th>之后发生了什么</th></tr></thead>
            <tbody>
              {HISTORY_ROWS.map((r) => (
                <tr key={r.when}>
                  <td className="name">{r.when}</td>
                  <td>{r.bal}</td>
                  <td className="bold">{r.ratio}</td>
                  <td className="reasons-cell">{r.after}</td>
                </tr>
              ))}
            </tbody>
          </table>

          {/* ===== 底部判据 ===== */}
          <h3 style={{ marginTop: 14 }}>「市场最低位」的判据清单</h3>
          <div className="note" style={{ marginBottom: 6 }}>底部不是猜出来的，是下面条件陆续满足：</div>
          <ul className="tp-risk">
            {BOTTOM_SIGNALS.map((t, i) => <li key={i}>{t}</li>)}
          </ul>
          <div className="hint" style={{ marginTop: 6 }}>
            节奏：满足 1+3 开始观察；1+3+4 才是出手信号；只有 1 没有 3/4 = 跌势未止，别急。
            反过来，水位 2.8% 以上且回撤小于 10% = 高位区，防多杀多。
          </div>
          <div className="hint">
            局限说明：以上是历史规律归纳，不是预测模型；两融是 T+1 数据，盘中决策请配合爆仓面板的实时重仓股表现。
          </div>
        </>
      )}
    </div>
  );
}
