// 盘中预警引擎：每轮 tick 评估一次，产出结构化告警（去重 10 分钟 + 30 分钟时效窗）
// 覆盖：大单（分钟量能推断）/炸板/新涨停、自选股（涨幅分档/异常放量）、情绪与大盘信号
import { getUser } from './userstore.js';
import { getQuotes } from './em.js';
import { takeEvents } from './bigorder.js';
import { sendPush } from './push.js';

const BIG_LABEL = {
  bigbuy: '主动买入大单',
  bigsell: '主动卖出大单',
  bigbuy2: '持续大单扫货',
  bigsell2: '持续大单出货',
};

const WINDOW = 30 * 60_000;   // 告警只保留 30 分钟
const DEDUPE = 10 * 60_000;   // 同一事件 10 分钟内不重复报
const feed = [];
const lastFired = new Map();
const quoteCache = { at: 0, map: new Map() };
let prevZtSet = new Set();
let prevIce = false;
let prevZtCount = 0;

function fire(key, alert) {
  const now = Date.now();
  if (now - (lastFired.get(key) || 0) < DEDUPE) return;
  lastFired.set(key, now);
  feed.push({ ...alert, id: key + '_' + now, ts: now });
  if (feed.length > 100) feed.splice(0, feed.length - 100);
  // 命中即推送手机（Bark/pushplus），按事件优先级节流。失败静默，不影响预警判定
  sendPush({ title: alert.title, body: alert.body, priority: alert.priority || 'low' }).catch(() => {});
}

async function watchlistQuotes(codes) {
  if (!codes.length) return new Map();
  if (Date.now() - quoteCache.at > 20_000 || !quoteCache.map.size) {
    try {
      const list = await getQuotes(codes);
      // 注意 quoteCache 是 const：只能改属性、不能整体重赋值——
      // 此前整体重赋值抛 TypeError 被 catch 吞掉 → 自选涨幅/放量预警从未生效（2026-11-06 修复）
      quoteCache.map = new Map(list.map((q) => [q.code, q]));
      quoteCache.at = Date.now();
    } catch { /* 抓取失败保留旧缓存 */ }
  }
  return quoteCache.map;
}

