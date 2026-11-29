// 页面外壳：紧凑工作区顶栏 + 一体化 TabBar。
// 消除了原先「PageShell 大标题 + 本页包含文字链 + TabBar + hint + 子组件二次大标题」五层叠床架屋的乱象。
export default function PageShell({ page, activeTab, onTab, onSearch, children }) {
  const tabs = page.tabs || [];
  const groups = [...new Set(tabs.map((t) => t.group || ''))];
  const active = tabs.find((t) => t.key === activeTab) || tabs[0];

  return (
    <div className="page-shell" data-page={page.key}>
      <div className="page-shell-bar">
        <div className="page-shell-title-wrap">
          <span className="page-shell-icon">{page.icon}</span>
          <b className="page-shell-name">{page.label}</b>
          <span className="page-shell-desc">{page.desc}</span>
        </div>
        <button className="mini search-trigger-btn" onClick={onSearch} title="全局搜索功能或页面 (Ctrl+K)">
          🔍 搜索 <kbd>Ctrl+K</kbd>
        </button>
      </div>

      {tabs.length > 1 && (
        <div className="tabbar">
          {groups.map((g) => (
            <div className="tabbar-group" key={g || '_'}>
              {g && <span className="tabbar-group-label">{g}</span>}
              {tabs.filter((t) => (t.group || '') === g).map((t) => (
                <button
                  key={t.key}
                  className={`tabbar-item ${active?.key === t.key ? 'active' : ''}`}
                  onClick={() => onTab(t.key)}
                >{t.label}</button>
              ))}
            </div>
          ))}
        </div>
      )}

      <div className="page-shell-body">{children}</div>
    </div>
  );
}
