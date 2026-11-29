// 异动提醒共享徽标（服务端 yidong.js 实算：已扣对应基准指数，并合并官方严重异常波动公告）
// 规则线：10日累计偏离+100%、30日累计偏离+200%，取先到者 →「距核查差X%」；已过线/监管期内 →「已进严重异动」
export function devTag(s) {
  if (!s) return null;
  if (s.inSevere || s.triggered || s.ytriggered) return { text: '已进严重异动', cls: 'yd-severe' };
  if (s.dev10 != null && s.dev10 >= 100) return { text: '已进严重异动', cls: 'yd-severe' };
  if (s.dev30 != null && s.dev30 >= 200) return { text: '已进严重异动', cls: 'yd-severe' };
  const tg = s.trigGain;
  if (tg != null) {
    if (tg <= 8) return { text: `距核查差${tg}%`, cls: 'yd-severe' };
    if (tg <= 15) return { text: `距核查差${tg}%`, cls: 'yd-warn' };
    if (tg <= 25) return { text: `距核查差${tg}%`, cls: 'yd-info' };
  }
  if (s.dev10 != null && s.dev10 >= 75) return { text: `10日偏离${s.dev10.toFixed(0)}%`, cls: 'yd-info' };
  if (s.dev30 != null && s.dev30 >= 150) return { text: `30日偏离${s.dev30.toFixed(0)}%`, cls: 'yd-info' };
  return null;
}

// 徽标元素（title 带触发价、规则线与基准指数说明）
export function ydTitle(s) {
  if (s?.inSevere || s?.triggered || s?.ytriggered) {
    const info = s.severeInfo;
    return info
      ? `已触发严重异动（${info.rule || '严重异常波动'} · 监管期至 ${info.end || '—'}）`
      : '已触发严重异动（处于重点监控监管期）';
  }
  const bench = s?.bench ? ` · 已扣${s.bench}` : ' · 已扣对应基准指数';
  return s?.trigPrice
    ? `距严重异动触发涨幅 ${s.trigGain}%（涨到 ${s.trigPrice} 触发）· 规则线 ${s.trigRule}${bench}`
    : `距严重异动触发涨幅 · 10日偏离+100% / 30日偏离+200% 取先到者${bench}`;
}
