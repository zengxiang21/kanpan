# 开源同类项目调研 · ETF / 可转债 / 超短线看盘

> 2026-11-11 · 应对"调研下有没有已有的项目"。所有候选仓库均经 GitHub API 验证真实存在（star 为量级）。
> 结论先行：**数据层与个别指标算法有成熟项目可抄；"组合策略+看板"类（方向赛马、涨停→转债联动、竞价套利、尾盘八步法）市面上没有现成的，自研定位正确。**

## 一、ETF 实时监控 / 看板

| 项目 | 量级/技术 | 核心功能 | 对本系统的可借鉴点 |
|---|---|---|---|
| [LeekHub/leek-fund](https://github.com/LeekHub/leek-fund) | 3.8k★ · TS · VSCode 插件 | 股票/基金/ETF 实时行情、持仓盈亏、20s 轮询 | 新浪+东财**多源轮询与容错切换**（我们已有同思路：东财维护窗→新浪/磁盘缓存，可对照补漏） |
| [bryanzhang1024/etf-dashboard-auto](https://github.com/bryanzhang1024/etf-dashboard-auto) | 132★ · Python | A/港/美核心指数估值区间、回撤、股息率同屏 | 长线低估模块的**估值分位数/性价比算法**对照 |
| [HiThink-Tech/Financial-API](https://github.com/HiThink-Tech/Financial-API) | 4.1k★ · TS | 同花顺官方行情（含涨停、板块） | 可作新浪/东财之外**第三备用源** |

## 二、国家队 ETF 仓位追踪（同类最多，核心算法公开）

| 项目 | 量级/技术 | 亮点 |
|---|---|---|
| [OrangesHuang/Resonance](https://github.com/OrangesHuang/Resonance) | 204★ · Python | **五指标信号体系**：价格位置、份额流向、交易方向、成交额热度、融资杠杆 → 买卖强弱。最值得对照校验我们的 natflow 计算 |
| [kitaki-Ciallo/etf-national-tracker](https://github.com/kitaki-Ciallo/etf-national-tracker) | 94★ · Flask+ECharts | 汇金/社保持仓 ETF 份额变化 + 十大持有人动态看板 |
| [wwww1998/national-team-etf-flow](https://github.com/wwww1998/national-team-etf-flow) | 20★ · HTML | 23 只宽基 ETF 每日净买卖、按跟踪指数归集（我们已复刻其口径） |
| [Xiaoyuan-Liu/national-team-position](https://github.com/Xiaoyuan-Liu/national-team-position) | 73★ | 用上交所份额变化估计汇金持仓趋势 |

结论：份额变动→资金净流是公开套路，建议用 Resonance 的五指标打分**交叉校验**自家 M3 汇金仓位区间结论。

## 三、可转债

| 项目 | 量级 | 亮点 / 可借鉴 |
|---|---|---|
| [Rockyzsu/convertible_bond](https://github.com/Rockyzsu/convertible_bond) | 258★ | 双低排行、溢价率/价格中位数图 |
| [jackluson/convertible-bond-crawler](https://github.com/jackluson/convertible-bond-crawler) | 145★ | 集思录+宁稳网爬取；**价格×溢价率四象限**（债性/股性）分类算法；集思录字段映射（premium_rt/increase_rt） |
| [chenditc/investment_data](https://github.com/chenditc/investment_data) | 1.6k★ | DuckDB 转债量价数据库——做转债历史回测的现成底料 |

注意：开源转债项目几乎全做"**低息策略/双低轮动**"；「正股涨停→转债 T+0 追击」「竞价套利 Top3」**未见现成实现**，属自研合理区。全转债实时行情可直接用 `efinance` 的 `ef.bond.get_realtime_quotes()` 备选。

## 四、超短线 / 涨停板 / 竞价

| 项目 | 量级 | 亮点 / 可借鉴 |
|---|---|---|
| [simonlin1212/a-stock-data](https://github.com/simonlin1212/a-stock-data) | **11.7k★** · Python Skill 包 | 87 端点、34 数据源封装（打板、转债、ETF 份额、腾讯 K 线参数坑、逐笔成交），零鉴权。**数据源层降级策略速查表**，直接对照我们的降级链 |
| [baseredge/limit_up_watcher](https://github.com/baseredge/limit_up_watcher) | 8★ | 涨停买一排队**逐笔监控**（WebSocket，封单谁排谁撤）——封单撤单预警的进阶玩法 |
| [guoyaohua/limit-up-sniper](https://github.com/guoyaohua/limit-up-sniper) | 17★ | 首板系统，QMT/XTQuant 实盘接入 |
| [stock-programmer/limit-up-review](https://github.com/stock-programmer/limit-up-review) | 80★ | 涨停复盘 AI 分析 |

尾盘八步法、方向赛马、竞价套利均无现成项目。

## 五、ETF K 线批量获取（给"全部 ETF"加 K 线的备选弹药）

> 本系统现状：`/api/kline`（本地历史库+腾讯兜底）实测 510300/159915 均返回真数据，前端已在全部 ETF 榜内嵌 CandleChart，**无需引入以下库**；若未来要做"全市场 ETF 历史批量回填"，按此表选型：

| 库 | 关键 API | 说明 |
|---|---|---|
| efinance (4.2k★) | `ef.stock.get_quote_history('513050')` **支持代码列表批量** | 东财 push2his，无鉴权，**全量 K 线首选** |
| akshare (23.3k★) | `ak.fund_etf_spot_em()` 全市场快照；`ak.fund_etf_hist_em(symbol, period, adjust)` | 免费，高频会被临时封 IP，串行 + 0.3~1s sleep |
| adata (5.4k★) | `fund.market.get_market_etf()` 日/周/月 K；`get_market_etf_min()` 分时 | 同花顺/东财/新浪/腾讯/百度**多源自动切换**，思路可借鉴进 node 后端 |

另：早期搜索补充——网格交易方向有 [dajitui_etf]（Flask 网格分析）、KHunter、streametf（Streamlit 回测）等小项目，功能与我们不重叠（无网格需求，忽略）；学术侧"**A 股系统性隔夜负收益+日内正收益**"（北大/上财研报）已作为"高开不追、量比+板块确认"的策略依据内化到竞价情景判定。

## 六、结论与行动项

**可直接抄的（按优先级）：**
1. Resonance 五指标体系 → 交叉校验国家队仓位结论（低成本，只读对照）
2. a-stock-data 的数据源降级表 → 补我们降级链的盲区（尤其腾讯 K 线参数坑、逐笔成交）
3. efinance 批量 K 线 → 未来做全 ETF 历史回填时用

**无现成、继续自研：** 方向赛马选最强、正股涨停→转债 T+0 联动、竞价套利 Top3、尾盘八步法、涨停天梯双形态。整体自研定位正确，开源项目补数据层与指标算法即可。
