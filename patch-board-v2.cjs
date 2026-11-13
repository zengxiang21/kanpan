// 补丁：NatEtfBoard 顶部并入「国家队每日净买入」核心区（KPI + 累计曲线 + 指数联动简版）
const fs = require('fs');
let s = fs.readFileSync('web/src/components/NatEtfBoard.jsx', 'utf8');
if (s.includes('natflow')) { console.log('已并入'); process.exit(0); }

// 1) 数据源加 /api/natflow
s = s.replace("  const load = () => Promise.all([api('nationaletf'), api('natetfboard?days=800')]).then(([nat, flow]) => setData({ ...nat, flow }));",
  "  const load = () => Promise.all([api('nationaletf'), api('natetfboard?days=800'), api('natflow')]).then(([nat, flow, nf]) => setData({ ...nat, flow, nf }));");

// 2) 顶部插入国家队净买入区（在 ① 顶部结论条之前）
const anchor = '          {/* ① 顶部结论条 */}';
if (!s.includes(anchor)) throw new Error('结论条锚点丢失');
const natflow = `          {/* ⓪ 国家队每日净买入（份额差×收盘价，1266 交易日历史） */}
          {data.nf && (data.nf.daily || []).length > 0 && (() => {
            const daily = data.nf.daily;
            const t = data.nf.totals;
            const recent = daily.slice(-60);
            const max = Math.max(1, ...recent.map((d) => Math.abs(d.netYi)));
            const kpis = [
              ['最新交易日', t.latest, daily.at(-1)?.date],
              ['近一周(5日)', t.w1], ['近一月(21日)', t.m1],
              ['近半年(120日)', t.h1], ['近一年(242日)', t.y1], ['今年以来', t.ytd],
            ];
            const vcls = (n) => (n > 0 ? 'up' : n < 0 ? 'down' : 'muted');
            return (
              <div className="panel" style={{ marginBottom: 12, borderColor: 'var(--border)' }}>
                <h3>国家队每日净买入<span className="page-tag">份额差×收盘价 · {(daily.length || 0)} 个交易日</span></h3>
                <div className="cards" style={{ marginBottom: 8 }}>
                  {kpis.map(([k, v, d]) => (
                    <div className="card" key={k}>
                      <div className="k">{k}</div>
                      <div className={'v ' + vcls(v)} style={{ fontSize: 17 }}>{v > 0 ? '+' : ''}{v} 亿</div>
                      {d && <div className="note">{d.slice(4, 6)}/{d.slice(6, 8)}</div>}
                    </div>
                  ))}
                </div>
                <div className="natflow" style={{ height: 90 }}>
                  {recent.map((d) => (
                    <div key={d.date} className="natbar" title={d.date + ' · 净买入 ' + d.netYi + ' 亿'}>
                      <span className={'natbar-fill ' + (d.netYi >= 0 ? 'nb-red' : 'nb-green')} style={{ height: Math.max(2, Math.round((Math.abs(d.netYi) / max) * 48)) + '%', alignSelf: d.netYi >= 0 ? 'flex-end' : 'flex-start', background: d.netYi >= 0 ? 'rgba(248,81,73,.8)' : 'rgba(46,204,143,.8)' }} />
                    </div>
                  ))}
                </div>
                <div className="hint">柱=每日净买入（红正绿负）· 累计持仓金额曲线悬停见「累计持仓金额」面板 · 份额数据每日 20:00 更新（参考站口径）</div>
                {/* 累计持仓金额（亿元）迷你曲线 */}
                {(() => {
                  const cum = recent.map((d) => d.cumYi);
                  const min = Math.min(...cum), max = Math.max(...cum);
                  const rng = Math.max(1, max - min);
                  const pts = cum.map((c, i) => (i / Math.max(1, cum.length - 1)) * 100 + ',' + (100 - ((c - min) / rng) * 100)).join(' ');
                  return (
                    <svg viewBox="0 0 100 100" preserveAspectRatio="none" style={{ width: '100%', height: 54, background: 'var(--panel2)', borderRadius: 6, marginTop: 4 }}>
                      <polyline points={pts} fill="none" stroke="var(--accent)" strokeWidth="1.4" vectorEffect="non-scaling-stroke" />
                    </svg>
                  );
                })()}
                <div className="hint" style={{ marginTop: 2 }}>↑ 累计净买入（亿元）· 近 60 日</div>
                <details style={{ marginTop: 6 }}>
                  <summary style={{ cursor: 'pointer', fontSize: 12, color: 'var(--muted)' }}>按指数分组 · 最新日净买入（点击展开）</summary>
                  <table className="tbl compact" style={{ marginTop: 6 }}>
                    <tbody>
                      {Object.entries(daily.at(-1)?.byIdx || {}).map(([idx, v]) => (
                        <tr key={idx}><td>{idx}</td><td className={v >= 0 ? 'up' : 'down'}>{v > 0 ? '+' : ''}{v} 亿</td></tr>
                      ))}
                    </tbody>
                  </table>
                </details>
              </div>
            );
          })()}

` + anchor;
s = s.replace(anchor, natflow);
fs.writeFileSync('web/src/components/NatEtfBoard.jsx', s);
console.log('国家队净买入区已并入:', s.includes('国家队每日净买入'));
