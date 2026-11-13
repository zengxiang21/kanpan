// 补丁：covpick.js 加 涨速提醒 + 竞价套利Top3 + allRank 出参（2026-11-10）
const fs = require('fs');
let s = fs.readFileSync('server/src/covpick.js', 'utf8');

// 1) 涨速检查 + 竞价套利（追加在 covPushCheck 前面）
const anchor1 = 'export async function covPushCheck(state) {';
if (!s.includes(anchor1)) throw new Error('covPushCheck 锚点丢失');
const speedBlock = `// 涨速提醒（2026-11-10 用户：正股涨得快提前提醒对应转债）——60s 一轮 diff 全市场快照 pct
const covSpeedPrev = new Map(); // 正股code → { day, pct }
const covSpeedLog = new Map();  // code → 上次涨速推送 ts（2h 冷却）

export function covSpeedCheck(state) {
  const day = shDay();
  const sweep = state?.marketSweep?.rows || [];
  if (!sweep.length) return [];
  const alerts = [];
  for (const r of sweep) {
    const bond = covMapCache[r.code];
    if (!bond) continue;
    const prev = covSpeedPrev.get(r.code);
    if (prev && prev.day === day && Number.isFinite(prev.pct) && Number.isFinite(r.pct)) {
      const jump = +(r.pct - prev.pct).toFixed(2);
      if (jump >= 2.5) {
        const t0 = covSpeedLog.get(r.code) || 0;
        if (Date.now() - t0 > 2 * 3600_000) {
          covSpeedLog.set(r.code, Date.now());
          alerts.push({ code: r.code, stock: r.name, jump, pct: r.pct, bond: bond.bond, bondCode: bond.code, convPrice: bond.convPrice ?? null });
        }
      }
    }
    covSpeedPrev.set(r.code, { day, pct: r.pct });
  }
  return alerts;
}

// 竞价套利 Top3（auction_end 9:25-9:30 竞价定稿价排序；文件幂等一天一次）
let covAuctionDay = '';
export async function covAuctionPick3(state) {
  const day = shDay();
  const f = path.join(ARCHIVE_DIR, 'cov-auction-' + day + '.json');
  if (fs.existsSync(f)) return JSON.parse(fs.readFileSync(f, 'utf8'));
  const map = await getCovMap();
  const all = await covAllRank(map);
  // 套利口径：温和高开 0.5~8%（排除已疯）+ 成交额 ≥3000万
  const rows = all.filter((r) => r.pct >= 0.5 && r.pct <= 8 && (r.amountYi || 0) >= 0.3)
    .sort((a, b) => (b.amountYi || 0) - (a.amountYi || 0)).slice(0, 3);
  if (!rows.length) return null;
  const out = { day, rows: rows.map((r, i) => ({ ...r, rank: i + 1, plan: r.pct >= 5 ? '高开偏强：正股确认后转债跟随，冲高兑现' : '温和：正股站稳分时均价线 → 转债跟' })), builtAt: Date.now() };
  fs.writeFileSync(f, JSON.stringify(out));
  sendPush({
    title: '🎯 转债竞价套利 Top3 · ' + rows.map((r) => r.name).slice(0, 2).join('/'),
    body: rows.map((r) => \`\${r.name} +\${r.pct}%（额 \${r.amountYi}亿）→ \${r.plan}\`).join(' | '),
    priority: 'normal',
  }).catch(() => {});
  return out;
}

` + anchor1;
s = s.replace(anchor1, speedBlock);

// 2) covPushCheck 里补 covMapCache 填充（covWarm 合并到开头）
s = s.replace('export async function covPushCheck(state) {', 'export async function covPushCheck(state) {\n  const covMapNow = await getCovMap();\n  Object.assign(covMapCache, covMapNow);');

// 3) buildCovPicks response 加 allRank
const o1 = '    backtest,';
if (!s.includes(o1)) throw new Error('response 锚点丢失');
s = s.replace(o1, '    backtest,\n    allRank: await covAllRank(map),');

fs.writeFileSync('server/src/covpick.js', s);
console.log('covpick 三件套注入 done');
