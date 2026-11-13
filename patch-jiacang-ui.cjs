// 补丁：NatEtfBoard 加「加仓指数估算」+「每日份额变化」两面板（参考汪汪队跟踪器）
const fs = require('fs');
let s = fs.readFileSync('web/src/components/NatEtfBoard.jsx', 'utf8');
if (s.includes('加仓指数估算')) { console.log('已存在'); process.exit(0); }

// 1) 状态：范围切换（30/60/242 天）
s = s.replace("  const [showAllDaily, setShowAllDaily] = useState(false);",
  "  const [showAllDaily, setShowAllDaily] = useState(false);\n  const [jcRange, setJcRange] = useState(60);");

// 2) 在「国家队每日净买入」区之前插入加仓指数区（数据源 data.nf.jiacang）
const anchor = '          {/* ⓪ 国家队每日净买入（份额差×收盘价，1266 交易日历史） */}';
if (!s.includes(anchor)) throw new Error('锚点丢失');
const seg = `          {/* 加仓指数估算 + 每日份额变化（参考汪汪队ETF跟踪器，2026-11-07） */}
          {data.nf?.jiacang && (() => {
            const jc = data.nf.jiacang;
            const idxAll = jc.index || [];
            const deltaAll = jc.delta || [];
            const tail = (arr) => arr.slice(-jcRange);
            const idx = tail(idxAll);
            const deltas = tail(deltaAll).filter((d) => d.date >= (idx[0]?.date || ''));
            // 加仓指数折线（SVG）
            const vals = idx.map((x) => x.idx);
            const min = Math.min(...vals, 95), max = Math.max(...vals, 105);
            const rng = Math.max(1, max - min);
            const pts = vals.map((v, i) => ((i / Math.max(1, vals.length - 1)) * 100).toFixed(2) + ',' + (100 - ((v - min) / rng) * 100).toFixed(2)).join(' ');
            const latest = vals.at(-1);
            const verdict = latest >= 100 ? { t: '净加仓区间', c: 'up' } : { t: '净减仓区间', c: 'down' };
            // 份额变化柱：红=申购 绿=赎回
            const maxD = Math.max(1, ...deltas.map((d) => Math.abs(d.deltaYi)));
            return (
              <>
                <div className="panel" style={{ marginBottom: 10 }}>
                  <h3>加仓指数估算<span className="page-tag">首日=100 · 高于100=净加仓</span></h3>
                  <div style={{ display: 'flex', gap: 6, marginBottom: 6 }}>
                    {[['近3月', 60], ['近6月', 120], ['近1年', 242]].map(([lbl, n]) => (
                      <button key={n} className={'mini ' + (jcRange === n ? 'active-mini' : '')} onClick={() => setJcRange(n)}>{lbl}</button>
                    ))}
                    <span className="flex-sp" />
                    <span style={{ fontSize: 13, fontWeight: 700 }} className={verdict.c}>当前 {latest} · {verdict.t}</span>
                  </div>
                  <svg viewBox="0 0 100 100" preserveAspectRatio="none" style={{ width: '100%', height: 150, background: 'var(--panel2)', borderRadius: 6 }}>
                    <line x1="0" y1={(100 - ((100 - min) / rng) * 100).toFixed(2)} x2="100" y2={(100 - ((100 - min) / rng) * 100).toFixed(2)} stroke="var(--muted)" strokeDasharray="2 2" strokeWidth="0.5" vectorEffect="non-scaling-stroke" />
                    <polyline points={pts} fill="none" stroke="var(--accent)" strokeWidth="1.6" vectorEffect="non-scaling-stroke" />
                  </svg>
                  <div className="hint">
                    <b>估算方法：</b>加仓指数 = 100 × 当日池内总份额 ÷ 区间首日总份额（{jc.dates[0]?.slice(0, 4)}-{jc.dates[0]?.slice(4, 6)}-{jc.dates[0]?.slice(6, 8)} 起共 {idxAll.length} 个交易日，基期 {jc.baseTotalYi} 亿份）。
                    高于 100 = 这段区间估算净加仓，低于 100 = 净减仓。<b>不等于真实持仓比例</b>（定期报告已停止披露前十大持有人，期初不可验证），故用指数刻画变化方向与幅度。
                    份额源未日更的交易日按前值顺延。此为近似推算，非官方披露数据。
                  </div>
                </div>
                <div className="panel" style={{ marginBottom: 10 }}>
                  <h3>汪汪队每日份额变化估算<span className="page-tag">亿份 · 正=净申购 红 / 负=净赎回 绿</span></h3>
                  <div className="natflow" style={{ height: 100 }}>
                    {deltas.map((d) => (
                      <div key={d.date} className="natbar" title={d.date + ' · 净申赎 ' + d.deltaYi + ' 亿份'}>
                        <span className="natbar-fill" style={{ height: Math.max(2, Math.round((Math.abs(d.deltaYi) / maxD) * 46)) + '%', alignSelf: d.deltaYi >= 0 ? 'flex-end' : 'flex-start', background: d.deltaYi >= 0 ? 'rgba(248,81,73,.8)' : 'rgba(46,204,143,.8)' }} />
                      </div>
                    ))}
                  </div>
                  <div className="hint">单位亿份 · 正数计申购（红柱向上）负数计赎回（绿柱向下）；实际也可能来自其他机构或个人投资者，均为近似推算。</div>
                </div>
              </>
            );
          })()}

` + anchor;
s = s.replace(anchor, seg);
fs.writeFileSync('web/src/components/NatEtfBoard.jsx', s);
console.log('加仓指数+份额变化面板已加:', s.includes('加仓指数估算') && s.includes('汪汪队每日份额变化'));
