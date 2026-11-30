// 导航配置：精简模式 = 6 个核心决策工作区（严控一级入口数量，杜绝底栏/侧栏变成 16 项条形码）；
// 完整模式 = 5 大分组完整列出所有子页面。
// 设计约束：
//   1. 功能零删除 —— 全部 33 个页面组件均可在「精简模式」子 Tab 与「完整模式」直达；
//   2. 旧入口零失效 —— ROUTE_ALIAS 兼容所有历史 pageKey / tabKey / onOpenPage('xxx') / 书签深链；
//   3. 接口零变化 —— 只优化信息架构与挂载层级，不改动任何后端 /api 契约。

import { lazy } from 'react';

const PreMarket = lazy(() => import('./components/PreMarket.jsx'));
const PlaybookPage = lazy(() => import('./components/PlaybookPage.jsx'));
const AuctionPage = lazy(() => import('./components/AuctionPage.jsx'));
const EmotionPanel = lazy(() => import('./components/EmotionPanel.jsx'));
const HeatmapPage = lazy(() => import('./components/HeatmapPage.jsx'));
const FflowPage = lazy(() => import('./components/FflowPage.jsx'));
const SectorsPage = lazy(() => import('./components/SectorsPage.jsx'));
const LiquidityPage = lazy(() => import('./components/LiquidityPage.jsx'));
const Ranks = lazy(() => import('./components/Ranks.jsx'));
const ZtPool = lazy(() => import('./components/ZtPool.jsx'));
const LhbPage = lazy(() => import('./components/LhbPage.jsx'));
const NatEtfBoard = lazy(() => import('./components/NatEtfBoard.jsx'));
const YidongPage = lazy(() => import('./components/YidongPage.jsx'));
const EtfOpsPage = lazy(() => import('./components/EtfOpsPage.jsx'));
const TailPickPage = lazy(() => import('./components/TailPickPage.jsx'));
const CovPage = lazy(() => import('./components/CovPage.jsx'));
const LofPage = lazy(() => import('./components/LofPage.jsx'));
const NasdaqPage = lazy(() => import('./components/NasdaqPage.jsx'));
const MoatPage = lazy(() => import('./components/MoatPage.jsx'));
const BanPage = lazy(() => import('./components/BanPage.jsx'));
const Watchlist = lazy(() => import('./components/Watchlist.jsx'));
const AnomalyPage = lazy(() => import('./components/AnomalyPage.jsx'));
const ScanPage = lazy(() => import('./components/ScanPage.jsx'));
const ReviewPage = lazy(() => import('./components/ReviewPage.jsx'));
const TradelogPage = lazy(() => import('./components/TradelogPage.jsx'));
const KnowledgePage = lazy(() => import('./components/KnowledgePage.jsx'));
const BattlePage = lazy(() => import('./components/BattlePage.jsx'));
const FutuPosPage = lazy(() => import('./components/FutuPosPage.jsx'));
const GuazhaiPage = lazy(() => import('./components/GuazhaiPage.jsx'));
const DividendPage = lazy(() => import('./components/DividendPage.jsx'));
const SealTrendPanel = lazy(() => import('./components/SealTrendPanel.jsx'));
const WhalePage = lazy(() => import('./components/WhalePage.jsx'));
const CopyTradePage = lazy(() => import('./components/CopyTradePage.jsx'));
const EqnNewsPage = lazy(() => import('./components/EqnNewsPage.jsx'));
const CrossMarketPage = lazy(() => import('./components/CrossMarketPage.jsx'));
const FedPage = lazy(() => import('./components/FedPage.jsx'));

