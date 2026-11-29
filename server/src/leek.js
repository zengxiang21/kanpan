// 板块韭菜浓度（代理口径）：散户杠杆与投机情绪在板块的聚集度
//
// 原版「韭菜指数」用股吧 L1/L2 发言条数（付费社媒数据，免费源不可得），
// 本模块用五个可免费获取的代理因子合成 0-100：
//   融资余额占流通比 40% —— 散户杠杆浓度，最硬的「韭菜」信号（融资盘=散户加杠杆主渠道）
//   平均换手率      20% —— 投机 churn
//   炸板率          15% —— 追高被套
//   小盘占比        15% —— 散户/游资偏好
//   连板高度        10% —— 炒作温度
//
// 另附图中两个功能：
//   套牢指标：现价低于 60 日最高价 20%+ 的个股占比 + 平均套牢幅度（还套着没走 / 套牢幅度）
//   强平多米诺：担保比 = 板块流通市值 / 融资余额；150% 追保线 / 130% 强平线 / 110% 二次强平线
//              → 各档「再跌百分之几」触发（与爆仓播报的「再跌7.6%」同算法）
import { historyState } from './history.js';
import { buildMarginHeavy } from './margin.js';
import { industryOf } from './industries.js';

const TOP_N = 500;        // 两融明细取融资余额 Top500（覆盖主要板块）
const SMALL_CAP = 100e8;  // 小盘线：流通 100 亿以下
const TRAP_DROP = 0.2;    // 套牢线：低于 60 日高 20%

// 证监会行业名 → 展示用短名（映射表来自新浪细类，原名太长手机放不下；键含「、」等
// 非标识符字符，必须加引号）
const SHORT_NAME = {
  '计算机、通信和其他电子设备制造业': '电子·半导体',
  '电气机械和器材制造业': '电力设备·新能源',
  '专用设备制造业': '专用设备',
  '通用设备制造业': '通用设备',
  '汽车制造业': '汽车·零部件',
  '互联网和相关服务': '互联网',
  '广播、电视、电影和影视录音制作业': '传媒·影视',
  '软件和信息技术服务业': '软件·IT服务',
  '医药制造业': '医药·创新药',
  '化学原料和化学制品制造业': '化工·原料',
  '黑色金属冶炼和压延加工业': '钢铁',
  '有色金属冶炼和压延加工业': '有色金属',
  '资本市场服务': '券商·金融',
  '保险业': '保险',
  '银行业': '银行',
  '房地产业': '房地产',
  '建筑业': '建筑·基建',
  '零售业': '零售·消费',
  '食品制造业': '食品',
  '酒、饮料和精制茶制造业': '酒饮料',
  '农副食品加工业': '农业·食品',
  '铁路、船舶、航空航天和其他运输设备制造业': '军工·航天',
  '非金属矿物制品业': '建材·水泥',
  '金属制品业': '金属制品',
  '纺织服装、服饰业': '纺织服装',
  '家具制造业': '家具·家居',
  '造纸和纸制品业': '造纸',
  '石油、煤炭及其他燃料加工业': '石化·油气',
  '化学纤维制造业': '化纤·新材料',
  '橡胶和塑料制品业': '橡胶·塑料',
  '煤炭开采和洗选业': '煤炭',
  '石油和天然气开采业': '油气开采',
  '黑色金属矿采选业': '铁矿',
  '有色金属矿采选业': '有色金属矿',
  '农、林、牧、渔业': '农林牧渔',
  '畜牧业': '畜牧养殖',
  '渔业': '渔业',
  '废弃资源综合利用业': '环保·回收',
  '生态保护和环境治理业': '环保·治理',
  '文教、工美、体育和娱乐用品制造业': '文教·用品',
  '印刷和记录媒介复制业': '印刷包装',
  '皮革、毛皮、羽毛及其制品和制鞋业': '皮革·制鞋',
  '开采专业及辅助性活动': '开采辅助',
  '其他制造业': '其他制造',
  '综合': '综合',
};
const shortName = (n) => SHORT_NAME[n] || n;

// 归一化：v 在 [lo,hi] 线性映射到 0-100（尺度按全市场中位数校准：
// 融资占比市场中位 ~2%、换手中位 ~3.5%、小盘占比中位 ~55%）
const norm = (v, lo, hi) => Math.max(0, Math.min(100, ((v - lo) / (hi - lo)) * 100));

