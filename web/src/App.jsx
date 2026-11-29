import { Component, Suspense, useCallback, useEffect, useRef, useState } from 'react';

class PageErrorBoundary extends Component {
  constructor(props) { super(props); this.state = { err: null }; }
  static getDerivedStateFromError(err) { return { err }; }
  componentDidUpdate(prevProps) {
    if (prevProps.resetKey !== this.props.resetKey && this.state.err) this.setState({ err: null });
  }
  render() {
    if (this.state.err) {
      const msg = String(this.state.err?.message || this.state.err || '页面加载异常');
      const isChunk = /Loading chunk|Failed to fetch dynamically imported module|Importing a module script failed/i.test(msg);
      return (
        <div className="empty" style={{ padding: 24 }}>
          <div style={{ marginBottom: 8 }}>{isChunk ? '前端资源已更新，需刷新加载最新版本' : `页面加载出错：${msg}`}</div>
          <button type="button" className="mini active-mini" onClick={() => location.reload()}>↻ 刷新页面</button>
        </div>
      );
    }
    return this.props.children;
  }
}
import { connect } from './lib/stream.js';
import { fmtTime, PHASE_LABEL } from './lib/format.js';
import { CLOUD } from './lib/api.js';
import IndexStrip from './components/IndexStrip.jsx';
import AlertBell from './components/AlertBell.jsx';
import BanFloat from './components/BanFloat.jsx';
import StockDetail from './components/StockDetail.jsx';
import FutureDetail from './components/FutureDetail.jsx';
import PageShell from './components/PageShell.jsx';
import GlobalSearch from './components/GlobalSearch.jsx';
import {
  MENU_CLASSIC, CLASSIC_ITEMS, PAGES, findPage, findTab, resolveAlias,
} from './navigation.jsx';

// 本地时段判断（北京时间）：收盘后（15:00 后 / 周末）→ 复盘模式
function bjParts() {
  const now = new Date();
  const bj = new Date(now.getTime() + (now.getTimezoneOffset() + 480) * 60000);
  return { mins: bj.getHours() * 60 + bj.getMinutes(), dow: bj.getDay() };
}
function isPostClose() {
  const { mins, dow } = bjParts();
  return dow === 0 || dow === 6 || mins >= 15 * 60;
}

// 收盘后把「复盘与学习」组提到最前；精简模式同理把「复盘与成长」提到最前。
const MENU_ORDERED_CLASSIC = (() => {
  if (!isPostClose()) return MENU_CLASSIC;
  const review = MENU_CLASSIC.find((g) => g.group === '复盘与学习');
  return review ? [review, ...MENU_CLASSIC.filter((g) => g !== review)] : MENU_CLASSIC;
})();

const PAGES_ORDERED = (() => {
  if (!isPostClose()) return PAGES;
  const growth = PAGES.find((p) => p.key === 'growth');
  return growth ? [growth, ...PAGES.filter((p) => p !== growth)] : PAGES;
})();

// 9:25 后默认落在「今日作战」；盘前落在「盘前环境」；收盘后落在「收盘复盘」
function defaultRoute() {
  const { mins } = bjParts();
  if (isPostClose()) return { page: 'growth', tab: 'review' };
  if (mins >= 565 && mins < 900) return { page: 'battle', tab: 'main' };
  return { page: 'preopen', tab: 'env' };
}

const NAV_KEY = 'kanpan.navMode';
function initialNavMode() {
  try { return localStorage.getItem(NAV_KEY) === 'classic' ? 'classic' : 'compact'; } catch { return 'compact'; }
}

