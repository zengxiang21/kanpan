// 异动提醒共享徽标（2026-11-08 参考同花顺「异动提醒」）
// 行字段：dev10/dev30/trigGain/trigRule/trigPrice（服务端 yidong.js 实算，跨模块行已富化）
// 规则线：10日累计偏离+100%、30日累计偏离+200%，取先到者 →「距核查差X%」
export function devTag(s) {
  if (!s) return null;
  const tg = s.trigGain;
  if (tg != null) {
    if (tg <= 8) return { text: `距核查差${tg}%`, cls: 'yd-severe' };
    if (tg <= 15) return { text: `距核查差${tg}%`, cls: 'yd-warn' };
    if (tg <= 25) return { text: `距核查差${tg}%`, cls: 'yd-info' };
  }
  if (s.dev10 != null && s.dev10 >= 100) return { text: '严重异动核查', cls: 'yd-severe' };
  if (s.dev30 != null && s.dev30 >= 200) return { text: '严重异动核查', cls: 'yd-severe' };
  if (s.dev10 != null && s.dev10 >= 75) return { text: `10日偏离${s.dev10.toFixed(0)}%`, cls: 'yd-info' };
  if (s.dev30 != null && s.dev30 >= 150) return { text: `30日偏离${s.dev30.toFixed(0)}%`, cls: 'yd-info' };
  return null;
}

// 徽标元素（title 带触发价与规则线）
export function ydTitle(s) {
  return s?.trigPrice
    ? `距严重异动触发涨幅 ${s.trigGain}%（涨到 ${s.trigPrice} 触发）· 规则线 ${s.trigRule} · 偏离值≈涨幅的保守口径`
    : '距严重异动触发涨幅 · 10日偏离+100% / 30日偏离+200% 取先到者 · 偏离值≈涨幅的保守口径';
}
