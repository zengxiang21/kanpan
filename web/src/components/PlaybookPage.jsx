// 📘 开盘前操作手册（一页极简早盘清单：唯一结论 + 4时间点动作 + 1张去重观察表 + 细节全折叠）
import { useEffect, useMemo, useState } from 'react';
import { api, CLOUD } from '../lib/api.js';
import FutuPosBrief from './FutuPosBrief.jsx';

const ENV_META = {
  hot: { label: '重仓出击', cls: 'lab-hot', border: 'var(--up)' },
  warm: { label: '轻仓试错', cls: 'lab-warm', border: 'var(--warn)' },
  cool: { label: '只看低吸', cls: 'lab-cool', border: '#58a6ff' },
  freeze: { label: '空仓观望', cls: 'lab-freeze', border: 'var(--down)' },
};

const DIR_SHORT_MAP = {
  '计算机、通信和其他电子设备制造业': '电子/通信硬件',
  '软件和信息技术服务业': '软件/IT服务',
  '电气机械和器材制造业': '电气设备',
  '化学原料和化学制品制造业': '化工制品',
  '通用设备制造业': '通用设备',
  '专用设备制造业': '专用设备',
  '汽车制造业': '汽车制造',
  '金属制品业': '金属制品',
  '医药制造业': '医药制造',
  '互联网和相关服务': '互联网服务',
  '仪器仪表制造业': '仪器仪表',
  '有色金属冶炼和压延加工业': '有色金属',
  '铁路、船舶、航空航天和其他运输设备制造业': '军工/交运设备',
};

function shortDir(name) {
  if (!name) return '—';
  const s = String(name).trim();
  if (DIR_SHORT_MAP[s]) return DIR_SHORT_MAP[s];
  return s.length > 8 ? s.replace(/(制造业|及其.*|和相关服务|业)$/, '').slice(0, 8) : s;
}

