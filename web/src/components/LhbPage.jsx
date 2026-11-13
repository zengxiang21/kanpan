// 游资龙虎榜：任意日期回看（东财数据中心，T+1 口径）· 知名游资识别 · 净买排序 · 规则点评
// 2026-11-08 参考彪哥财经 dragon-tiger 页重构布局：
//   顶部双卡（净买总额 + 最活跃游资 Top3）+ 桌面表格（股票|涨跌|席位标签|买入|净买|点评）+ 手机卡片
//   席位标签 = known 游资红标 / 机构蓝标 / 无识别灰标"普通席位"
import { useEffect, useState } from 'react';
import { fmtPct, pctCls } from '../lib/format.js';
import { api } from '../lib/api.js';
import { devTag, ydTitle } from '../lib/yidong.js';

const amt = (v) => {
  const s = Number(v);
  if (!Number.isFinite(s)) return '--';
  const a = Math.abs(s);
  const t = a >= 1e8 ? (s / 1e8).toFixed(2) + '亿' : a >= 1e4 ? (s / 1e4).toFixed(1) + '万' : s.toFixed(0);
  return t;
};
const amtSigned = (v) => {
  const s = Number(v);
  return Number.isFinite(s) ? (s >= 0 ? '+' : '') + amt(s) : '--';
};
const clsOf = (v) => {
  const s = Number(v);
  if (!Number.isFinite(s) || s === 0) return 'muted';
  return s > 0 ? 'up' : 'down';
};

/** 席位标签组：known 游资红标 / "机构" 蓝标 / 空数组灰标"普通席位" */
function SeatTags({ names }) {
  const list = names.length > 0 ? names : ['普通席位'];
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
      {list.map((n, j) => (
        <em key={n + j} style={{
          fontStyle: 'normal', fontSize: 10, fontWeight: 700, padding: '1px 6px', borderRadius: 4,
          background: n === '机构' ? 'rgba(59,130,246,.12)' : n === '普通席位' ? 'var(--panel2)' : 'rgba(248,81,81,.12)',
          color: n === '机构' ? '#58a6ff' : n === '普通席位' ? 'var(--muted)' : '#f85151',
        }}>{n}</em>
      ))}
    </div>
  );
}

/** 游资点评块（等价彪哥 ai_comment）：席位结论 + 承接/分歧提示 */
function DragonComment({ st }) {
  const txt = st.comment || '资金席位已完成复核，明日关注承接强度、板块持续性与分歧风险。';
  return (
    <div style={{ background: 'var(--panel2)', borderRadius: 6, padding: '5px 8px', marginTop: 4 }}>
      <div className="muted" style={{ fontSize: 9, fontWeight: 700 }}>游资点评</div>
      <div style={{ fontSize: 11, lineHeight: 1.5, marginTop: 2, color: 'var(--text)' }}>{txt}</div>
    </div>
  );
}

// 默认查询日：优先最近一个交易日（周末/节假日用周五）
function defaultDate() {
  const d = new Date(new Date().getTime() + 8 * 3600 * 1000); // 北京
  const dow = d.getUTCDay();
  if (dow === 1) d.setUTCDate(d.getUTCDate() - 3); // 周一 → 上周五
  else if (dow === 0) d.setUTCDate(d.getUTCDate() - 2); // 周日 → 周五
  else d.setUTCDate(d.getUTCDate() - 1); // 其余 → 昨日
  return d.toISOString().slice(0, 10);
}

