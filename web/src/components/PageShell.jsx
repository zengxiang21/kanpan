// 页面外壳：统一页头 + TabBar。
// 懒加载由 App 保证 —— 只挂载 activeTab 对应的组件，切走即卸载，
// 避免 6 个入口合并后同页并发十几个接口请求。
export default function PageShell({ page, activeTab, onTab, onSearch, children }) {
  const tabs = page.tabs || [];
  const groups = [...new Set(tabs.map((t) => t.group || ''))];
  const active = tabs.find((t) => t.key === activeTab) || tabs[0];

  return (
    <div className="page-shell" data-page={page.key}>
      <div className="page-shell-head">
        <div>
          <h2 className="page-title">
            {page.label}
            <span className="page-tag">{page.desc}</span>
          </h2>
          {tabs.length > 1 && (
            <div className="page-shell-summary">
              本页包含：
              {tabs.map((t, i) => (
                <span key={t.key}>
                  <button className="link-btn" onClick={() => onTab(t.key)}>{t.label}</button>{i < tabs.length - 1 ? ' · ' : ''}
                </span>
              ))}
            </div>
          )}
        </div>
        <button className="mini" onClick={onSearch} title="Ctrl+K">搜索功能 / 页面</button>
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

      {active?.hint && <div className="hint page-shell-hint">{active.hint}</div>}

      <div className="page-shell-body">{children}</div>
    </div>
  );
}
