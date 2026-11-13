// 情绪票统一标签字典（P1-G）
// 过去「情绪票」在机会榜、首板优选、连板候选、竞价雷达里各叫各的，
// 前端 BattlePage 又自己写了一份正则推断。这里收敛成全站唯一一份 7 类字典，
// 后端定稿、信号档案、前端展示共用同一口径。
export const EMOTION_TYPES = [
  { key: '空间板', hint: '市场最高板 / 空间高度票，决定当天情绪天花板' },
  { key: '一进二', hint: '昨日首板今日冲 2 板，最典型的情绪接力位' },
  { key: '连板晋级', hint: '2 板以上继续晋级，吃的是主线延续性' },
  { key: '弱转强', hint: '低开/炸板后回封反包，分歧转一致的拐点' },
  { key: '断板回流', hint: '断板后资金回流，做 N 字反包预期' },
  { key: '主线跟风', hint: '主线方向内的低位跟随票，跟随龙头溢价' },
  { key: '新方向首板', hint: '新题材首个涨停，试错新周期的起点' },
];

const KEY_SET = new Set(EMOTION_TYPES.map((x) => x.key));

/** 给一只候选票打唯一情绪标签。优先级从「确定性最高」到「兜底」。 */
export function classifyPick(c) {
  const sources = (c?.sources || []).join(' ');
  const reasons = (c?.reasons || []).join(' ');
  const text = sources + ' ' + reasons;
  const lb = Number(c?.lianban || 1);
  const verified = !!c?.verified;

  let key;
  if (/断板回流|龙头回流|回流|N字|断板反包/.test(text)) key = '断板回流';
  else if (/弱转强|反包|回封|炸板回封|低开高走/.test(text)) key = '弱转强';
  else if (lb >= 4) key = '空间板';
  else if (lb >= 2) key = '连板晋级';
  else if (/一进二/.test(text) || (/首板/.test(sources) && verified)) key = '一进二';
  else if (!verified && /竞价强票/.test(sources)) key = '新方向首板';
  else if (/首板/.test(sources) && lb <= 1) key = '新方向首板';
  else key = '主线跟风';

  const meta = EMOTION_TYPES.find((x) => x.key === key) || EMOTION_TYPES[5];
  return { type: meta.key, hint: meta.hint };
}

export function isEmotionType(v) { return KEY_SET.has(v); }

/** 按标签聚合，供作战单与信号档案统计。 */
export function countByType(picks) {
  const out = {};
  for (const p of picks || []) {
    const t = isEmotionType(p.emotionType) ? p.emotionType : classifyPick(p).type;
    out[t] = (out[t] || 0) + 1;
  }
  return out;
}