// ---------- 完整模式：5 大清晰分组，涵盖全部功能 ----------
export const MENU_CLASSIC = [
  {
    group: '核心作战与盘前',
    items: [
      { key: 'battle', label: '今日作战', comp: BattlePage },
      { key: 'premarket', label: '盘前决策', comp: PreMarket },
      { key: 'auction', label: '竞价雷达', comp: AuctionPage },
      { key: 'playbook', label: '操作手册', comp: PlaybookPage },
      { key: 'tailpick', label: '尾盘选股', comp: TailPickPage },
    ],
  },
  {
    group: '超短选股与盯盘',
    items: [
      { key: 'ztpool', label: '涨停天梯', comp: ZtPool, badge: 'zt' },
      { key: 'ban', label: '打板监控', comp: BanPage },
      { key: 'yidong', label: '异动提醒', comp: YidongPage },
      { key: 'scan', label: '形态选股', comp: ScanPage },
      { key: 'reflow', label: '龙头回流', comp: (p) => <ScanPage {...p} section="reflow" /> },
      { key: 'lhb', label: '游资龙虎榜', comp: LhbPage },
      { key: 'covpick', label: '可转债追击', comp: CovPage },
      { key: 'ranks', label: '市场排行', comp: (p) => <Ranks {...p} />, badge: 'ranks' },
      { key: 'watch', label: '自选盯盘', comp: Watchlist },
      { key: 'anomaly', label: '异动监控', comp: AnomalyPage },
    ],
  },
  {
    group: '市场全景与资金',
    items: [
      { key: 'heatmap', label: '大盘云图', comp: HeatmapPage },
      { key: 'sectors', label: '板块轮动', comp: SectorsPage },
      { key: 'fflow', label: '主力资金流', comp: FflowPage },
      { key: 'natetf', label: '国家队ETF', comp: NatEtfBoard },
      { key: 'crossmarket', label: '期指与币圈对标', comp: CrossMarketPage },
      { key: 'futupos', label: '机构多空', comp: FutuPosPage },
      { key: 'liquidity', label: '杠杆与流动性', comp: LiquidityPage },
      { key: 'fed', label: '美联储 FOMC', comp: FedPage },
      { key: 'sealtrend', label: '封单趋势', comp: SealTrendPanel },
      { key: 'emotion', label: '情绪总览', comp: EmotionPanel },
    ],
  },
  {
    group: '币圈与全球巨鲸',
    items: [
      { key: 'copytrade', label: '币安跟单监控', comp: CopyTradePage },
      { key: 'eqnnews', label: '极速快讯', comp: EqnNewsPage },
      { key: 'whales', label: '早期异动雷达', comp: WhalePage },
    ],
  },
  {
    group: 'ETF与长线配置',
    items: [
      { key: 'etfops', label: 'ETF 作战', comp: EtfOpsPage },
      { key: 'lofmon', label: 'LOF 套利', comp: LofPage },
      { key: 'nasdaq', label: '纳指信号', comp: NasdaqPage },
      { key: 'moat', label: '寡头护城河', comp: MoatPage },
      { key: 'dividend', label: '长线躺平', comp: DividendPage },
      { key: 'guazhai', label: '股债交汇', comp: GuazhaiPage },
    ],
  },
  {
    group: '复盘与学习',
    items: [
      { key: 'review', label: '收盘复盘', comp: ReviewPage },
      { key: 'tradelog', label: '交易日志', comp: TradelogPage },
      { key: 'knowledge', label: '超短知识库', comp: KnowledgePage },
    ],
  },
];

export const CLASSIC_ITEMS = MENU_CLASSIC.flatMap((g) => g.items.map((i) => ({ ...i, group: g.group })));

