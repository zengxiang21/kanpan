// 导航配置：精简模式 = 6 个决策任务入口；完整模式 = 原 18 项菜单原样保留。
// 设计约束（见《功能合并与信息架构优化方案》）：
//   1. 功能零删除 —— 18 个原组件每个都仍被引用，且可从新 IA 或「完整模式」到达；
//   2. 旧入口零失效 —— ROUTE_ALIAS 让 onOpenPage('xxx') / 书签 / 深链继续可用；
//   3. 接口零变化 —— 本文件只决定「谁在什么时候挂载」，不新增也不改动任何 /api 请求。

import PreMarket from './components/PreMarket.jsx';
import PlaybookPage from './components/PlaybookPage.jsx';
import AuctionPage from './components/AuctionPage.jsx';
import DabanPage from './components/DabanPage.jsx';
import EmotionPanel from './components/EmotionPanel.jsx';
import HeatmapPage from './components/HeatmapPage.jsx';
import SectorsPage from './components/SectorsPage.jsx';
import LiquidityPage from './components/LiquidityPage.jsx';
import Ranks from './components/Ranks.jsx';
import ZtPool from './components/ZtPool.jsx';
import LhbPage from './components/LhbPage.jsx';
import NatEtfBoard from './components/NatEtfBoard.jsx';
import YidongPage from './components/YidongPage.jsx';
import EtfOpsPage from './components/EtfOpsPage.jsx';
import TailPickPage from './components/TailPickPage.jsx';
import CovPage from './components/CovPage.jsx';
import LofPage from './components/LofPage.jsx';
import LeadersPage from './components/LeadersPage.jsx';
import BanPage from './components/BanPage.jsx';
import Watchlist from './components/Watchlist.jsx';
import AnomalyPage from './components/AnomalyPage.jsx';
import ScanPage from './components/ScanPage.jsx';
import ReviewPage from './components/ReviewPage.jsx';
import KnowledgePage from './components/KnowledgePage.jsx';
import BattlePage from './components/BattlePage.jsx';
import FutuPosPage from './components/FutuPosPage.jsx';

// ---------- 完整模式：原 18 项，一行未删 ----------
export const MENU_CLASSIC = [
  {
    group: '盘前',
    items: [
      { key: 'premarket', label: '盘前决策', comp: PreMarket },
      { key: 'etfops', label: 'ETF 作战', comp: EtfOpsPage },
      { key: 'playbook', label: '操作手册', comp: PlaybookPage },
      { key: 'auction', label: '竞价雷达', comp: AuctionPage },
{ key: 'daban', label: '盘中打板', comp: DabanPage },
    ],
  },
  {
    group: '盘中',
    items: [
      { key: 'ztpool', label: '涨停天梯', comp: ZtPool, badge: 'zt' },
      { key: 'heatmap', label: '大盘云图', comp: HeatmapPage },
      { key: 'sectors', label: '板块轮动', comp: SectorsPage },
      { key: 'liquidity', label: '杠杆与流动性', comp: LiquidityPage },
      { key: 'ranks', label: '市场扫描', comp: (p) => <Ranks {...p} />, badge: 'ranks' },
      { key: 'yidong', label: '异动提醒', comp: YidongPage },
      { key: 'tailpick', label: '尾盘选股', comp: TailPickPage },
      { key: 'ban', label: '打板监控', comp: BanPage },
      { key: 'covpick', label: '可转债追击', comp: CovPage },
      { key: 'lofmon', label: 'LOF 套利', comp: LofPage },
      { key: 'leaders', label: '龙头分层', comp: LeadersPage },
      { key: 'scan', label: '形态选股', comp: ScanPage },
      { key: 'reflow', label: '龙头回流', comp: (p) => <ScanPage {...p} section="reflow" /> },
      { key: 'watch', label: '自选盯盘', comp: Watchlist },
      { key: 'anomaly', label: '异动监控', comp: AnomalyPage },
    ],
  },
  {
    group: '复盘与学习',
    items: [
      { key: 'review', label: '收盘复盘', comp: ReviewPage },
      { key: 'futupos', label: '机构多空', comp: FutuPosPage },
      { key: 'knowledge', label: '超短知识库', comp: KnowledgePage },
    ],
  },
];

