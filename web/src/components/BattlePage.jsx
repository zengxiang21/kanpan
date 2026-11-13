// 今日作战：T-1 定稿复盘 → T 日 9:25 竞价 → 情绪票作战单的唯一收口页。
// 第 2 批：接入后端不可变 BattleCard。定稿前是随行情刷新的推演；定稿后整页只读锁死快照，
// 并把定稿票写入信号档案，次日用本地日线库回填收益，回答「选的票到底赚没赚」。
// 约束：freeze（空仓观望）时候选票只进观察池，不显示仓位/止损等买入指令。
import { useCallback, useEffect, useState } from 'react';
import { api, postApi } from '../lib/api.js';
import { fmtTime, fmtInt } from '../lib/format.js';

// 后端 emotiontype.js 是唯一口径；这里仅作为旧数据/云端快照的兜底推断。
function emotionTypeOf(c) {
  if (c?.emotionType) return c.emotionType;
  const s = (c?.sources || []).join(' ');
  const reasons = (c?.reasons || []).join(' ');
  if (/弱转强|反包|回封/.test(s + reasons)) return '弱转强';
  if (/回流|断板/.test(s + reasons)) return '断板回流';
  if (/一进二/.test(s + reasons)) return '一进二';
  if ((c?.lianban || 0) >= 2 || /连板|晋级/.test(s)) return '连板晋级';
  if (/首板/.test(s)) return '新方向首板';
  if (/竞价/.test(s)) return '竞价强票';
  return '主线跟风';
}

const LEVEL_TEXT = { freeze: '空仓观望', cool: '只看低吸', warm: '轻仓试错', hot: '重仓出击' };