export default function PlaybookPage({ onOpenStock }) {
  const [pb, setPb] = useState(null);
  const [bo, setBo] = useState(null);
  const [opp, setOpp] = useState(null);

  useEffect(() => {
    let stop = false;
    const load = () => api('playbook').then((d) => { if (!stop && d) setPb(d); }).catch(() => {});
    load();
    if (CLOUD) return () => { stop = true; };
    const t = setInterval(load, 10_000);
    const loadBo = () => api('bigorder').then((d) => { if (!stop && d && d.stocks) setBo(d); }).catch(() => {});
    loadBo();
    const t2 = setInterval(loadBo, 15_000);
    const loadOpp = () => api('opportunity').then((d) => { if (!stop && d && d.list) setOpp(d); }).catch(() => {});
    loadOpp();
    const t3 = setInterval(loadOpp, 15_000);
    return () => { stop = true; clearInterval(t); clearInterval(t2); clearInterval(t3); };
  }, []);

  // 把主线龙头、套利跟随、竞价精选、机会榜去重合并成唯一 1 张最多 6 行的极简名单
  const unifiedStocks = useMemo(() => {
    if (!pb) return [];
    const allowBuy = pb.decision?.allowBuy !== false && pb.decision?.level !== 'freeze';
    const seen = new Set();
    const list = [];
    const add = (item) => {
      if (!item?.code || seen.has(item.code) || list.length >= 6) return;
      seen.add(item.code);
      list.push(item);
    };

    const topDirs = pb.auctionVerdict?.topDirs || [];
    for (const d of topDirs.slice(0, 2)) {
      const dirName = shortDir(d.direction);
      for (const l of (d.leaders || []).slice(0, 1)) {
        if (l.cross) continue;
        add({
          code: l.code, name: l.name, role: '主线龙头', roleCls: 'lb-high',
          dir: dirName, lianban: l.lianban, gap: l.gap,
          act: !allowBuy ? '只看不买（看板块强度）' : (l.isYizi ? '一字买不进，看带动效应' : '高开2~5%带量半路 · 止损-3%'),
        });
      }
      for (const f of (d.follows || []).slice(0, 1)) {
        if (f.cross) continue;
        add({
          code: f.code, name: f.name, role: '套利跟随', roleCls: 'lb-warn',
          dir: dirName, lianban: f.lianban, gap: f.gap,
          act: !allowBuy ? '只看不买（观察承接）' : '板块强时低吸/半路 · 破均价走',
        });
      }
    }

    for (const x of (opp?.list || []).slice(0, 4)) {
      add({
        code: x.code, name: x.name, role: '机会榜', roleCls: 'lb-green',
        dir: shortDir(x.direction), lianban: x.lianban, gap: x.auctionGap,
        act: !allowBuy ? '加入观察池，今日不出手' : `${(x.buy?.buy || '竞价确认参与').slice(0, 14)} · 止损${x.buy?.stop || '-3%'}`,
      });
    }
    return list;
  }, [pb, opp]);

  if (!pb) {
    return (
      <div className="page">
        <h2 className="page-title">操作手册</h2>
        <div className="empty">加载中…</div>
      </div>
    );
  }

  const dec = pb.decision || {};
  const allowBuy = dec.allowBuy !== false && dec.level !== 'freeze';
  const em = ENV_META[dec.level || pb.env?.level] || ENV_META.cool;
  const av = pb.auctionVerdict || {};
  const topDirs = (av.topDirs || []).slice(0, 2);
  const topDirText = topDirs.length ? topDirs.map((d) => `${shortDir(d.direction)}(${d.count}只)`).join(' / ') : '暂无明确主线';

  const boAll = bo?.stocks || [];
  const boActive = boAll.filter((s) => s.verdict && s.verdict !== 'quiet');

  // 4 个早盘关键时间节点（完全跟随今日 allowBuy 定性，绝不自相矛盾）
  const timeline = [
    {
      t: '09:15–09:25',
      title: '看主线与量能',
      do: `盯 ${topDirText} 是否保持强势${av.energy?.ratio ? `（当前量能 ${av.energy.label} ${av.energy.ratio}x）` : ''}。`,
    },
    {
      t: '09:25–09:30',
      title: allowBuy ? '按名单出手' : '管住手不买',
      do: allowBuy
        ? `仅做下表标的，高开 2%~5% 且换手 ≥0.8% 参与；>7%/一字不追；总仓严控 ${dec.maxPosition || '≤3 成'}。`
        : '全站定性【空仓观望 · 0 成】，下表标的只做情绪风向标，绝不手痒下单。',
    },
    {
      t: '09:30–10:00',
      title: '盘口确认与防雷',
      do: allowBuy
        ? '开盘 10 分钟站稳分时均价线才留；若盘中炸板率冲破 35% 立刻停手降仓。'
        : '观察昨日高标是否止跌企稳、有无新首板题材打出赚钱效应，为下一交易日准备。',
    },
    {
      t: '14:30 尾盘',
      title: '过夜铁律',
      do: '强于所属板块留，炸板或走弱无条件兑现，绝不把弱势票留到明天。',
    },
  ];

  return (
    <div className="page pb2-page">
      <div className="auc-head-row">
        <h2 className="page-title" style={{ margin: 0 }}>
          操作手册
          <span className={`page-tag ${pb.isLive ? 'tag-hot' : ''}`}>
            {pb.isLive ? '🔴 竞价实时' : `快照 ${pb.tradingDay || ''}`}
          </span>
        </h2>
      </div>

      {/* ① 唯一总纲卡：3秒定基调，绝不自相矛盾 */}
      <div className="panel pb2-hero" style={{ borderLeft: `4px solid ${em.border}` }}>
        <div className="pb2-hero-top">
          <span className={`v label ${em.cls}`} style={{ fontSize: 20 }}>{dec.action || em.label}</span>
          <span className="pb2-pos-pill">总仓上限 <b>{dec.maxPosition || (allowBuy ? '≤3 成' : '0 成')}</b></span>
          <span className="pb2-meta-pill">环境分 <b>{pb.env?.score ?? '—'}</b> · 周期【{pb.env?.cycle || '—'}】</span>
          {av.ok && av.energy && (
            <span className={`pb2-meta-pill ${av.energy.label === '放量' ? 'is-hot' : ''}`}>
              竞价 <b>{av.energy.label}{av.energy.ratio != null ? ` ${av.energy.ratio}x` : ''}</b>
            </span>
          )}
        </div>
        <div className="pb2-oneliner">
          {allowBuy
            ? `今日可操作：主攻 ${topDirText}，严守单票仓位与 -3% 硬止损。`
            : `今日严守空仓（0 成不买）：${(dec.vetoes || []).join('、') || '环境未达标'}，下面所有标的仅观察风向。`}
        </div>
      </div>

      {/* ② 4 步早盘执行时间表 */}
      <div className="panel">
        <h3 style={{ margin: '0 0 8px' }}>⏱ 今日四步执行表</h3>
        <div className="pb2-tl-grid">
          {timeline.map((step) => (
            <div key={step.t} className="pb2-tl-card">
              <div className="pb2-tl-top">
                <span className="pb2-tl-time">{step.t}</span>
                <b>{step.title}</b>
              </div>
              <div className="pb2-tl-do">{step.do}</div>
            </div>
          ))}
        </div>
      </div>

      {/* ③ 唯一一张核心关注名单（全页合并去重，最多 6 只） */}
      <div className="panel">
        <div className="pb2-sec-head">
          <h3 style={{ margin: 0 }}>
            {allowBuy ? '🎯 今日重点标的' : '👀 今日风向观察名单（只看不买）'}
          </h3>
          <span className="muted" style={{ fontSize: 11.5 }}>
            已去重合并主线龙头 / 跟随 / 机会榜（最多 6 只 · 点股名看 K 线）
          </span>
        </div>
        {unifiedStocks.length === 0 ? (
          <div className="empty">暂无候选标的（9:15 竞价后自动生成）</div>
        ) : (
          <div className="usd-table-wrap">
            <table className="tbl compact">
              <thead>
                <tr><th>角色</th><th>股票</th><th>方向</th><th>竞价高开</th><th>今日动作</th></tr>
              </thead>
              <tbody>
                {unifiedStocks.map((s) => (
                  <tr key={s.code}>
                    <td><span className={`lb ${s.roleCls}`}>{s.role}</span></td>
                    <td className="name">
                      <span className="name-link" onClick={() => onOpenStock?.(s.code, s.name)}>
                        <b>{s.name}</b><small> {s.code}</small>
                      </span>
                    </td>
                    <td className="muted" style={{ whiteSpace: 'nowrap' }}>
                      {s.dir}{s.lianban > 1 ? ` · ${s.lianban}板` : ''}
                    </td>
                    <td className={s.gap > 0 ? 'up bold' : s.gap < 0 ? 'down bold' : 'muted'}>
                      {s.gap != null ? `${s.gap > 0 ? '+' : ''}${(+s.gap).toFixed(1)}%` : '—'}
                    </td>
                    <td style={{ fontSize: 12, fontWeight: allowBuy ? 600 : 400 }} className={allowBuy ? '' : 'muted'}>
                      {s.act}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* ④ 其余辅助信息全部干净折叠，平时零干扰 */}
      <details className="panel">
        <summary className="pb2-fold-sum">
          📡 盘中大单异动 & 机构期指简报（当前大单异动 {boActive.length} 只 · 点击展开）
        </summary>
        <div className="pb2-stack" style={{ marginTop: 10 }}>
          {boActive.length > 0 ? (
            <div className="usd-table-wrap">
              <table className="tbl compact">
                <thead><tr><th>股票</th><th>状态</th><th>现价</th><th>当日</th><th>分钟放量</th></tr></thead>
                <tbody>
                  {boActive.map((s) => (
                    <tr key={s.code}>
                      <td className="name"><span className="name-link" onClick={() => onOpenStock?.(s.code, s.name)}><b>{s.name}</b></span></td>
                      <td><span className="lb lb-high">{s.verdict}</span></td>
                      <td>{s.price}</td>
                      <td className={s.dayPct >= 0 ? 'up' : 'down'}>{s.dayPct != null ? `${s.dayPct > 0 ? '+' : ''}${s.dayPct}%` : '—'}</td>
                      <td className="up bold">{s.ratio}x</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="muted" style={{ fontSize: 12 }}>当前暂无主动大单异动（交易时段每 30 秒扫描）</div>
          )}
          <FutuPosBrief mode="playbook" />
        </div>
      </details>

      {(pb.firstBanPlan?.directions || []).length > 0 && (
        <details className="panel">
          <summary className="pb2-fold-sum">
            🚀 首板优选三方向（{pb.firstBanPlan.directions.map((d) => shortDir(d.industry)).join(' / ')} · 点击展开）
          </summary>
          <div className="pb2-fbp-grid" style={{ marginTop: 10 }}>
            {pb.firstBanPlan.directions.map((d, i) => (
              <div key={d.industry} className={`pb2-fbp-card ${i === 0 ? 'is-top' : ''}`}>
                <div className="pb2-fbp-head">
                  <b>{['🥇', '🥈', '🥉'][i] || ''} {shortDir(d.industry)}</b>
                  {d.phase && <span className="lb lb-warn">{d.phase}</span>}
                  <span className="muted" style={{ marginLeft: 'auto', fontSize: 11 }}>{d.ztCount}家涨停</span>
                </div>
                <div className="pb2-fbp-stks">
                  {(d.stocks || []).slice(0, 3).map((s) => (
                    <button key={s.code} type="button" className="pb2-fbp-stk" onClick={() => onOpenStock?.(s.code, s.name)}>
                      <b>{s.name}</b>
                      <span className="muted">{s.score}分</span>
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </details>
      )}

      {(pb.scenes || []).length > 0 && (
        <details className="panel">
          <summary className="pb2-fold-sum">
            🎬 详细场景推演参考（{pb.scenes.length} 条 · 点击展开）
          </summary>
          <div className="pb2-scene-list" style={{ marginTop: 10 }}>
            {pb.scenes.map((s) => (
              <div key={s.key} className={`pb2-scene-card lvl-${allowBuy ? s.level : 'stop'}`}>
                <div className="pb2-sc-head">
                  <b>{s.title}</b>
                  {s.best && (
                    <button type="button" className="mini" style={{ marginLeft: 'auto' }} onClick={() => onOpenStock?.(s.best.code, s.best.name)}>
                      代表：{s.best.name} →
                    </button>
                  )}
                </div>
                <div className="muted" style={{ fontSize: 12 }}>
                  {allowBuy ? s.action : '【今日空仓，仅观察推演】' + String(s.action || '').replace(/^【仅推演\s*·\s*不执行】/, '')}
                </div>
              </div>
            ))}
          </div>
        </details>
      )}
    </div>
  );
}
