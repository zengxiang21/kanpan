// 临时单测：验证 mainlineForecast 的「反包候选」分支真的能命中
import { mainlineForecast } from '../server/src/review.js';

// 构造一块「近期连续上涨、今日缩量回踩」的板块
const sectorLife = {
  __full: {
    '测试回踩板块': {
      hist: [{ pct: 2 }, { pct: 3 }, { pct: -1.5 }],          // 前两日涨、今日跌
      amounts: [{ amount: 100 }, { amount: 120 }, { amount: 50 }], // 今日量能萎缩
      todayPct: -1.5, todayAmount: 50, risingDays: 2,
    },
    '假阳性板块': {   // 今日还涨着，不该进反包候选
      hist: [{ pct: 1 }, { pct: 2 }, { pct: 3 }],
      amounts: [{ amount: 10 }, { amount: 12 }, { amount: 14 }],
      todayPct: 3, todayAmount: 14, risingDays: 2,
    },
    '新题材板块': {   // 仅今日涨、无持续性，不该进反包候选
      hist: [{ pct: -1.5 }],
      amounts: [{ amount: 5 }],
      todayPct: -1.5, todayAmount: 5, risingDays: 0,
    },
  },
};
const sectors = [
  { name: '测试回踩板块', pct: -1.5, amount: 50 },
  { name: '假阳性板块', pct: 3, amount: 14 },
  { name: '新题材板块', pct: -1.5, amount: 5 },
];

const r = mainlineForecast([], [], null, sectors, {}, sectorLife);
console.log('reboundCandidates =', JSON.stringify(r.reboundCandidates, null, 2));
const names = r.reboundCandidates.map((c) => c.direction);
console.log('命中:', names);
console.log('断言 测试回踩板块 在列表中:', names.includes('测试回踩板块'));
console.log('断言 假阳性板块 不在列表:', !names.includes('假阳性板块'));
console.log('断言 新题材板块 不在列表:', !names.includes('新题材板块'));