export default function BattlePage({ tick, onWatch, onOpenStock, onOpenPage }) {
  const [pb, setPb] = useState(null);
  const [opp, setOpp] = useState(null);
  const [plan, setPlan] = useState(null);
  const [bc, setBc] = useState(null);
  const [sig, setSig] = useState(null);
  const [err, setErr] = useState(null);
  const [loading, setLoading] = useState(true);
  const [freezing, setFreezing] = useState(false);
  const [freezeMsg, setFreezeMsg] = useState(null);
  const [allowForce, setAllowForce] = useState(false);

  const load = useCallback(async () => {
    try {
      const [a, b, c, d, e] = await Promise.all([
        api('playbook').catch(() => null),
        api('opportunity').catch(() => null),
        api('plan').catch(() => null),
        api('battlecard').catch(() => null),
        api('signals/stats').catch(() => null),
      ]);
      setPb(a || null);
      setOpp(b || null);
      setPlan(Array.isArray(c) ? { plans: [] } : (c || null));
      setBc(d || null);
      setSig(e || null);
      setErr(null);
    } catch (e) {
      setErr(e.message || '数据加载失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    const t = setInterval(load, 60_000);
    return () => clearInterval(t);
  }, [load]);

  const doFreeze = async (force = false) => {
    setFreezing(true);
    setFreezeMsg(null);
    try {
      const r = await postApi('battlecard/freeze', force
        ? { force: true, reason: '盘后补录 / 演练定稿' }
        : {});
      if (r?.ok) {
        setFreezeMsg(r.note || '作战单已定稿');
        setAllowForce(false);
        await load();
      } else {
        setFreezeMsg(r?.reason || '定稿失败');
        if (r?.status === 409) setAllowForce(true);
      }
    } catch (e) {
      setFreezeMsg(e.message || '定稿请求失败');
    } finally {
      setFreezing(false);
    }
  };

  const card = bc?.card || null;
  const bcState = bc?.state || null;
  // 定稿后一律读不可变快照；定稿前读实时接口（推演）。
  const decision = card?.decision || pb?.decision || opp?.decision || null;
  const level = decision?.level || pb?.env?.level || tick?.env?.level || null;
  const frozen = decision ? !decision.allowBuy : level === 'freeze';
  const oneLiner = card?.oneLiner || pb?.oneLiner || null;
  const verdict = card?.auctionVerdict || pb?.auctionVerdict || null;
  const picks = card ? (card.picks || []) : (opp?.list || []).slice(0, 5);
  const planDirs = card ? (card.planDirs || []) : (opp?.planDirs || []);
  const auctionDirs = card ? (card.auctionDirs || []) : (opp?.auctionDirs || []);
  // 计划缓存是后台异步构建的，定稿瞬间可能尚未生成。此时不删功能，用实时计划补位并明确标注。
  const liveCards = plan?.plans || [];
  const cardPlansMissing = !!card && !(card.planCards || []).length;
  const cards = card ? (cardPlansMissing ? liveCards : (card.planCards || [])) : liveCards;
  const anchor = card?.reviewFinal || pb?.reviewAnchor || opp?.reviewAnchor || null;
  const battle = sig?.battle || null;

  return (
    <div className="battle-page">
      <h2 className="page-title">
        今日作战<span className="page-tag">T-1 定稿复盘 × 9:25 竞价 → 情绪票唯一收口</span>
      </h2>

      <div className="panel battle-status">
        <span>交易日 <b>{card?.tradingDay || pb?.tradingDay || tick?.tradingDay || '—'}</b></span>
        <span>模式 <b>{card ? '定稿快照' : (pb?.mode || '—')}</b></span>
        <span>环境 <b className={frozen ? 'battle-freeze' : ''}>{LEVEL_TEXT[level] || pb?.env?.label || '等待数据'}</b>{pb?.env?.score != null && `（${pb.env.score} 分）`}</span>
        <span>更新 <b>{fmtTime(tick?.updatedAt)}</b></span>
        {verdict?.actLabel && <span>竞价结论 <b>{verdict.actLabel}</b></span>}
        {decision?.maxPosition && <span>仓位上限 <b>{decision.maxPosition}</b></span>}
      </div>
      {/* 盘中情绪速览（2026-11-10 自情绪总览页合并：情绪标签/涨跌/ARMS/黄白线/涨跌分布/晋级率） */}
      {tick && (tick.emotionLabel || tick.dist13 || tick.jinji) && (
        <div className="panel" style={{ marginBottom: 12 }}>
          <h3>盘中情绪速览<span className="page-tag">实时 tick</span></h3>
          {tick.iceAlert && (
            <div className={`hint ${tick.iceAlert.level === 'extreme' ? 'warm-hint' : ''}`} style={{ fontSize: 12, fontWeight: 600, marginBottom: 8 }}>
              {tick.iceAlert.level === 'extreme' ? '🧊' : '❄'} {tick.iceAlert.msg}
            </div>
          )}
          <div className="cards" style={{ marginBottom: 8 }}>
            <div className="card">
              <div className="k">市场情绪</div>
              <div className={`v label ${tick.emotionLabel === '亢奋' ? 'lab-hot' : tick.emotionLabel === '活跃' ? 'lab-warm' : tick.emotionLabel === '偏冷' ? 'lab-cool' : tick.emotionLabel === '冰点' ? 'lab-freeze' : 'lab-neutral'}`}>{tick.emotionLabel || '-'}</div>
              <div className="note">涨停 {tick.ztCount} 家 · 炸板率 {tick.zhaRate != null ? (tick.zhaRate * 100).toFixed(0) + '%' : '-'}</div>
            </div>
            <div className="card">
              <div className="k">上涨 / 下跌</div>
              <div className="v"><span className="up">{fmtInt(tick.advancers)}</span> / <span className="down">{fmtInt(tick.decliners)}</span></div>
              <div className="note">ARMS {tick.arms != null ? tick.arms.toFixed(2) : '-'}{tick.arms != null ? (tick.arms < 0.7 ? ' 强' : tick.arms > 1.3 ? ' 弱' : ' 中') : ''}</div>
            </div>
            <div className="card">
              <div className="k">黄线 / 白线</div>
              <div className="v"><span className={tick.yellowLine >= 0 ? 'up' : 'down'}>{tick.yellowLine != null ? (tick.yellowLine > 0 ? '+' : '') + tick.yellowLine + '%' : '-'}</span><small className="muted"> / </small><span className={tick.whiteLine >= 0 ? 'up' : 'down'}>{tick.whiteLine != null ? (tick.whiteLine > 0 ? '+' : '') + tick.whiteLine + '%' : '-'}</span></div>
              <div className="note">{tick.yellowLine != null && tick.whiteLine != null ? (tick.yellowLine > tick.whiteLine ? '黄在上：小票活跃' : '白在上：权重护盘') : '等快照'}</div>
            </div>
          </div>
          {(tick.jinji || []).length > 0 && (
            <div className="jinji-line" style={{ marginBottom: 8 }}>
              {tick.jinji.map((j) => (
                <span key={j.from} className="jinji-item">{j.from}进{j.to} <b className={j.rate >= 40 ? 'up' : j.rate >= 20 ? '' : 'down'}>{j.rate}%</b><small>({j.num}/{j.den})</small></span>
              ))}
            </div>
          )}
          {tick.dist13 && tick.dist13.length > 0 && (() => {
            const max = Math.max(1, ...tick.dist13.map((x) => x.count));
            return (
              <div className="bars">
                {tick.dist13.map((b) => {
                  const w = Math.max((b.count / max) * 100, b.count > 0 ? 2 : 0);
                  const down = b.label.startsWith('跌');
                  return (
                    <div className="bar-row" key={b.label}>
                      <span className="bar-label">{b.label}</span>
                      <div className="bar-track">
                        <div className={`bar-fill ${down ? 'fill-down' : ''}`} style={{ width: `${w}%` }}>
                          {b.count > 0 && <em>{b.count}</em>}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            );
          })()}
          <div className="hint" style={{ fontSize: 10 }}>红色档多=普涨赚钱效应；深跌档多=防守等待。涨停附近含 20cm 未板的高涨幅票</div>
        </div>
      )}

      {decision?.downgraded && (
        <div className="battle-downgrade">
          环境评分 {decision.score ?? '—'} 分对应「{LEVEL_TEXT[decision.baseLevel] || decision.baseLevel}」，
          因 <b>{decision.vetoes?.join('、') || '否决因子'}</b> 降档为「{decision.action}」。
          全站（竞价结论 / 机会榜 / 操作手册 / 本页）统一按此结论执行。
        </div>
      )}

      {/* 9:25 不可变定稿状态 */}
      <div className={`panel battle-freeze-panel ${card ? 'is-frozen' : ''}`}>
        <h3>9:25 作战单定稿<span className="page-tag">{card ? '不可变 · immutable' : '定稿前均为推演'}</span></h3>
        {card ? (
          <>
            <div className="battle-frozen-line">
              <b className="battle-ok">{bcState?.label || '已定稿'}</b>
              <span>定稿时间 <b>{fmtTime(card.frozenAt)}</b></span>
              <span>情绪票 <b>{card.stats?.pickCount ?? picks.length} 只</b></span>
              <span>已验证主线 <b>{card.stats?.verifiedCount ?? 0}</b></span>
            </div>
            <div className="hint">{card.note}</div>
            {card.window?.forced && (
              <div className="battle-warn" style={{ marginTop: 8 }}>
                {card.window.note}：本次为非 9:25 窗口的补录/演练定稿，同样锁死不可变；正式使用请等 9:25 竞价结束。
              </div>
            )}
            <div className="hint" style={{ marginTop: 6 }}>
              T-1 复盘锚：{card.reviewFinal?.ok
                ? `${card.reviewFinal.date} 定稿（相隔 ${card.reviewFinal.gapDays} 天，可信）`
                : `缺失（${card.reviewFinal?.reason || '未知原因'}），本次主线采用实时重算推演`}
            </div>
          </>
        ) : (
          <>
            <div className="hint">
              当前状态：<b>{bcState?.label || '待定稿'}</b> · {bcState?.detail || '等待竞价数据'}。
              定稿前的结论会随行情刷新，只有 9:25 定稿写盘后才锁死当日选票，并自动进入次日收益回填。
            </div>
            {bc?.gate?.dataReady === false && (
              <div className="battle-warn" style={{ marginTop: 8 }}>
                行情数据尚未就绪（环境评分/涨停池为空），已暂停定稿，避免把「加载中」状态锁死；等首屏数据到齐后自动恢复。
              </div>
            )}
            <div className="battle-actions">
              <button className="mini primary" disabled={freezing || bc?.gate?.dataReady === false} onClick={() => doFreeze(false)}>
                {freezing ? '定稿中…' : '9:25 定稿作战单'}
              </button>
              {allowForce && (
                <button className="mini" disabled={freezing || bc?.gate?.dataReady === false} onClick={() => doFreeze(true)}>盘后补录 / 演练定稿</button>
              )}
              {freezeMsg && <span className="hint battle-warn">{freezeMsg}</span>}
            </div>
          </>
        )}
      </div>

      {/* T-1 定稿复盘锚：缺失时明确暴露，不冒充昨日 */}
      {!card && anchor && !anchor.ok && (
        <div className="battle-warn panel">
          <b>昨日复盘未定稿</b>：{anchor.reason || anchor.note}。
          下方「昨日主线 / 候选票」来自 <b>T 日实时重算推演</b>，不代表昨日收盘定稿结论；
          收盘后系统会落盘定稿，次日盘前自动改读定稿锚。
        </div>
      )}

      {err && <div className="panel battle-warn">{err}，下方可能不是最新数据。</div>}
      {loading && !pb && !card && <div className="empty">正在加载作战数据…</div>}

      <div className="panel">
        <h3>唯一结论 · 今天到底打不打</h3>
        <div className={`battle-oneliner ${frozen ? 'is-freeze' : ''}`}>
          {oneLiner || (loading ? '正在汇总昨日复盘与今日竞价…' : '暂无结论数据')}
        </div>
        {frozen && (
          <div className="battle-gate">
            当前全站决策为 <b>{decision?.action || LEVEL_TEXT[level] || level}</b>（档位 {level}）：
            下方候选票仅作观察，<b>不构成买入指令</b>，仓位与止损已隐藏。
            {decision?.vetoes?.length > 0 && <> 否决依据：{decision.vetoes.join('、')}。</>}
          </div>
        )}
        {!frozen && decision?.buyStyle === 'lowonly' && (
          <div className="battle-gate">
            当前全站决策为 <b>{decision.action}</b>：只做缩量回踩低吸，<b>不打板、不追高</b>，单票 {decision.maxPosition} 以内。
          </div>
        )}
        {verdict?.reasons?.length > 0 && (
          <div className="hint" style={{ marginTop: 8 }}>竞价依据：{verdict.reasons.join(' · ')}</div>
        )}
        <div className="battle-links">
          <button className="mini" onClick={() => onOpenPage?.('auction')}>看竞价原始证据 →</button>
          <button className="mini" onClick={() => onOpenPage?.('playbook')}>看完整推演 →</button>
          <button className="mini" onClick={() => onOpenPage?.('review')}>看昨日复盘 →</button>
        </div>
      </div>

      <div className="panel">
        <h3>昨日主线 × 今日竞价验证<span className="page-tag">方向是否兑现</span></h3>
        {planDirs.length === 0 && <div className="hint">昨日复盘暂无明确主线方向。</div>}
        {planDirs.length > 0 && (
          <table className="tbl battle-table">
            <thead><tr><th>昨日复盘方向</th><th>方向分</th><th>今日竞价</th><th>验证</th></tr></thead>
            <tbody>
              {planDirs.slice(0, 8).map((d, i) => {
                const name = d.direction || d.industry || '-';
                const v = d.verification || null;
                const hit = v?.verified ? v : auctionDirs.find((a) => a.direction === name);
                return (
                  <tr key={i}>
                    <td>{name}</td>
                    <td>{d.score ?? '—'}</td>
                    <td>{hit ? `${hit.count} 只 · 强度 ${hit.strength}` : '—'}</td>
                    <td className={hit ? 'battle-ok' : 'battle-no'}>
                      {hit ? '已验证' : '未验证'}
                      {v?.via === 'bridge' && <div className="hint">桥接「{v.bridgedTo}」· 共现 {v.hits} 只</div>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        <div className="hint" style={{ marginTop: 8 }}>
          注：复盘用东财细分行业、竞价用证监会门类，两套口径已按同批涨停股标签共现做方向桥接（见 directionkey.js），
          「已验证」含桥接命中；「未验证」仅表示今日竞价前 3 强方向未覆盖，不等于方向走弱。
        </div>
      </div>

      <div className="panel">
        <h3>今日情绪票<span className="page-tag">{frozen ? '观察池（不给买入指令）' : `候选 ${picks.length} 只`}</span></h3>
        {picks.length === 0 && <div className="empty">暂无候选票</div>}
        {picks.length > 0 && (
          <table className="tbl battle-table">
            <thead>
              <tr>
                <th>代码 / 名称</th><th>情绪类型</th><th>方向</th><th>连板</th><th>得分</th><th>来源</th>
                {!frozen && <th>买点 / 仓位</th>}<th></th>
              </tr>
            </thead>
            <tbody>
              {picks.map((c) => (
                <tr key={c.code}>
                  <td>
                    <a className="battle-link" onClick={() => onOpenStock?.(c.code, c.name)}>{c.name}</a>
                    <span className="hint"> {c.code}</span>
                  </td>
                  <td><span className="battle-type">{emotionTypeOf(c)}</span></td>
                  <td>{c.direction || '—'}</td>
                  <td>{c.lianban ? `${c.lianban} 板` : '—'}</td>
                  <td>{c.score ?? '—'}</td>
                  <td className="hint">{(c.sources || []).join(' / ') || '—'}</td>
                  {!frozen && (
                    <td className="battle-buy">
                      <div>{c.buy?.buy || '—'}</div>
                      <div className="hint">{c.buy?.position || ''} {c.buy?.stop || ''}</div>
                    </td>
                  )}
                  <td><button className="mini" onClick={() => onWatch?.(c.code, c.name)}>自选</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {card && Object.keys(card.stats?.byEmotionType || {}).length > 0 && (
          <div className="hint" style={{ marginTop: 8 }}>
            情绪类型分布：{Object.entries(card.stats.byEmotionType).map(([k, v]) => `${k} ${v}`).join(' · ')}
            （统一字典见 emotiontype.js）
          </div>
        )}
      </div>

      <div className="panel">
        <h3>作战卡 · 9:25 检查点<span className="page-tag">{cardPlansMissing ? '定稿时计划缓存未就绪 · 实时补位（未冻结）' : (card ? '定稿快照' : '来自已有交易计划')}</span></h3>
        {cards.length === 0 && <div className="hint">暂无自动生成的作战卡。</div>}
        {cards.slice(0, 3).map((p) => (
          <div className="battle-card" key={p.code}>
            <div className="battle-card-head">
              <a className="battle-link" onClick={() => onOpenStock?.(p.code, p.name)}>{p.name} <span className="hint">{p.code}</span></a>
              <span className="page-tag">{p.role || p.mode || '—'}</span>
              {!frozen && <span className="hint">{p.position || ''}</span>}
            </div>
            {(p.checkpoints || []).slice(0, 3).map((cp, i) => (
              <div className="hint" key={i}>· {Array.isArray(cp) ? cp.join(' — ') : String(cp)}</div>
            ))}
          </div>
        ))}
      </div>

      {/* 验证闭环：定稿票次日收益回填 */}
      <div className="panel">
        <h3>验证闭环 · 选的票到底赚没赚<span className="page-tag">BattleCard → signals → 次日回填</span></h3>
        {!battle && <div className="hint">信号统计加载中或暂不可用。</div>}
        {battle && (
          <>
            <div className="battle-status" style={{ marginBottom: 8 }}>
              <span>已定稿作战单 <b>{battle.archived?.count || 0}</b> 份</span>
              <span>存档情绪票 <b>{battle.archived?.picks || 0}</b> 只</span>
              <span>已回填样本 <b>{battle.stat?.count || 0}</b> 条</span>
              {battle.stat && <span>胜率 <b className={battle.stat.winRate >= 50 ? 'battle-ok' : 'battle-no'}>{battle.stat.winRate}%</b></span>}
              {battle.stat && <span>次日均收益 <b className={battle.stat.avg > 0 ? 'battle-ok' : 'battle-no'}>{battle.stat.avg > 0 ? '+' : ''}{battle.stat.avg}%</b></span>}
            </div>
            {!battle.stat && (
              <div className="hint">
                定稿票已写入不可变信号档案（data/signals/battle-*.json）；本地日线库出现次日 K 线后自动回填
                「次日开盘买 → 收盘卖」收益，并按情绪类型统计胜率，无需人工干预。
              </div>
            )}
            {Object.keys(battle.byType || {}).length > 0 && (
              <table className="tbl battle-table">
                <thead><tr><th>情绪类型</th><th>存档票</th><th>已回填</th><th>次日均收益</th><th>胜率</th></tr></thead>
                <tbody>
                  {Object.entries(battle.byType).map(([k, v]) => (
                    <tr key={k}>
                      <td>{k}</td><td>{v.archived}</td><td>{v.stat?.count || 0}</td>
                      <td className={v.stat?.avg > 0 ? 'battle-ok' : ''}>{v.stat ? `${v.stat.avg > 0 ? '+' : ''}${v.stat.avg}%` : '—'}</td>
                      <td className={v.stat?.winRate >= 50 ? 'battle-ok' : ''}>{v.stat ? `${v.stat.winRate}%` : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {battle.rows?.length > 0 && (
              <div className="hint" style={{ marginTop: 8 }}>
                最近回填：{battle.rows.slice(-5).reverse().map((r) => `${r.name} ${r.nextRet > 0 ? '+' : ''}${r.nextRet}%`).join(' · ')}
              </div>
            )}
            <div className="hint" style={{ marginTop: 8 }}>{sig?.note}</div>
          </>
        )}
      </div>

      <div className="hint" style={{ marginTop: 12 }}>
        {card
          ? '本页当前展示 9:25 不可变定稿快照，不再随行情变化；原「操作手册」「竞价雷达」「收盘复盘」各页内容均完整保留。'
          : '本页当前为定稿前的实时聚合推演；点「9:25 定稿作战单」后锁死。原「操作手册」「竞价雷达」「收盘复盘」各页内容均完整保留。'}
      </div>
    </div>
  );
}