// phase 由调用方（state.js refreshTick）传入 marketPhase()。
// 非交易时段直接跳过：启动时涨停池里是昨日数据，prevZtSet 为空会把整池当「新涨停」连发
// （2026-11-06 凌晨重启实测：2 秒内连发 87 条昨日涨停提醒）。
export async function runAlertEngine(state, phase = 'open') {
  const inSession = phase === 'auction' || phase === 'auction_end' || phase === 'open';
  if (!inSession) { prevZtSet = new Set(); prevIce = false; prevZtCount = 0; return; }
  const now = Date.now();
  const tick = state.tick;
  const zt = state.pools?.zt || [];
  const zb = state.pools?.zb || [];
  const ztSet = new Set(zt.map((s) => s.code));

  // 1) 炸板预警：上轮在涨停池、这轮掉了且进了炸板池
  if (prevZtSet.size) {
    for (const s of zb) {
      if (prevZtSet.has(s.code) && !ztSet.has(s.code)) {
        fire('zhaban_' + s.code, {
          type: 'zhaban', level: 'warn', priority: 'critical', code: s.code, name: s.name,
          title: s.name + ' 炸板', body: '涨停回落，炸板 ' + (s.zhaCount || 0) + ' 次，现价 ' + s.pct + '%',
        });
      }
    }
  }
  // 2) 新涨停（连板优先显示）
  for (const s of zt) {
    if (!prevZtSet.has(s.code)) {
      fire('zt_' + s.code, {
        type: 'zt', level: (s.lianban || 1) >= 3 ? 'warn' : 'info', priority: 'low', code: s.code, name: s.name,
        title: s.name + ' 涨停', body: (s.lianban || 1) + ' 板 · 封单 ' + ((s.sealFund || 0) / 1e8).toFixed(2) + ' 亿 · ' + (s.industry || '-'),
      });
    }
  }
  prevZtSet = ztSet;

  // 2.5) 大单预警（分钟量能推断 + 极速快照差分：支持 🔥主力点火急拉 与 🚨封单骤减 高优告警）
  for (const e of takeEvents()) {
    const sustained = e.kind.endsWith('2');
    const isSealDrop = e.tag && e.tag.includes('封单骤减');
    const isRocket = e.tag && e.tag.includes('主力点火');
    fire('bigorder_' + (e.tag || e.kind) + '_' + e.code, {
      type: 'bigorder',
      level: isSealDrop ? 'hot' : (sustained || e.kind === 'bigsell' ? 'warn' : 'info'),
      priority: isSealDrop ? 'critical' : (isRocket ? 'normal' : 'low'),
      code: e.code, name: e.name,
      title: `${e.name} ${e.tag || BIG_LABEL[e.kind] || '大单异动'}`,
      body: isSealDrop
        ? `${e.tag} · 现价 ${e.price}，警惕炸板风险，排队买单及时撤、持仓准备兑现`
        : `放量强度 ${e.ratio} 倍 · 区间${e.chg >= 0 ? '急涨' : '急跌'} ${Math.abs(e.chg)}% · 现价 ${e.price}${sustained ? ` · 连续 ${e.streak} 轮大量` : ''}`,
    });
  }

  // 3) 自选股异动（涨幅分档 / 异常放量）
  const watch = (getUser()?.watchlist || []).map((w) => w.code).filter(Boolean);
  if (watch.length) {
    const qm = await watchlistQuotes(watch);
    for (const w of watch) {
      const q = qm.get(w);
      if (!q || q.price == null) continue;
      const pct = q.pct || 0;
      for (const th of [3, 5, 7, 9]) {
        if (pct >= th) {
          fire('watch_pct_' + th + '_' + w, {
            type: 'watch', level: th >= 7 ? 'warn' : 'info', priority: 'normal', code: w, name: q.name,
            title: q.name + ' 涨幅破 ' + th + '%', body: '现价 ' + q.price + '（' + pct + '%）· 量比 ' + (q.volRatio ?? '-'),
          });
        }
      }
      if ((q.volRatio ?? 0) >= 3) {
        fire('watch_vol_' + w, {
          type: 'watch', level: 'warn', priority: 'normal', code: w, name: q.name,
          title: q.name + ' 异常放量', body: '量比 ' + q.volRatio + ' · 换手 ' + (q.turnover ?? '-') + '%',
        });
      }
      // VWAP 上下穿已移交大单监控模块（bigorder.js 用分时均价判定，quotes 无 vwap 字段）
    }
  }

  // 4) 情绪 / 大盘信号
  if (tick?.iceAlert && !prevIce) {
    fire('ice_' + tick.tradingDay, { type: 'ice', level: 'hot', priority: 'critical', title: '冰点信号', body: tick.iceAlert.msg });
  }
  prevIce = !!tick?.iceAlert;
  const ztCount = tick?.ztCount || 0;
  for (const th of [30, 50, 80]) {
    if (ztCount >= th && prevZtCount < th) {
      fire('ztcount_' + th + '_' + tick?.tradingDay, {
        type: 'market', level: 'info', priority: 'critical', title: '涨停家数破 ' + th,
        body: '当前 ' + ztCount + ' 家涨停，赚钱效应' + (th >= 50 ? '强' : '回暖'),
      });
    }
  }
  prevZtCount = ztCount;

  // 5) 股指期货抢跑 / 提前涨跌停实时预警（IM/IC/IF/IH 领先现货直接提示对应 ETF）
  const cffex = tick?.futuresStrip?.cffex || [];
  for (const f of cffex) {
    if (!f || f.pct == null) continue;
    const leadTxt = f.leadPct != null ? ` · 领先现货 ${f.leadPct >= 0 ? '+' : ''}${f.leadPct}%` : '';
    if (f.isLimitUp) {
      fire(`fut_limup_${f.short}_${tick?.tradingDay}`, {
        type: 'futures', level: 'hot', priority: 'critical', code: f.code, name: f.name,
        title: `🔥 ${f.name}(${f.short}) 封死涨停！`,
        body: `现价 ${f.price} (+${f.pct}%${f.sealLots ? ` · 封单 ${f.sealLots} 手` : ''}${leadTxt}) → 关注 ${f.etfName}(${f.etfCode}) 补涨/回踩买点`,
      });
    } else if (f.isNearLimitUp) {
      fire(`fut_nearup_${f.short}_${tick?.tradingDay}`, {
        type: 'futures', level: 'hot', priority: 'critical', code: f.code, name: f.name,
        title: `🚀 ${f.name}(${f.short}) 逼近涨停 (+${f.pct}%)`,
        body: `距涨停仅 ${f.distToUp ?? '?'}%${leadTxt} → 盯紧 ${f.etfName}(${f.etfCode}) 顺势介入`,
      });
    } else if (f.isLimitDown || f.isNearLimitDown) {
      fire(`fut_down_${f.short}_${tick?.tradingDay}`, {
        type: 'futures', level: 'hot', priority: 'critical', code: f.code, name: f.name,
        title: `🚨 ${f.name}(${f.short}) ${f.isLimitDown ? '封死跌停' : '逼近跌停'} (${f.pct}%)`,
        body: `期货极端砸盘${leadTxt} → 严禁抄底 ${f.etfName}(${f.etfCode})，立即防守`,
      });
    } else {
      const bucket2m = Math.floor(Date.now() / 120_000);
      if (f.surge1m != null && f.surge1m >= 0.45 && (f.lagGap == null || f.lagGap >= 0.25)) {
        fire(`fut_surge1m_${f.short}_${bucket2m}`, {
          type: 'futures', level: 'hot', priority: 'critical', code: f.code, name: f.name,
          title: `⚡ ${f.name}(${f.short}) 1分钟急拉 +${f.surge1m}%！`,
          body: `期货 +${f.pct}% vs ${f.etfName} ${f.etfPct != null ? (f.etfPct >= 0 ? '+' : '') + f.etfPct + '%' : '—'}（未跟上 ${f.lagGap != null ? '+' + f.lagGap + '%' : '—'}）→ 立刻看 ${f.etfName}(${f.etfCode})`,
        });
      } else if (f.surge3m != null && f.surge3m >= 0.85 && (f.lagGap == null || f.lagGap >= 0.4)) {
        fire(`fut_surge3m_${f.short}_${bucket2m}`, {
          type: 'futures', level: 'hot', priority: 'critical', code: f.code, name: f.name,
          title: `⚡ ${f.name}(${f.short}) 3分钟急拉 +${f.surge3m}%！`,
          body: `期货 +${f.pct}% vs ${f.etfName} ${f.etfPct != null ? (f.etfPct >= 0 ? '+' : '') + f.etfPct + '%' : '—'} → 关注 ${f.etfName}(${f.etfCode})`,
        });
      }
      if (f.leadPct != null && f.leadPct >= 1.5 && f.pct >= 1.5) {
        fire(`fut_lead_${f.short}_${tick?.tradingDay}`, {
          type: 'futures', level: 'warn', priority: 'normal', code: f.code, name: f.name,
          title: `⚡ ${f.name}(${f.short}) 抢跑领先现货 +${f.leadPct}%`,
          body: `期货 +${f.pct}% vs 现货 +${f.spotPct}% → 留意 ${f.etfName}(${f.etfCode}) 补涨`,
        });
      }
      for (const th of [3, 5]) {
        if (f.pct >= th) {
          fire(`fut_pct_${th}_${f.short}_${tick?.tradingDay}`, {
            type: 'futures', level: th >= 5 ? 'hot' : 'warn', priority: th >= 5 ? 'critical' : 'normal', code: f.code, name: f.name,
            title: `📈 ${f.name}(${f.short}) 急涨破 +${th}%`,
            body: `现价 ${f.price} (+${f.pct}%${leadTxt}) → 对应 ${f.etfName}(${f.etfCode})`,
          });
        }
      }
    }
  }

  while (feed.length && feed[0].ts < now - WINDOW) feed.shift();
}

export function getAlerts() {
  return {
    alerts: feed.slice().reverse(),
    rules: [
      { type: 'futures', label: '期指抢跑', desc: 'IM/IC/IF/IH 封涨跌停、急涨破 3/5% 或领先现货 ≥+1.5% 秒推' },
      { type: 'bigorder', label: '大单', desc: '分钟放量≥3倍+价格急动=主动大单；连续2分钟升级持续大单' },
      { type: 'zhaban', label: '炸板', desc: '涨停池股票开板回落' },
      { type: 'zt', label: '新涨停', desc: '进入涨停池（≥3 板高亮）' },
      { type: 'watch', label: '自选异动', desc: '涨幅破 3/5/7/9%、量比≥3' },
      { type: 'ice', label: '冰点', desc: '情绪温度计 ≤25 分' },
      { type: 'market', label: '大盘', desc: '涨停家数破 30/50/80' },
    ],
    serverTime: Date.now(),
  };
}
