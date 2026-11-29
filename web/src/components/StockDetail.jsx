// 个股详情：紧凑行情头 + 顶部K线/分时主图 + 分组标签页（筹码多空 / 资金技术 / 排雷异动 / 板块对比）
import { useEffect, useState } from 'react';
import { fmtPrice, fmtPct, pctCls, fmtAmount, fmtCap } from '../lib/format.js';
import MinuteChart from './MinuteChart.jsx';
import CandleChart from './CandleChart.jsx';
import TechPanel from './TechPanel.jsx';
import { useRiskMap, riskOf, RiskBubble } from '../lib/risk.jsx';

export default function StockDetail({ code, name, onBack, onWatch, onOpenStock }) {
  const [q, setQ] = useState(null);
  const [peers, setPeers] = useState(null);
  const [yd, setYd] = useState(null);
  const [geneData, setGeneData] = useState(null);
  const [ff, setFf] = useState(null);
  const [chartTab, setChartTab] = useState('kline');   // 默认展示日K，一键切分时
  const [infoTab, setInfoTab] = useState('gene');      // gene | flow | risk | peers
  const riskMap = useRiskMap();
  const rk = riskOf(riskMap, code);

  useEffect(() => {
    setPeers(null);
    setGeneData(null);
    fetch('/api/peers?code=' + code).then((r) => r.json()).then((d) => !d.error && setPeers(d)).catch(() => {});
    fetch('/api/stockgene?code=' + code).then((r) => r.json()).then((d) => d && d.ok && setGeneData(d)).catch(() => {});
  }, [code]);

  useEffect(() => {
    setYd(null);
    const load = () => fetch('/api/yidong/stock?code=' + code).then((r) => r.json()).then((d) => !d.error && setYd(d)).catch(() => {});
    load();
    const t = setInterval(load, 30_000);
    return () => clearInterval(t);
  }, [code]);

  useEffect(() => {
    setFf(null);
    const load = () => fetch('/api/fflow?code=' + code + '&days=10').then((r) => r.json()).then((d) => !d.error && setFf(d)).catch(() => {});
    load();
    const t = setInterval(load, 60_000);
    return () => clearInterval(t);
  }, [code]);

  useEffect(() => {
    let stop = false;
    setQ(null);
    const load = async () => {
      try {
        const rows = await (await fetch('/api/quotes?codes=' + code)).json();
        if (!stop && Array.isArray(rows) && rows[0]) setQ(rows[0]);
      } catch { /* 下轮重试 */ }
    };
    load();
    const t = setInterval(load, 3000);
    return () => { stop = true; clearInterval(t); };
  }, [code]);

  const yi = (v) => (v != null && Number.isFinite(+v) ? (v >= 0 ? '+' : '') + (v / 1e8).toFixed(2) + '亿' : '—');
  const yiPlain = (v) => (v != null && Number.isFinite(+v) ? (v / 1e8).toFixed(2) + '亿' : '—');
  const ffMax = ff?.rows?.length ? Math.max(...ff.rows.map((r) => Math.abs(r.main)), 1) : 1;

  const hasRiskItems = !!(rk && rk.items.length > 0);
  const hasYd = !!(yd && (yd.dev10 != null || yd.dev30 != null || yd.monitor));
  const ydDanger = !!(yd && (yd.monitor || (yd.trigGain != null && yd.trigGain <= 15)));
  const riskBadgeCount = (rk?.items?.length || 0) + (ydDanger ? 1 : 0);
  const riskIsDanger = !!(rk?.bad || ydDanger);

  const bullText = Array.isArray(geneData?.bullCase) ? geneData.bullCase.join('；') : (geneData?.bullCase || '');
  const bearText = Array.isArray(geneData?.bearCase) ? geneData.bearCase.join('；') : (geneData?.bearCase || '');
  const industry = q?.industry || peers?.industry || null;

  return (
    <div className="page sd-page">
      {/* 1. 紧凑行情顶栏：股票名 + 价格 + 8 项核心行情一屏压缩 */}
      <div className="sd-hero">
        <div className="sd-top">
          <button className="mini" onClick={onBack}>← 返回</button>
          <div className="sd-title-wrap">
            <strong className="sd-name">{q?.name || name || code}</strong>
            <span className="sd-code">{code}</span>
            {industry && <span className="sd-ind">{industry}</span>}
            {q?.suspended && <em className="lb lb-warn" title="今日停牌，价格为昨收">停牌</em>}
            {rk && <RiskBubble code={code} riskMap={riskMap} />}
          </div>
          <span className="flex-sp" />
          <button className="mini" onClick={() => onWatch(code, q?.name || name || code)}>+自选</button>
        </div>

        {q && (
          <div className="sd-quote-bar">
            <div className="sd-price-block">
              <div className={`sd-price ${pctCls(q.pct)}`}>{fmtPrice(q.price)}</div>
              <div className={`sd-chg ${pctCls(q.pct)}`}>
                <span>{q.change != null ? (q.change > 0 ? '+' : '') + Number(q.change).toFixed(2) : ''}</span>
                <span>{fmtPct(q.pct)}</span>
              </div>
            </div>
            <div className="sd-metrics">
              <div><span>最高</span><b className="up">{fmtPrice(q.high)}</b></div>
              <div><span>最低</span><b className="down">{fmtPrice(q.low)}</b></div>
              <div><span>昨收</span><b>{fmtPrice(q.prevClose)}</b></div>
              <div><span>均价</span><b>{fmtPrice(q.vwap)}</b></div>
              <div><span>换手</span><b>{q.turnover != null ? q.turnover.toFixed(2) + '%' : '—'}</b></div>
              <div><span>量比</span><b>{q.volRatio ?? '—'}</b></div>
              <div><span>成交额</span><b>{fmtAmount(q.amount)}</b></div>
              <div><span>流通值</span><b>{fmtCap(q.floatCap)}</b></div>
            </div>
          </div>
        )}

        {/* 速览结论条：只放最核心的 1 行信号胶囊，点击直达对应下方标签 */}
        {(hasRiskItems || ydDanger || geneData?.cyq || ff?.today) && (
          <div className="sd-chips">
            {hasRiskItems && (
              <button
                type="button"
                className={`sd-chip ${rk.bad ? 'sd-chip-bad' : 'sd-chip-good'}`}
                onClick={() => setInfoTab('risk')}
              >
                {rk.bad ? (rk.worst >= 2 ? '⛔ 重雷' : '⚠ 轻雷') : '✨ 利好'} · {rk.items.length}条
              </button>
            )}
            {yd?.monitor && (
              <button type="button" className="sd-chip sd-chip-bad" onClick={() => setInfoTab('risk')}>
                ⛔ 监管期至 {String(yd.monitor.end || '').slice(5)}
              </button>
            )}
            {!yd?.monitor && yd?.trigGain != null && yd.trigGain <= 15 && (
              <button type="button" className="sd-chip sd-chip-warn" onClick={() => setInfoTab('risk')}>
                ⚠ 距异动再涨{yd.trigGain}%
              </button>
            )}
            {geneData?.cyq && (
              <button type="button" className="sd-chip" onClick={() => setInfoTab('gene')}>
                🧬 获利盘 <b className={geneData.cyq.winnerPct >= 85 ? 'up' : geneData.cyq.winnerPct <= 35 ? 'down' : ''}>{geneData.cyq.winnerPct}%</b>
              </button>
            )}
            {ff?.today && (
              <button type="button" className="sd-chip" onClick={() => setInfoTab('flow')}>
                💰 主力 <b className={ff.today.main >= 0 ? 'up' : 'down'}>{yi(ff.today.main)}</b>
              </button>
            )}
          </div>
        )}
      </div>

      {/* 2. 主图表置顶：首屏直接看日K / 分时 */}
      <div className="panel sd-chart-panel">
        <div className="sd-chart-head">
          <div className="sd-seg">
            <button
              type="button"
              className={`sd-seg-btn ${chartTab === 'kline' ? 'active' : ''}`}
              onClick={() => setChartTab('kline')}
            >
              日K
            </button>
            <button
              type="button"
              className={`sd-seg-btn ${chartTab === 'minute' ? 'active' : ''}`}
              onClick={() => setChartTab('minute')}
            >
              分时
            </button>
          </div>
          <span className="muted" style={{ fontSize: 11 }}>
            {chartTab === 'kline' ? '前复权 · 长按/移动看详情' : '15秒自动刷新'}
          </span>
        </div>
        {chartTab === 'kline'
          ? <CandleChart code={code} name={q?.name || name} />
          : <MinuteChart code={code} name={q?.name || name} />}
      </div>

      {/* 3. 下方信息收拢为 4 个清爽标签页，按需切换，告别长瀑布 */}
      <div className="sub-nav-bar sd-info-tabs">
        <button
          type="button"
          className={`sub-nav-btn ${infoTab === 'gene' ? 'active' : ''}`}
          onClick={() => setInfoTab('gene')}
        >
          🧬 筹码与多空
        </button>
        <button
          type="button"
          className={`sub-nav-btn ${infoTab === 'flow' ? 'active' : ''}`}
          onClick={() => setInfoTab('flow')}
        >
          💰 资金与技术
          {ff?.today && (
            <span className={`sd-tab-badge ${ff.today.main >= 0 ? 'up' : 'down'}`}>
              {yi(ff.today.main)}
            </span>
          )}
        </button>
        <button
          type="button"
          className={`sub-nav-btn ${infoTab === 'risk' ? 'active' : ''}`}
          onClick={() => setInfoTab('risk')}
        >
          🧨 排雷与异动
          {riskBadgeCount > 0 && (
            <span className={`sd-tab-badge ${riskIsDanger ? 'is-danger' : 'is-good'}`}>
              {riskBadgeCount}
            </span>
          )}
        </button>
        <button
          type="button"
          className={`sub-nav-btn ${infoTab === 'peers' ? 'active' : ''}`}
          onClick={() => setInfoTab('peers')}
        >
          📊 板块对比
          {peers?.rank != null && (
            <span className="sd-tab-badge">
              {peers.rank}/{peers.total}
            </span>
          )}
        </button>
      </div>

      {/* Tab 1: 筹码与多空 */}
      {infoTab === 'gene' && (
        <div className="panel">
          <h3>🧬 筹码分布(CYQ) × 股性记忆<span className="page-tag">120日筹码 · 160日涨停统计</span></h3>
          {geneData && (geneData.cyq || geneData.gene) ? (
            <>
              <div className="cards sd-compact-cards">
                {geneData.cyq && (
                  <>
                    <div className="card">
                      <div className="k">获利盘 (CYQ)</div>
                      <div className={`v ${geneData.cyq.winnerPct >= 85 ? 'up' : geneData.cyq.winnerPct <= 35 ? 'down' : ''}`}>
                        {geneData.cyq.winnerPct}%
                      </div>
                      <div className="note">{geneData.cyq.chipLabel} · 套牢 {geneData.cyq.overheadTrapPct}%</div>
                    </div>
                    <div className="card">
                      <div className="k">平均成本 / 集中度</div>
                      <div className="v small-v">{fmtPrice(geneData.cyq.avgCost)} <small className="muted">({geneData.cyq.concentration90}%)</small></div>
                      <div className="note">90%区间 {geneData.cyq.cost90Low} ~ {geneData.cyq.cost90High}</div>
                    </div>
                  </>
                )}
                {geneData.gene && (
                  <>
                    <div className="card">
                      <div className="k">160日封板率</div>
                      <div className={`v ${geneData.gene.sealSuccessRate >= 75 ? 'up' : geneData.gene.sealSuccessRate != null && geneData.gene.sealSuccessRate < 55 ? 'down' : ''}`}>
                        {geneData.gene.sealSuccessRate != null ? `${geneData.gene.sealSuccessRate}%` : '无触板'}
                      </div>
                      <div className="note">封{geneData.gene.sealCount}/触{geneData.gene.touchCount} · 炸{geneData.gene.zhaCountHist}</div>
                    </div>
                    <div className="card">
                      <div className="k">涨停次日均溢价</div>
                      <div className={`v ${geneData.gene.avgNextOpenPremium > 0 ? 'up' : geneData.gene.avgNextOpenPremium < 0 ? 'down' : ''}`}>
                        {geneData.gene.avgNextOpenPremium != null ? `${geneData.gene.avgNextOpenPremium > 0 ? '+' : ''}${geneData.gene.avgNextOpenPremium}%` : '—'}
                      </div>
                      <div className="note">次日冲高均值 {geneData.gene.avgNextHighPremium != null ? `+${geneData.gene.avgNextHighPremium}%` : '—'}</div>
                    </div>
                  </>
                )}
              </div>
              {(bullText || bearText) && (
                <div className="sd-bullbear">
                  {bullText && (
                    <div><b className="up">🟢 多头逻辑：</b>{bullText}</div>
                  )}
                  {bearText && (
                    <div><b className="down">🔴 空头排雷官：</b>{bearText}</div>
                  )}
                </div>
              )}
            </>
          ) : (
            <div className="empty">{geneData ? '暂无筹码与历史涨停样本' : '加载筹码与股性数据中…'}</div>
          )}
        </div>
      )}

      {/* Tab 2: 资金与技术 */}
      {infoTab === 'flow' && (
        <>
          <div className="panel" style={{ marginBottom: 12 }}>
            <h3>💰 主力资金流<span className="page-tag">近 10 日 · 超大单+大单</span></h3>
            {ff && ff.rows && ff.rows.length > 0 ? (
              <>
                <div className="cards sd-compact-cards">
                  <div className="card">
                    <div className="k">今日主力净额</div>
                    <div className={'v ' + (ff.today && ff.today.main >= 0 ? 'up' : 'down')}>{yiPlain(ff.today?.main)}</div>
                    <div className="note">超大单 {yiPlain(ff.today?.super)} · 大单 {yiPlain(ff.today?.big)}</div>
                  </div>
                  <div className="card">
                    <div className="k">5 日主力合计</div>
                    <div className={'v ' + (ff.sum5Main >= 0 ? 'up' : 'down')}>{yiPlain(ff.sum5Main)}</div>
                    <div className="note">持续流入=接筹，流出=派发</div>
                  </div>
                  {ff.margin && ff.margin.rzyeYi != null && (
                    <div className="card">
                      <div className="k">融资余额</div>
                      <div className="v">{ff.margin.rzyeYi} 亿</div>
                      <div className="note">
                        今日 <span className={ff.margin.todayNet >= 0 ? 'up' : 'down'}>{yiPlain(ff.margin.todayNet)}</span> · 5日 <span className={ff.margin.net5 >= 0 ? 'up' : 'down'}>{yiPlain(ff.margin.net5)}</span>
                      </div>
                    </div>
                  )}
                </div>
                <div style={{ padding: '4px 0' }}>
                  {ff.rows.slice(-10).map((r) => (
                    <div key={r.date} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 11, marginBottom: 3 }}>
                      <span className="muted" style={{ width: 42 }}>{r.date.slice(5)}</span>
                      <div style={{ flex: 1, height: 8, background: 'var(--panel2)', borderRadius: 3, position: 'relative' }}>
                        <div style={{ position: 'absolute', left: '50%', height: '100%', width: (Math.abs(r.main) / ffMax * 50) + '%', background: r.main >= 0 ? '#ff5252aa' : '#2ecc8faa', borderRadius: 2, transform: r.main >= 0 ? 'none' : 'translateX(-100%)' }} />
                      </div>
                      <span className={r.main >= 0 ? 'up' : 'down'} style={{ width: 58, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{yiPlain(r.main)}</span>
                    </div>
                  ))}
                </div>
              </>
            ) : (
              <div className="empty">{ff ? '暂无主力资金流数据' : '资金流加载中…'}</div>
            )}
          </div>

          <TechPanel code={code} />
        </>
      )}

      {/* Tab 3: 排雷与异动 */}
      {infoTab === 'risk' && (
        <>
          {!hasRiskItems && !hasYd && (
            <div className="panel">
              <div className="empty" style={{ color: 'var(--up)' }}>✅ 暂无解禁/减持/大宗重雷，也未逼近异动监管线</div>
            </div>
          )}

          {hasRiskItems && (
            <div className="panel" style={{ marginBottom: 12, borderColor: rk.bad ? 'rgba(248,81,73,.5)' : 'var(--up)' }}>
              <h3>
                🧨 雷/利好标注
                <span className="page-tag">
                  {rk.bad ? (rk.worst >= 2 ? '⛔ 重雷' : '⚠ 轻雷') : '✨ 利好'} · 共 {rk.items.length} 条
                </span>
              </h3>
              <table className="tbl compact">
                <tbody>
                  {rk.items.map((x, i) => (
                    <tr key={i}>
                      <td className="muted" style={{ width: 44 }}>{String(x.date).slice(5)}</td>
                      <td className="name" style={{ width: 92 }}>
                        <span className={x.dir === 'bad' ? 'down bold' : 'up bold'}>{x.dir === 'bad' ? '🔴' : '🟢'} {x.kind}</span>
                        {x.sev >= 2 && <em className="yd-badge yd-severe" style={{ marginLeft: 4, fontSize: 9 }}>重</em>}
                      </td>
                      <td style={{ fontSize: 11 }}>{x.detail}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="hint" style={{ fontSize: 10, marginTop: 6 }}>
                解禁/业绩/增减持/折价大宗/融资重仓，以东财披露为准。
              </div>
            </div>
          )}

          {hasYd && (
            <div className="panel" style={{ borderColor: ydDanger ? 'rgba(248,81,73,.5)' : 'var(--border)' }}>
              <h3>⚠ 异动空间<span className="page-tag">10日+100% / 30日+200%</span></h3>
              <div className="cards sd-compact-cards">
                <div className="card">
                  <div className="k">距触发涨幅</div>
                  <div className="v" style={{ fontSize: 18, color: yd.trigGain != null && yd.trigGain <= 8 ? 'var(--down)' : yd.trigGain != null && yd.trigGain <= 15 ? '#f0883e' : undefined }}>
                    {yd.trigGain != null ? `再涨${yd.trigGain}%` : yd.triggered ? '已触发' : '安全'}
                  </div>
                  <div className="note">{yd.trigRule || '未逼近规则线'}</div>
                </div>
                <div className="card">
                  <div className="k">触发价</div>
                  <div className="v" style={{ fontSize: 18 }}>{yd.trigPrice ?? '—'}</div>
                  <div className="note">现价 {fmtPrice(q?.price)}</div>
                </div>
                <div className="card">
                  <div className="k">10日 / 30日累计</div>
                  <div className="v small-v">{yd.dev10 != null ? yd.dev10 + '%' : '—'} / {yd.dev30 != null ? yd.dev30 + '%' : '—'}</div>
                  <div className="note">≥100% / ≥200% 严重异动</div>
                </div>
              </div>
              {yd.monitor && (
                <div className="hint" style={{ borderLeft: '3px solid var(--down)', paddingLeft: 8 }}>
                  ⛔ 监管期：{yd.monitor.start} → {yd.monitor.end}{yd.monitor.manual ? '（交易所公告）' : '（自算）'}{yd.monitor.note ? ' · ' + yd.monitor.note : ''}
                </div>
              )}
            </div>
          )}
        </>
      )}

      {/* Tab 4: 板块对比 */}
      {infoTab === 'peers' && (
        <div className="panel">
          {peers ? (
            <>
              <h3>
                📊 板块内对比 · {peers.industry}
                <span className="page-tag">第 {peers.rank}/{peers.total} 名 · 涨停 {peers.limitUps} 家</span>
              </h3>
              {peers.evaluation?.length > 0 && (
                <div className="plan-note">{peers.evaluation.map((x, i) => <div key={i}>{i === 0 ? '' : '· '}{x}</div>)}</div>
              )}
              <table className="tbl compact">
                <thead><tr><th>排名</th><th>名称</th><th>涨幅</th><th>连板</th><th>首封/封单</th></tr></thead>
                <tbody>
                  {peers.top.map((t, idx) => (
                    <tr
                      key={t.code}
                      className={`${t.isMe ? 'row-up' : 'clickable'}`}
                      onClick={() => {
                        if (!t.isMe && onOpenStock) {
                          onOpenStock(t.code, t.name);
                          window.scrollTo(0, 0);
                        }
                      }}
                    >
                      <td className="muted">{idx + 1}</td>
                      <td className="name">
                        <span className={t.isMe ? '' : 'name-link'}>{t.name}</span>
                        <small>{t.code}</small>
                        {t.isMe && <b> ←本票</b>}
                      </td>
                      <td className={t.pct > 0 ? 'up' : t.pct < 0 ? 'down' : ''}>{fmtPct(t.pct)}</td>
                      <td>{t.lianban ? t.lianban + '板' : '-'}</td>
                      <td>{t.firstSeal ? t.firstSeal.slice(0, 5) + '/' + Math.round((t.sealFund || 0) / 1e8 * 100) / 100 + '亿' : '-'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="hint" style={{ marginTop: 6 }}>只做板块前 2 名；排名第 3 以后的跟风票溢价最差</div>
            </>
          ) : (
            <div className="empty">板块对比数据加载中…</div>
          )}
        </div>
      )}
    </div>
  );
}