// ---------- 精简模式：严格 6 个核心工作区入口（手机底栏 6 格 + 桌面侧栏 6 项） ----------
export const PAGES = [
  {
    key: 'battle',
    label: '今日作战',
    short: '作战',
    icon: '⚔',
    desc: '盘中唯一执行收口：9:25 作战单 · 打板与20cm弹性监控 · 14:45 尾盘选股',
    defaultTab: 'main',
    tabs: [
      { key: 'main', label: '⚔ 9:25作战单', comp: BattlePage, alias: 'battle' },
      { key: 'ban', label: '🔥 打板监控', comp: BanPage, alias: 'ban' },
      { key: 'tailpick', label: '⏰ 尾盘选股', comp: TailPickPage, alias: 'tailpick' },
    ],
  },
  {
    key: 'preopen',
    label: '盘前与竞价',
    short: '盘前',
    icon: '🌅',
    desc: '隔夜外围 · 盘前授权 · 9:25 竞价雷达 · 昨日预案推演',
    defaultTab: 'env',
    tabs: [
      { key: 'env', label: '🌅 盘前环境', comp: PreMarket, alias: 'premarket' },
      { key: 'auction', label: '📡 竞价雷达', comp: AuctionPage, alias: 'auction' },
      { key: 'plan', label: '📘 操作推演', comp: PlaybookPage, alias: 'playbook' },
    ],
  },
  {
    key: 'picks',
    label: '选股与盯盘',
    short: '盯盘',
    icon: '📋',
    desc: '涨停天梯（含龙头分层）· 异动预警 · 形态扫描 · 自选盯盘',
    defaultTab: 'ztpool',
    tabs: [
      { key: 'ztpool', label: '🪜 涨停天梯', comp: ZtPool, alias: 'ztpool', group: '连板' },
      { key: 'yidong', label: '⚠ 异动提醒', comp: YidongPage, alias: 'yidong', group: '连板' },
      { key: 'lhb', label: '🐉 龙虎榜', comp: LhbPage, alias: 'lhb', group: '连板' },
      { key: 'scan', label: '🔍 形态扫描', comp: ScanPage, alias: 'scan', group: '选股' },
      { key: 'reflow', label: '🔄 龙头回流', comp: (p) => <ScanPage {...p} section="reflow" />, alias: 'reflow', group: '选股' },
      { key: 'covpick', label: '⚡ 可转债', comp: CovPage, alias: 'covpick', group: '选股' },
      { key: 'ranks', label: '📊 市场排行', comp: (p) => <Ranks {...p} />, alias: 'ranks', group: '盯盘' },
      { key: 'watch', label: '⭐ 自选盯盘', comp: Watchlist, alias: 'watch', group: '盯盘' },
      { key: 'anomaly', label: '🚨 盘中异动', comp: AnomalyPage, alias: 'anomaly', group: '盯盘' },
    ],
  },
  {
    key: 'market',
    label: '市场与资金',
    short: '全景',
    icon: '🌐',
    desc: '大盘云图 · 板块轮动 · 国家队护盘 · 机构期指多空 · 杠杆流动性',
    defaultTab: 'heatmap',
    tabs: [
      { key: 'heatmap', label: '🗺 大盘云图', comp: HeatmapPage, alias: 'heatmap' },
      { key: 'sectors', label: '🧭 板块轮动', comp: SectorsPage, alias: 'sectors' },
      { key: 'fflow', label: '💸 主力资金', comp: FflowPage, alias: 'fflow' },
      { key: 'natetf', label: '🛡 国家队ETF', comp: NatEtfBoard, alias: 'natetf' },
      { key: 'crossmarket', label: '📡 期指与对标', comp: CrossMarketPage, alias: 'crossmarket' },
      { key: 'futupos', label: '🏦 机构多空', comp: FutuPosPage, alias: 'futupos' },
      { key: 'liquidity', label: '💧 杠杆流动性', comp: LiquidityPage, alias: 'liquidity' },
      { key: 'fed', label: '🏛 美联储FOMC', comp: FedPage, alias: 'fed' },
      { key: 'sealtrend', label: '📈 封单趋势', comp: SealTrendPanel, alias: 'sealtrend' },
      { key: 'emotion', label: '🌡 情绪总览', comp: EmotionPanel, alias: 'emotion' },
    ],
  },
  {
    key: 'etf',
    label: 'ETF与长线',
    short: 'ETF',
    icon: '🚀',
    desc: 'ETF 短线作战 · LOF 套利 · 纳指 QDII · 寡头护城河 · 红利躺平 · 股债交汇',
    defaultTab: 'etfops',
    tabs: [
      { key: 'etfops', label: '🚀 ETF作战', comp: EtfOpsPage, alias: 'etfops' },
      { key: 'lofmon', label: '🧃 LOF套利', comp: LofPage, alias: 'lofmon' },
      { key: 'nasdaq', label: '🇺🇸 纳指信号', comp: NasdaqPage, alias: 'nasdaq' },
      { key: 'moat', label: '💎 寡头护城河', comp: MoatPage, alias: 'moat' },
      { key: 'dividend', label: '💰 长线躺平', comp: DividendPage, alias: 'dividend' },
      { key: 'guazhai', label: '⚖️ 股债交汇', comp: GuazhaiPage, alias: 'guazhai' },
    ],
  },
  {
    key: 'crypto',
    label: '币圈与外盘',
    short: '币圈',
    icon: '🪙',
    desc: '币安实盘跟单（熬鹰开/减/清仓秒推） · 方程式极速快讯(WS毫秒级) · 全球巨鲸追踪',
    defaultTab: 'copytrade',
    tabs: [
      { key: 'copytrade', label: '🦅 币安跟单', comp: CopyTradePage, alias: 'copytrade' },
      { key: 'eqnnews', label: '⚡ 极速快讯', comp: EqnNewsPage, alias: 'eqnnews' },
      { key: 'whales', label: '🚨 早期异动', comp: WhalePage, alias: 'whales' },
    ],
  },
  {
    key: 'growth',
    label: '复盘与成长',
    short: '复盘',
    icon: '📖',
    desc: '收盘定稿复盘 · 明日作战预案 · 实盘交易日志 · 超短知识库',
    defaultTab: 'review',
    tabs: [
      { key: 'review', label: '📖 收盘复盘', comp: ReviewPage, alias: 'review' },
      { key: 'tradelog', label: '📝 交易日志', comp: TradelogPage, alias: 'tradelog' },
      { key: 'knowledge', label: '🎓 超短知识库', comp: KnowledgePage, alias: 'knowledge' },
    ],
  },
];