// URL hash 持久化：#/page/tab/anchor
// 构建指纹变化触发 location.reload() 时，hash 会保留，当前页/tab/锚点都能恢复。
function parseHash() {
  try {
    const raw = decodeURIComponent((location.hash || '').replace(/^#\/?/, ''));
    const [page, tab, anchor] = raw.split('/');
    return { page: page || null, tab: tab || null, anchor: anchor || null };
  } catch { return { page: null, tab: null, anchor: null }; }
}

export default function App() {
  // 新版本自动刷新：服务端每次重新构建前端，index.html 的 mtime（构建指纹）就会变。
  // 只在本地/Tailscale 模式生效；GitHub Pages 云端模式没有 /api，跳过。
  useEffect(() => {
    if (CLOUD) return;
    let initial = null;
    const check = async () => {
      try {
        const j = await (await fetch('/api/health')).json();
        if (initial === null) { initial = j.build ?? null; return; }
        if (j.build != null && initial != null && j.build !== initial) location.reload();
      } catch { /* 网络波动时忽略，下一轮再试 */ }
    };
    check();
    const t = setInterval(check, 30_000);
    return () => clearInterval(t);
  }, []);

  const [navMode, setNavMode] = useState(initialNavMode);
  const [route, setRoute] = useState(() => {
    const h = parseHash();
    if (h.page) {
      const p = PAGES.find((x) => x.key === h.page);
      if (p) return { page: p.key, tab: p.single ? 'main' : (h.tab || p.defaultTab), anchor: h.anchor };
      const a = resolveAlias(h.page);
      if (a) return { page: a.page, tab: a.tab, anchor: h.anchor };
    }
    return { ...defaultRoute(), anchor: h.anchor };
  });
  const [classicTab, setClassicTab] = useState(() => (isPostClose() ? 'review' : 'premarket'));
  const [searchOpen, setSearchOpen] = useState(false);
  const [tick, setTick] = useState(null);
  const [pools, setPools] = useState({ zt: [], zb: [], dt: [], prevZt: [] });
  const [updatedAt, setUpdatedAt] = useState(null);
  const [tradingDay, setTradingDay] = useState(null);
  const [live, setLive] = useState(false);
  const [dataError, setDataError] = useState(null);
  const [stock, setStock] = useState(null);
  // 详情页返回恢复滚动位置（2026-11-08）：打开详情前记录 window.scrollY，返回时列表重新挂载后恢复。
  // closeStock 是所有「退出详情」的统一出口（返回按钮/切页/切 tab），滚动恢复只在返回时触发
  const scrollBeforeDetail = useRef(0);
  const openStock = (code, name) => { scrollBeforeDetail.current = window.scrollY; setStock({ code, name: name || code }); };
  const closeStock = () => {
    setStock(null);
    // 等列表重新渲染（React 提交 + 数据已有缓存时一帧内完成），再恢复原滚动位置
    requestAnimationFrame(() => requestAnimationFrame(() => {
      window.scrollTo(0, scrollBeforeDetail.current || 0);
    }));
  };
  const [collapsed, setCollapsed] = useState(false);
  const [watch, setWatch] = useState([]);
  const [drawerOpen, setDrawerOpen] = useState(false);

  useEffect(() => { try { localStorage.setItem(NAV_KEY, navMode); } catch { /* 忽略 */ } }, [navMode]);

  // 状态 → hash（replaceState 不产生历史记录，也不触发 hashchange）
  useEffect(() => {
    if (navMode !== 'compact') return;
    const h = '#/' + [route.page, route.tab, route.anchor].filter(Boolean).map(encodeURIComponent).join('/');
    if (location.hash !== h) history.replaceState(null, '', h);
  }, [route, navMode]);

  // 手动改地址栏 / 浏览器前进后退时同步回来
  useEffect(() => {
    const onHash = () => {
      const h = parseHash();
      if (!h.page) return;
      const p = PAGES.find((x) => x.key === h.page);
      if (p) {
        setRoute({ page: p.key, tab: p.single ? 'main' : (h.tab || p.defaultTab), anchor: h.anchor });
        setNavMode('compact');
        return;
      }
      const a = resolveAlias(h.page);
      if (a) {
        setRoute({ page: a.page, tab: a.tab, anchor: h.anchor });
        setNavMode('compact');
      }
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  // Ctrl+K 全局搜索
  useEffect(() => {
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && String(e.key).toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen((v) => !v);
      }
      if (e.key === 'Escape') setSearchOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => connect(
    (msg) => {
      if (!msg || !msg.type) return;
      if (msg.type === 'tick') {
        setTick(msg.payload);
        setUpdatedAt(msg.payload?.updatedAt ?? null);
        if (msg.payload?.tradingDay) setTradingDay(msg.payload.tradingDay);
        setDataError(null);
      } else if (msg.type === 'pools') {
        setPools(msg.payload);
      } else if (msg.type === 'snapshot') {
        setTick(msg.tick);
        setPools(msg.pools || { zt: [], zb: [], dt: [], prevZt: [] });
        setUpdatedAt(msg.updatedAt ?? null);
        setTradingDay(msg.tradingDay ?? null);
        setDataError(null);
      } else if (msg.type === 'snapshot-error') {
        setDataError('行情快照加载失败（已重试 2 次），实时推送仍在尝试连接。');
      }
    },
    setLive
  ), []);

  const saveWatch = (next) => {
    setWatch(next);
    fetch('/api/user', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ watchlist: next }) }).catch(() => {});
  };

  const addWatch = (code, name) => {
    setWatch((prev) => {
      if (prev.some((x) => x.code === code)) return prev;
      const next = [...prev, { code, name }];
      fetch('/api/user', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ watchlist: next }) }).catch(() => {});
      return next;
    });
  };

  const removeWatch = (code) => {
    setWatch((prev) => {
      const next = prev.filter((x) => x.code !== code);
      fetch('/api/user', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ watchlist: next }) }).catch(() => {});
      return next;
    });
  };

  // 启动：服务端加载自选；服务端为空且本机 localStorage 有旧数据 → 迁移上传
  useEffect(() => {
    fetch('/api/user').then((r) => r.json()).then((u) => {
      if (Array.isArray(u.watchlist) && u.watchlist.length) {
        setWatch(u.watchlist);
      } else {
        try {
          const local = JSON.parse(localStorage.getItem('watchlist') || '[]');
          if (Array.isArray(local) && local.length) {
            setWatch(local);
            fetch('/api/user', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ watchlist: local }) }).catch(() => {});
          }
        } catch { /* 忽略 */ }
      }
    }).catch(() => {});
  }, []);

  // 菜单项用 item.badge 声明角标类型；此前按 item.key 判断，'ztpool' 永远匹配不上 'zt'。
  const badgeOf = (item) => (item?.badge === 'zt' ? (tick?.ztCount || null) : null);

  const gotoPage = (pageKey) => {
    const p = findPage(pageKey);
    if (!p) return;
    setRoute({ page: pageKey, tab: p.defaultTab || 'main', anchor: null });
    setStock(null);
    window.scrollTo(0, 0);
  };
  const gotoTab = (tabKey) => setRoute((r) => ({ ...r, tab: tabKey, anchor: null }));

  // 兼容所有既有 onOpenPage('xxx') 调用（ReviewPage / BanFloat / BattlePage …）
  const openPage = useCallback((key, anchor) => {
    setStock(null);
    if (navMode === 'classic') {
      if (CLASSIC_ITEMS.some((i) => i.key === key)) { setClassicTab(key); return; }
      const a = resolveAlias(key);
      const t = a ? findTab(a.page, a.tab) : null;
      if (t?.alias) setClassicTab(t.alias);
      return;
    }
    const a = resolveAlias(key);
    if (a) setRoute({ page: a.page, tab: a.tab, anchor: anchor || null });
    else if (findPage(key)) setRoute({ page: key, tab: findPage(key).defaultTab, anchor: anchor || null });
  }, [navMode]);

  const onSearchPick = (r) => {
    if (navMode === 'classic' && r.alias) { openPage(r.alias); return; }
    if (navMode === 'classic' && r.page) { openPage(r.page); return; }
    if (r.page) setRoute({ page: r.page, tab: r.tab || findPage(r.page)?.defaultTab || 'main', anchor: null });
  };

  let ActiveComp = null;
  let shellPage = null;
  if (navMode === 'classic') {
    ActiveComp = CLASSIC_ITEMS.find((i) => i.key === classicTab)?.comp;
  } else {
    const p = findPage(route.page) || PAGES[0];
    shellPage = p;
    ActiveComp = p.single ? p.comp : findTab(p.key, route.tab)?.comp;
  }
  const showStrip = navMode === 'classic' ? classicTab !== 'premarket' : route.page !== 'preopen';

  const pageProps = {
    tick, pools, onWatch: addWatch, watch, onRemove: removeWatch,
    onOpenStock: openStock, onOpenPage: openPage,
  };

  return (
    <div className={`shell ${collapsed ? 'collapsed' : ''}`}>
      <aside className="sidebar">
        <div className="brand">
          <span className="logo">K</span>
          {!collapsed && (
            <div>
              <div className="brand-name">短线看盘</div>
              <div className="brand-sub">超短 · 实时 · 免费</div>
            </div>
          )}
        </div>
        <nav className="menu">
          {navMode === 'classic' ? (
            MENU_ORDERED_CLASSIC.map((g) => (
              <div className="menu-group" key={g.group}>
                {!collapsed && <div className="menu-title">{g.group}</div>}
                {g.items.map((it) => {
                  const badge = badgeOf(it);
                  return (
                    <button
                      key={it.key}
                      className={`menu-item ${classicTab === it.key ? 'active' : ''}`}
                      title={it.label}
                      onClick={() => { setClassicTab(it.key); setStock(null); }}
                    >
                      <span className="menu-label">{it.label}</span>
                      {badge != null && !collapsed && <em>{badge}</em>}
                    </button>
                  );
                })}
              </div>
            ))
          ) : (
            <div className="menu-group">
              {!collapsed && <div className="menu-title">决策主线</div>}
              {PAGES_ORDERED.map((p) => (
                <button
                  key={p.key}
                  className={`menu-item ${route.page === p.key ? 'active' : ''}`}
                  title={p.desc}
                  onClick={() => gotoPage(p.key)}
                >
                  <span className="menu-label">{p.label}</span>
                </button>
              ))}
            </div>
          )}
        </nav>
        <div className="nav-mode">
          {!collapsed && <span className="nav-mode-label">视图</span>}
          <button className={navMode === 'compact' ? 'on' : ''} onClick={() => setNavMode('compact')} title="6 个决策任务入口">精简</button>
          <button className={navMode === 'classic' ? 'on' : ''} onClick={() => setNavMode('classic')} title="原 18 项完整菜单">完整</button>
        </div>
        <div className="sidebar-foot">
          {!collapsed && (
            <>
              <div className={`dot ${live ? 'on' : ''}`} />
              <span className="ts">{fmtTime(updatedAt)}</span>
              {tick && <span className="phase">{PHASE_LABEL[tick.phase] || tick.phase}</span>}
              {tradingDay && <span className="day">{tradingDay.slice(4, 6)}/{tradingDay.slice(6, 8)}</span>}
              {tick?.sourceFallback && <span className="fallback-badge" title="东财限频，已切新浪/腾讯备源">⚠备源</span>}
            </>
          )}
          <button className="collapse-btn" onClick={() => setCollapsed(!collapsed)}>{collapsed ? '»' : '«'}</button>
        </div>
      </aside>

      <main className="content">
        {dataError && <div className="data-error-bar">{dataError}</div>}
        {stock ? (
          // 国内期货(nf_*) / 外盘期货(hf_*) / 美股指数(us*) 分流到 FutureDetail
          /^(nf_|hf_|us)/i.test(String(stock.code))
            ? <FutureDetail code={stock.code} name={stock.name} onBack={closeStock} />
            : <StockDetail code={stock.code} name={stock.name} onBack={closeStock} onWatch={addWatch} onOpenStock={openStock} />
        ) : (
          <>
            {showStrip && <IndexStrip tick={tick} onOpenStock={openStock} onOpenPage={openPage} />}
            <PageErrorBoundary resetKey={`${navMode}:${classicTab}:${route.page}:${route.tab}`}>
              <Suspense fallback={<div className="empty" style={{ padding: 24 }}>页面加载中…</div>}>
                {navMode === 'compact' && shellPage ? (
                  <PageShell page={shellPage} activeTab={route.tab} onTab={gotoTab} onSearch={() => setSearchOpen(true)}>
                    {ActiveComp && <ActiveComp {...pageProps} />}
                  </PageShell>
                ) : (
                  ActiveComp && <ActiveComp {...pageProps} />
                )}
              </Suspense>
            </PageErrorBoundary>
          </>
        )}
      </main>
      {/* 手机端底部 TabBar：6 个一级入口固定底栏，不再靠顶栏横滑（桌面端 CSS 隐藏）。
          完整模式 18 项放不下 6 格 → 底栏变「☰ 全部功能」，点开抽屉选页，同样零横滑。 */}
      <nav className="mobile-tabbar" aria-label="页面导航">
        {navMode === 'compact' ? (
          PAGES_ORDERED.map((p) => (
            <button
              key={p.key}
              className={`mtab ${route.page === p.key ? 'active' : ''}`}
              onClick={() => { gotoPage(p.key); setDrawerOpen(false); }}
              title={p.desc}
            >
              <span className="mtab-icon">{p.icon}</span>
              <span className="mtab-label">{p.short || p.label}</span>
            </button>
          ))
        ) : (
          <button className="mtab mtab-wide" onClick={() => setDrawerOpen(true)}>
            <span className="mtab-icon">☰</span>
            <span className="mtab-label">全部功能（18 项）</span>
          </button>
        )}
      </nav>
      {/* 完整模式菜单抽屉：分组列出 18 项，竖排点选，替代顶栏 18 项横滑 */}
      {drawerOpen && (
        <div className="mobile-drawer-mask" onClick={() => setDrawerOpen(false)}>
          <div className="mobile-drawer" onClick={(e) => e.stopPropagation()}>
            <div className="mobile-drawer-head">
              <b>全部功能</b>
              <span className="muted">完整模式 · 18 项</span>
              <button className="mini" onClick={() => setDrawerOpen(false)}>关闭</button>
            </div>
            <div className="mobile-drawer-body">
              {MENU_ORDERED_CLASSIC.map((g) => (
                <div className="mobile-drawer-group" key={g.group}>
                  <div className="mobile-drawer-title">{g.group}</div>
                  <div className="mobile-drawer-items">
                    {g.items.map((it) => {
                      const badge = badgeOf(it);
                      return (
                        <button
                          key={it.key}
                          className={`mdraw-item ${classicTab === it.key ? 'active' : ''}`}
                          onClick={() => { setClassicTab(it.key); setStock(null); setDrawerOpen(false); }}
                        >
                          {it.label}
                          {badge != null && <em>{badge}</em>}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
      <AlertBell />
      <BanFloat onOpenPage={openPage} onOpenStock={openStock} />
      <GlobalSearch open={searchOpen} onClose={() => setSearchOpen(false)} onPick={onSearchPick} />
    </div>
  );
}