export default function LhbPage({ onOpenStock, onWatch }) {
  const [date, setDate] = useState(defaultDate());
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState(null);
  const load = (d) => {
    setLoading(true);
    setErr(null);
    api('lhbdetail?date=' + d.replace(/-/g, ''))
      .then((x) => setData(x && x.stocks ? x : null))
      .catch(() => setErr('加载失败，重试'))
      .finally(() => setLoading(false));
  };
  useEffect(() => { load(date); }, [date]);
  const WD = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  const wd = (d) => { try { return WD[new Date(d + 'T12:00:00+08:00').getUTCDay()]; } catch { return ''; } };

  return (
    <div className="lhbpage">
      <div className="toolbar" style={{ flexWrap: 'wrap', gap: 6 }}>
        <input type="date" className="date-select" value={date} max={new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' })} onChange={(e) => e.target.value && setDate(e.target.value)} title="回看任意历史龙虎榜（东财数据中心，保留多年）" />
        <button className="mini" onClick={() => load(date)}>刷新</button>
        {loading && <span className="muted" style={{ fontSize: 11 }}>加载中（营业部明细较多）…</span>}
      </div>

      {err && <div className="empty">{err}{date === defaultDate() ? '' : ' · 试昨天或更早'}</div>}

      {data && (
        <>
          {/* ===== 顶部双卡：净买总额 + 最活跃游资 Top3（彪哥 dragon-tiger 同款） ===== */}
          <div className="cards" style={{ marginBottom: 8 }}>
            <div className="card">
              <div className="k">龙虎榜净买总额</div>
              <div className={`v ${(data.totals.netBuy || 0) >= 0 ? "up" : "down"}`} style={{ fontSize: 22 }}>{data.totals.netBuy >= 0 ? "+" : ""}{data.totals.netBuy} 亿</div>
              <div className="note">{data.totals.count} 只上榜个股 · 统计全榜席位</div>
            </div>
            <div className="card wide-card">
              <div className="k">最活跃游资 Top 3（当日净额）</div>
              <div style={{ display: "grid", gap: 4, marginTop: 4, gridTemplateColumns: "repeat(3, 1fr)" }}>
                {(data.totals.topSeats || []).length
                  ? data.totals.topSeats.map((t, i) => (
                    <div key={t.label} style={{ background: "rgba(240,136,62,.08)", borderRadius: 6, padding: "4px 8px" }}>
                      <div className="muted" style={{ fontSize: 10 }}>#{i + 1}</div>
                      <div style={{ fontWeight: 800, fontSize: 13, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{t.label}</div>
                      <div style={{ fontSize: 11 }} className={t.net >= 0 ? "up" : "down"}>{t.stocks} 股 · 净{t.net >= 0 ? "买" : "卖"} {Math.abs(t.net)} 亿</div>
                    </div>
                  ))
                  : <span className="muted">暂无知名游资上榜</span>}
              </div>
            </div>
          </div>
          <div className="hint" style={{ marginBottom: 8 }}>
            净买 = 买入 − 卖出（龙虎榜营业部口径）· 红标 = 已知游资 · 蓝标 = 机构 · 数据为收盘后口径，T 日榜晚间更新
          </div>

          {/* ===== 桌面表格（彪哥同款列序） ===== */}
          <table className="tbl compact">
            <thead>
              <tr><th style={{ width: "13%" }}>股票</th><th style={{ width: "8%" }}>今日涨跌</th><th style={{ width: "17%" }}>席位</th><th style={{ width: "9%", textAlign: "right" }}>买入金额</th><th style={{ width: "9%", textAlign: "right" }}>净买入</th><th>上榜原因 · 游资点评</th><th></th></tr>
            </thead>
            <tbody>
              {(data.stocks || []).map((st) => (
                <tr key={st.code + (st.reason || "")}>
                  <td className="name">
                    <span className="name-link" onClick={() => onOpenStock(st.code, st.name)}>{st.name}</span><small>{st.code}</small>
                    {(() => { const dv = devTag(st); return dv ? <em className={"yd-badge " + dv.cls} style={{ marginLeft: 4 }} title={ydTitle(st)}>⚠{dv.text}</em> : null; })()}
                  </td>
                  <td className={`bold ${pctCls(st.pct)}`}>{st.pct != null ? fmtPct(st.pct) : "--"}</td>
                  <td><SeatTags names={st.famous || []} /></td>
                  <td style={{ textAlign: "right", color: "var(--muted)" }}>{amt(st.buy)}</td>
                  <td className={`bold ${clsOf(st.netBuy)}`} style={{ textAlign: "right" }}>{amtSigned(st.netBuy)}</td>
                  <td style={{ maxWidth: 380 }}>
                    <div className="muted" style={{ fontSize: 10, marginBottom: 2 }}>{st.reason}</div>
                    <DragonComment st={st} />
                  </td>
                  <td><button className="mini" onClick={() => onWatch(st.code, st.name)}>+自选</button></td>
                </tr>
              ))}
              {(!data.stocks || !data.stocks.length) && <tr><td colSpan={7} className="empty">该日无龙虎榜数据</td></tr>}
            </tbody>
          </table>
        </>
      )}
      {!data && !loading && !err && <div className='empty'>加载中…</div>}
    </div>
  );
}
