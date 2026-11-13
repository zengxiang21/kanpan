// 机构多空简报（内嵌到收盘复盘 / 操作手册的极简块）：
// 一行结论（主力在 A 股加仓还是减仓、加的是大盘还是小盘）+ 一行关键数据 + （操作手册模式）一句明日思路。
import { useEffect, useState } from 'react';
import { api } from '../lib/api.js';

const fmtInt = (v) => (v == null ? '—' : Number(v).toLocaleString('zh-CN'));

export default function FutuPosBrief({ mode = 'review' }) {
  const [data, setData] = useState(null);
  useEffect(() => { api('futupos').then((x) => setData(x)).catch(() => {}); }, []);
  if (!data?.date) return null;
  const chg = data.totals?.netChg;
  const md = data.multiDay;
  const byCode = Object.fromEntries((data.varieties || []).map((v) => [v.code, v]));
  const big = (byCode.IF?.netChg ?? 0) + (byCode.IH?.netChg ?? 0);
  const small = (byCode.IC?.netChg ?? 0) + (byCode.IM?.netChg ?? 0);
  const diff = small - big;
  const verdict = chg == null ? '等明天出结论' : chg > 0 ? '主力回补 A 股' : '主力减仓 A 股';
  const style = chg != null && Math.abs(diff) >= 1000
    ? (diff > 0 ? (chg > 0 ? '回补集中在小盘' : '撤离集中在大盘') : (chg > 0 ? '回补集中在大盘' : '撤离集中在小盘'))
    : '大小盘同步';
  const tone = chg == null ? 'muted' : chg > 0 ? 'up' : 'down';
  const citic = data.citic;
  // 明日思路（操作手册模式）
  let hint = '';
  if (mode === 'playbook' && chg != null) {
    if (chg > 0 && diff > 0) hint = '机构回补且偏小盘：中小盘题材试错可积极些；中信类席位若逆势加空，高位板仍要谨慎';
    else if (chg > 0 && diff < 0) hint = '机构回补且偏大盘：权重方向更受青睐，小票降低预期';
    else if (chg < 0 && diff < 0) hint = '机构减仓且偏小盘：小票退潮风险大，降低试错仓位';
    else if (chg < 0 && diff > 0) hint = '机构减仓且偏大盘：权重承压，控制总仓位、以低吸为主';
    else hint = '机构多空分歧不大：按情绪周期和自身纪律执行，不因期指数据改变节奏';
  }
  return (
    <div className="panel" style={{ marginBottom: 10, borderColor: tone === 'up' ? 'var(--up)' : tone === 'down' ? 'var(--down)' : 'var(--border)' }}>
      <h3>
        🏦 机构多空（期指前 20 席位）
        <span className="page-tag">数据日 {data.date.slice(4, 6)}/{data.date.slice(6, 8)}</span>
        <span className="page-tag">T 日盘后</span>
      </h3>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap' }}>
        <b style={{ fontSize: 16 }} className={tone}>{verdict}</b>
        <span style={{ fontSize: 13 }} className={tone}>{style}</span>
      </div>
      <div className="note" style={{ marginTop: 4 }}>
        前 20 净空 {fmtInt(Math.abs(data.totals?.net ?? 0))} 手
        {chg != null && <>（较昨日{chg > 0 ? '收窄' : '扩大'} {fmtInt(Math.abs(chg))} 手）</>}
        {md?.chg3 != null && <> · 近 3 日累计{md.chg3 > 0 ? '收窄' : '扩大'} {fmtInt(Math.abs(md.chg3))} 手</>}
        {citic && <> · 中信期货{citic.netChg > 0 ? '加空' : '减空'} {fmtInt(Math.abs(citic.netChg))} 手（净空 {fmtInt(citic.netShort)}）</>}
      </div>
      {hint && <div className="hint" style={{ marginTop: 4 }}>→ 明日思路：{hint}</div>}
    </div>
  );
}