export const CLASSIC_ITEMS = MENU_CLASSIC.flatMap((g) => g.items.map((i) => ({ ...i, group: g.group })));

// ---------- 精简模式：6 个按决策任务分组的入口 ----------
// 每个原页面原样挂成一个 tab，组件内部一行未改；battle 是唯一新增页。
export const PAGES = [
  {
    key: 'battle',
    label: '今日作战',
    short: '作战',
    icon: '⚔',
    desc: '9:25 后唯一收口：今天打不打、打哪几只',
    single: true,
    comp: BattlePage,
    defaultTab: 'main',
  },
  {
    key: 'etfops',
    label: 'ETF作战',
    short: 'ETF战',
    icon: '🚀',
    desc: '强势方向→ETF · 大盘切T+0/T+1 · 分时VWAP时点 · 长线低估双确认',
    single: true,
    comp: EtfOpsPage,
    defaultTab: 'main',
  },
  {
    key: 'tailpick',
    label: '尾盘选股',
    short: '尾盘',
    icon: '⏰',
    desc: '尾盘选股 Top3 · 明日高开/涨停预案 · 存档回测胜率',
    single: true,
    comp: TailPickPage,
    defaultTab: 'main',
  },
  {
    key: 'lofmon',
    label: 'LOF套利',
    short: 'LOF',
    icon: '🧃',
    desc: 'LOF 溢价套利六关筛选 · 份额Δ领先信号 · T+2 回测胜率',
    single: true,
    comp: LofPage,
    defaultTab: 'main',
  },
  {
    key: 'preopen',
    label: '盘前与竞价',
    short: '盘前',
    icon: '🌅',
    desc: '昨日定了什么、隔夜变了没、竞价验证了吗',
    defaultTab: 'env',
    tabs: [
      { key: 'env', label: '盘前环境', comp: PreMarket, alias: 'premarket', hint: '今日作战卡 / 决策节点(9:15·9:25·10:00·10:30) / 情绪周期 / 隔夜外围全部区块' },
      { key: 'auction', label: '竞价雷达', comp: AuctionPage, alias: 'auction', hint: '竞价结论 / 四组战法 / 方向强弱 / 结果复盘' },
{ key: 'daban', label: '盘中打板', comp: DabanPage, alias: 'daban', hint: '结构闸候选池 / 半路L·G信号 / V5融合分 / 风控' },
      { key: 'plan', label: '昨日预案与推演', comp: PlaybookPage, alias: 'playbook', hint: '机会榜 / 竞价结论 / 首板优选 / 场景方案 / 大单监控 / 昨日复盘·明日应对' },
    ],
  },
  {
    key: 'natetf',
    label: '国家队ETF',
    short: '国队',
    icon: '🛡',
    desc: '国家队 ETF 资金看板 · 抄底逃顶信号',
    single: true,
    comp: NatEtfBoard,
    defaultTab: 'main',
  },
  {
    key: 'market',
    label: '市场全景',
    short: '全景',
    icon: '🌐',
    desc: '大环境支不支持',
    defaultTab: 'heatmap',
    tabs: [
      { key: 'heatmap', label: '云图', comp: HeatmapPage, alias: 'heatmap' },
      { key: 'sectors', label: '板块', comp: SectorsPage, alias: 'sectors' },
      { key: 'liquidity', label: '流动性', comp: LiquidityPage, alias: 'liquidity', hint: '含流动性指南子组件' },
    ],
  },
  {
    key: 'yidong',
    label: '异动提醒',
    short: '异动',
    icon: '⚠',
    desc: '严重异动 / 热门股偏离值 / 重点监控（参考同花顺异动提醒）',
    single: true,
    comp: YidongPage,
    defaultTab: 'main',
  },
  {
    key: 'picks',
    label: '选股与盯盘',
    short: '盯盘',
    icon: '📋',
    desc: '候选票在哪、拿着怎么样',
    defaultTab: 'ztpool',
    tabs: [
      { key: 'ztpool', label: '涨停天梯', comp: ZtPool, alias: 'ztpool', group: '候选' },
      { key: 'ranks', label: '候选榜', comp: (p) => <Ranks {...p} />, alias: 'ranks', group: '候选' },
      { key: 'lhb', label: '游资龙虎榜', comp: LhbPage, alias: 'lhb', group: '候选' },
      { key: 'leaders', label: '龙头分层', comp: LeadersPage, alias: 'leaders', group: '候选' },
      { key: 'ban', label: '打板监控', comp: BanPage, alias: 'ban', group: '候选' },
      { key: 'covpick', label: '可转债', comp: CovPage, alias: 'covpick', group: '候选' },
      { key: 'watch', label: '自选盯盘', comp: Watchlist, alias: 'watch', group: '盯盘' },
      { key: 'anomaly', label: '异动监控', comp: AnomalyPage, alias: 'anomaly', group: '盯盘' },
    ],
  },
  {
    key: 'signals',
    label: '形态与验证',
    short: '形态',
    icon: '🔍',
    desc: '非情绪票的观察池，不进 9:25 作战单',
    defaultTab: 'scan',
    tabs: [
      { key: 'scan', label: '形态扫描', comp: ScanPage, alias: 'scan' },
      { key: 'reflow', label: '龙头回流', comp: (p) => <ScanPage {...p} section="reflow" />, alias: 'reflow' },
    ],
  },
  {
    key: 'growth',
    label: '复盘与成长',
    short: '复盘',
    icon: '📖',
    desc: '昨天对不对、下次怎么改',
    defaultTab: 'review',
    tabs: [
      { key: 'review', label: '收盘复盘', comp: ReviewPage, alias: 'review' },
      { key: 'knowledge', label: '超短知识库', comp: KnowledgePage, alias: 'knowledge', hint: '内部 10 个子 tab 全部保留' },
    ],
  },
  {
    key: 'futupos',
    label: '机构多空',
    short: '多空',
    icon: '🏦',
    desc: '期指会员多空持仓 · 中信期货净空单日报口径',
    single: true,
    comp: FutuPosPage,
    defaultTab: 'main',
  },
];

