// 补丁：etfops.js 价位确认（不追价/回踩买点）+ Bark 回踩到位提醒 + 全 ETF 排名出参（2026-11-10）
const fs = require('fs');
let s = fs.readFileSync('server/src/etfops.js', 'utf8');

// ── ① 顺势 rows 信号循环里补价位计算（vwap 已有）──
const a1 = `      r.signalNote = vs.note || '';
      const bt = backtestSignalMap().get(r.signal);
      r.win = bt ? bt.win : null;
      r.winN = bt ? bt.n : null;
      if ((r.signal === '低吸买' || r.signal === '突破买') && r.price > 0) pushCands.push({ ...r, side: 'buy' });
      if ((r.signal === '高抛卖' || r.signal === '跌破卖') && r.price > 0) pushCands.push({ ...r, side: 'sell' });`;
if (!s.includes(a1)) throw new Error('a1 锚点丢失');
const b1 = `      r.signalNote = vs.note || '';
      // 价位确认（2026-11-10 用户：跟随要知道啥价位不追、回踩到位提醒买）
      try {
        const bars = await sinaDaily(r.code, 30);
        if (bars && bars.length >= 10) {
          r.ma10 = +(bars.slice(-10).reduce((acc, b) => acc + b.close, 0) / 10).toFixed(3);
          r.ma10Dist = r.price ? +((r.price / r.ma10 - 1) * 100).toFixed(1) : null;
        }
      } catch { /* 可选 */ }
      r.chaseMax = r.vwap ? +(r.vwap * 1.015).toFixed(3) : null; // 高于此 = 高抛区，不追
      r.pbBuy = r.vwap ? +(r.vwap * 0.997).toFixed(3) : null;     // 回踩均价线不破 = 买点
      r.dailyPB = r.ma10 ?? null;                                  // 日线级回踩买点 = MA10 附近
      const bt = backtestSignalMap().get(r.signal);
      r.win = bt ? bt.win : null;
      r.winN = bt ? bt.n : null;
      if ((r.signal === '低吸买' || r.signal === '突破买') && r.price > 0) pushCands.push({ ...r, side: 'buy' });
      if ((r.signal === '高抛卖' || r.signal === '跌破卖') && r.price > 0) pushCands.push({ ...r, side: 'sell' });`;
s = s.replace(a1, b1);

// ── ② dip 行补 chase/pb（vwap 已有，ma10 由距离反推）──
const a2 = `      x.signal = vs.signal;
      x.dev = vs.dev;
      x.vwap = vs.vwap;
      const bt = backtestSignalMap().get('回踩低吸');`;
if (!s.includes(a2)) throw new Error('a2 锚点丢失');
const b2 = `      x.signal = vs.signal;
      x.dev = vs.dev;
      x.vwap = vs.vwap;
      x.chaseMax = x.vwap ? +(x.vwap * 1.015).toFixed(3) : null;
      x.pbBuy = x.vwap ? +(x.vwap * 0.997).toFixed(3) : null;
      x.ma10 = x.ma10Dist != null && x.price ? +(x.price / (1 + x.ma10Dist / 100)).toFixed(3) : null;
      const bt = backtestSignalMap().get('回踩低吸');`;
s = s.replace(a2, b2);

// ── ③ 回踩到位 / 不追价 Bark 提醒（插在卖出推送块之后）──
const a3 = `    if (sells.length && now - (PUSH_SELL.get('*') || 0) > 45 * 60_000) {`;
if (!s.includes(a3)) throw new Error('a3 锚点丢失');
// 找到 sells 块结束的位置：从 a3 开始找连续的 "    }\n  }" 边界——改用整段替换更稳：
const sellsBlockEnd = `      }
    }
  }`;
if (!s.includes(sellsBlockEnd)) throw new Error('sellsBlockEnd 锚点丢失');
const alertBlock = `    }

    // 回踩到位提醒（2026-11-10 用户：回踩到合适点位再用 Bark 提醒买入）
    const pullHits = [];
    const chaseHits = [];
    for (const r of [...short, ...dip]) {
      if (!(r.price > 0) || !(r.pbBuy > 0)) continue;
      if (r.price <= r.pbBuy * 1.005 && r.price >= r.pbBuy * 0.985 && r.signal !== '高抛卖' && r.signal !== '跌破卖') {
        const t0 = PULL_LOG.get(r.code) || 0;
        if (now - t0 > 2 * 3600_000) { PULL_LOG.set(r.code, now); pullHits.push(r); }
      }
      if (r.chaseMax && r.price > r.chaseMax) {
        const t0 = CHASE_LOG.get(r.code) || 0;
        if (now - t0 > 4 * 3600_000) { CHASE_LOG.set(r.code, now); chaseHits.push(r); }
      }
    }
    if (pullHits.length && now - lastPullCycle > 30 * 60_000) {
      lastPullCycle = now;
      sendPush({
        title: '📥 ETF回踩到位 · ' + pullHits.slice(0, 2).map((r) => r.name).join('/'),
        body: pullHits.slice(0, 3).map((r) => \`\${r.name} 回踩买点 \${r.pbBuy}（现价 \${r.price}）\${r.signalNote || ''}\`).join(' | ')
          + ' · 贴近回踩买点，分时止跌后分批接',
        priority: 'normal',
      }).catch(() => {});
    }
    if (chaseHits.length && now - lastChaseCycle > 60 * 60_000) {
      lastChaseCycle = now;
      sendPush({
        title: '⚠ 已过不追价 · 等回踩',
        body: chaseHits.slice(0, 3).map((r) => \`\${r.name} 现价 \${r.price} 已高于不追价 \${r.chaseMax}（高于分时均价 1.5%）· 不追，回踩买点 \${r.pbBuy} 到位再提醒\`).join(' | '),
        priority: 'low',
      }).catch(() => {});
    }
  }

  // ═══ 存档`;
s = s.replace(sellsBlockEnd, alertBlock);
// ④ lastPullCycle 声明
s = s.replace('let lastChaseCycle = 0;', 'let lastChaseCycle = 0;\nlet lastPullCycle = 0;');
// ⑤ response 加 allRank
s = s.replace('    picks,\n    watch: watchToday(),', '    picks,\n    allRank: await etfAllRank().catch(() => []),\n    watch: watchToday(),');
fs.writeFileSync('server/src/etfops.js', s);
console.log('价位+提醒+排名 全部注入');