// ---------- 旧 key → 新 page/tab（含历史顶层 key 兼容） ----------
export const ROUTE_ALIAS = {
  ...Object.fromEntries(
    PAGES.flatMap((p) => (p.tabs || []).filter((t) => t.alias).map((t) => [t.alias, { page: p.key, tab: t.key }])),
  ),
  signals: { page: 'picks', tab: 'scan' },
  daban: { page: 'battle', tab: 'ban' },
  leaders: { page: 'picks', tab: 'ztpool' },
};

export function resolveAlias(key) {
  if (!key) return null;
  if (PAGES.some((p) => p.key === key)) {
    const p = PAGES.find((x) => x.key === key);
    return { page: key, tab: p.defaultTab || p.tabs?.[0]?.key || 'main' };
  }
  return ROUTE_ALIAS[key] || null;
}

export function findPage(key) {
  if (!key) return null;
  const direct = PAGES.find((p) => p.key === key);
  if (direct) return direct;
  const aliased = ROUTE_ALIAS[key];
  return aliased ? PAGES.find((p) => p.key === aliased.page) || null : null;
}

export function findTab(pageKey, tabKey) {
  const p = PAGES.find((x) => x.key === pageKey);
  if (!p) {
    const aliased = ROUTE_ALIAS[pageKey];
    if (aliased) {
      const ap = PAGES.find((x) => x.key === aliased.page);
      return (ap?.tabs || []).find((t) => t.key === aliased.tab) || ap?.tabs?.[0] || null;
    }
    return null;
  }
  if (p.single) return null;
  return (p.tabs || []).find((t) => t.key === tabKey) || p.tabs?.[0] || null;
}

// Ctrl+K 全局搜索索引
export const SEARCH_INDEX = [
  ...PAGES.map((p) => ({ label: p.label, sub: p.desc, page: p.key, tab: p.defaultTab || 'main' })),
  ...PAGES.flatMap((p) => (p.tabs || []).map((t) => ({
    label: t.label.replace(/^[^\s]+\s/, ''), sub: `${p.label} · ${p.desc}`, page: p.key, tab: t.key,
  }))),
  ...CLASSIC_ITEMS.map((i) => ({
    label: i.label,
    sub: `完整菜单「${i.group}」`,
    page: ROUTE_ALIAS[i.key]?.page,
    tab: ROUTE_ALIAS[i.key]?.tab,
    alias: i.key,
  })),
];