const LABELS = {
  ratio: '杠杆死扛 · 越跌越补',
  turnover: '高频博弈 · 投机客聚集',
  zha: '追高被套 · 站岗集中',
  small: '微盘赌徒 · 游资乐园',
  height: '连板发烧 · 情绪顶端',
};
const TIER = (s) => (s >= 75 ? '高危' : s >= 60 ? '偏高' : s >= 45 ? '中等' : '偏低');

/**
 * 板块韭菜浓度总榜
 * @param {object} state 服务端 state（pools + marketSweep + tradingDay）
 * @returns {Promise<{industries:Array, marginDate:string, note:string}>}
 */
export async function buildLeekIndex(state, opts = {}) {
  // 2026-11-29 性能修复：慢源是 buildMarginHeavy（两融 Top500 明细，T+1 日频数据），
  // 冷调 ~3s 且每次进页面都现拉。加 120s TTL + in-flight 合并。
  // TEST 注入路径（marginRows，仅 test-leek.mjs 使用）绕过缓存与 in-flight，互不污染。
  if (opts.marginRows) return _buildLeekIndex(state, opts);
  if (leekCache.data && Date.now() - leekCache.at < 120_000) return leekCache.data;
  if (leekBusy) return leekBusy;
  return (leekBusy = _buildLeekIndex(state, opts)).finally(() => { leekBusy = null; });
}

let leekCache = { at: 0, data: null };
let leekBusy = null;