// ---------- 旧 key → 新 page/tab ----------
export const ROUTE_ALIAS = Object.fromEntries(
  PAGES.flatMap((p) => (p.tabs || []).filter((t) => t.alias).map((t) => [t.alias, { page: p.key, tab: t.key }])),
);

export function resolveAlias(key) {
  if (!key) return null;
  if (PAGES.some((p) => p.key === key)) return { page: key, tab: PAGES.find((p) => p.key === key).defaultTab || 'main' };
  return ROUTE_ALIAS[key] || null;
}

export function findPage(key) {
  return PAGES.find((p) => p.key === key) || null;
}

export function findTab(pageKey, tabKey) {
  const p = findPage(pageKey);
  if (!p || p.single) return null;
  return (p.tabs || []).find((t) => t.key === tabKey) || p.tabs?.[0] || null;
}

// Ctrl+K 全局搜索的索引：新 tab 名 + 原菜单名（老用户肌肉记忆）
export const SEARCH_INDEX = [
  ...PAGES.map((p) => ({ label: p.label, sub: p.desc, page: p.key, tab: p.defaultTab || 'main' })),
  ...PAGES.flatMap((p) => (p.tabs || []).map((t) => ({
    label: t.label, sub: `${p.label} · ${t.hint || '原页面完整内容'}`, page: p.key, tab: t.key,
  }))),
  ...CLASSIC_ITEMS.map((i) => ({ label: i.label, sub: `原「${i.group}」菜单 · ${ROUTE_ALIAS[i.key] ? '已并入新入口' : ''}`, page: ROUTE_ALIAS[i.key]?.page, tab: ROUTE_ALIAS[i.key]?.tab, alias: i.key })),
];