async function _buildLeekIndex(state, opts = {}) {
  const marginRes = opts.marginRows
    ? { rows: opts.marginRows, date: opts.marginDate || 'TEST' }
    : await buildMarginHeavy(state?.tradingDay, [], TOP_N).catch(() => ({ rows: [] }));
  const marginDate = marginRes.date || null;
  const sweepMap = new Map((state?.marketSweep?.rows || []).map((r) => [r.code, r]));
  const zt = state?.pools?.zt || [];
  const zb = state?.pools?.zb || [];

  // 板块聚合
  const agg = new Map();
  const ensure = (ind) => {
    if (!agg.has(ind)) agg.set(ind, { industry: ind, margin: 0, floatCap: 0, turnoverSum: 0, turnoverN: 0, small: 0, n: 0, trapped: 0, trappedLossSum: 0, highN: 0 });
    return agg.get(ind);
  };
  // 1) 两融明细（code → 板块，industry map 为新浪细类口径）
  for (const m of marginRes.rows || []) {
    const ind = industryOf(m.code);
    if (!ind) continue;
    const g = ensure(ind);
    g.margin += (m.marginYi || 0) * 1e8;
  }
  // 2) 全市场快照（流通/换手/小盘/套牢）。注意 sweep 行本身不带 industry
  //    （sinaFullSweep 置 null），必须走 industryOf(code) 映射
  for (const r of sweepMap.values()) {
    const ind = industryOf(r.code) || r.industry;
    if (!ind || !agg.has(ind)) continue;
    const g = ensure(ind);
    if (r.floatCap) {
      g.floatCap += r.floatCap;
      if (r.floatCap < SMALL_CAP) g.small++;
      g.n++;
    }
    if (Number.isFinite(r.turnover)) { g.turnoverSum += r.turnover; g.turnoverN++; }
    // 套牢：现价低于 60 日最高 20%+
    const hist = historyState.bars[r.code];
    if (hist && hist.length >= 20 && Number.isFinite(r.price) && r.price > 0) {
      const h60 = Math.max(...hist.slice(-60).map((b) => b[3]));
      if (h60 > 0) {
        g.highN++;
        const dd = r.price / h60 - 1;
        if (dd <= -TRAP_DROP) { g.trapped++; g.trappedLossSum += dd; }
      }
    }
  }
  // 3) 涨跌停池（炸板率 + 连板高度）。同样走 industryOf 对齐聚合口径
  //    （zt.industry 是东财分类，与新浪细类映射不是一套名字，不能混用）
  const ztByInd = new Map();
  for (const z of zt) {
    const ind = industryOf(z.code) || z.industry;
    if (!ind) continue;
    ztByInd.set(ind, (ztByInd.get(ind) || 0) + 1);
    const g = agg.get(ind);
    if (g) g.maxLb = Math.max(g.maxLb || 0, z.lianban || 1);
  }
  const zbByInd = new Map();
  for (const z of zb) {
    const ind = industryOf(z.code) || z.industry;
    if (!ind) continue;
    zbByInd.set(ind, (zbByInd.get(ind) || 0) + 1);
  }

  // 打分
  const out = [];
  for (const g of agg.values()) {
    if (g.floatCap <= 0 || g.n < 3) continue;
    const ratio = +((g.margin / g.floatCap) * 100).toFixed(2);      // 融资余额/流通市值 %
    const turnoverAvg = g.turnoverN ? +(g.turnoverSum / g.turnoverN).toFixed(2) : null;
    const smallPct = +((g.small / g.n) * 100).toFixed(0);
    const ztN = ztByInd.get(g.industry) || 0;
    const zbN = zbByInd.get(g.industry) || 0;
    const zhaRate = ztN + zbN > 0 ? zbN / (ztN + zbN) : null;
    const maxLb = g.maxLb || 0;

    const fRatio = norm(ratio, 0.5, 4);   // 0.5%→0, 4%→100（中位 ~2%）
    const fTurn = turnoverAvg != null ? norm(turnoverAvg, 2, 10) : 0;
    const fZha = zhaRate != null ? norm(zhaRate, 0, 0.3) : 0;
    const fSmall = norm(smallPct, 10, 70);
    const fHeight = norm(maxLb, 1, 5);

    const score = Math.round(0.4 * fRatio + 0.2 * fTurn + 0.15 * fZha + 0.15 * fSmall + 0.1 * fHeight);
    // 主导因子 → 画像
    const dom = Object.entries({ ratio: fRatio * 0.4, turnover: fTurn * 0.2, zha: fZha * 0.15, small: fSmall * 0.15, height: fHeight * 0.1 })
      .sort((a, b) => b[1] - a[1])[0][0];

    const trappedPct = g.highN ? +((g.trapped / g.highN) * 100).toFixed(0) : null;
    const trappedLoss = g.trapped > 0 ? +((g.trappedLossSum / g.trapped) * 100).toFixed(1) : null;

    // 强平多米诺：担保比 = 流通市值/融资余额（如融资占流通 0.71% → 担保比 140.8，
    // 与爆仓播报「当前担保比 140.7%」同口径；150% 追保线 / 130% 强平线 / 110% 二次强平线）
    let cascade = null;
    if (g.margin > 0) {
      const g0 = +(g.floatCap / g.margin).toFixed(1);
      const wave = (name, line) => {
        if (g0 <= line) return { name, line, dropPct: 0, broken: true };
        return { name, line, dropPct: +((1 - line / g0) * 100).toFixed(1), broken: false };
      };
      cascade = {
        current: g0,
        waves: [wave('追保潮', 150), wave('强平潮', 130), wave('二次强平', 110)],
      };
    }

    out.push({
      industry: shortName(g.industry),
      industryFull: g.industry,
      score,
      tier: TIER(score),
      label: LABELS[dom],
      marginYi: +(g.margin / 1e8).toFixed(1),
      floatYi: +(g.floatCap / 1e8).toFixed(0),
      ratio,
      turnoverAvg,
      smallPct,
      ztN,
      zbN,
      maxLb,
      trappedPct,
      trappedLoss,
      cascade,
      factors: [
        { k: '融资杠杆', v: Math.round(fRatio) },
        { k: '换手投机', v: Math.round(fTurn) },
        { k: '炸板被套', v: Math.round(fZha) },
        { k: '小盘聚集', v: Math.round(fSmall) },
        { k: '连板高度', v: Math.round(fHeight) },
      ],
    });
  }

  out.sort((a, b) => b.score - a.score);
  const result = {
    industries: out.slice(0, 12),
    marginDate,
    note: '代理口径（原版用股吧发言数据，免费源不可得）：融资余额占流通比 40% + 换手 20% + 炸板率 15% + 小盘占比 15% + 连板高度 10%。浓度越高=散户杠杆与投机情绪越聚集，回避高位高浓度板块。强平多米诺：担保比=流通市值/融资余额，标注各警戒线还需再跌百分之几。两融数据 T+1。',
  };
  leekCache = { at: Date.now(), data: result };
  return result;
}
