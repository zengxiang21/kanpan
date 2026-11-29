// 技术指标面板（2026-11-19）：MACD / KDJ / BOLL / RSI 客户端自算（数据=本站 /api/kline 历史库）
// 口径全部按国内软件习惯：MACD(12,26,9)、KDJ(9,3,3) 递推、BOLL(20,2)、RSI14=SMA(涨幅,14,1)
import { useEffect, useState } from 'react';

function ema(arr, n) {
  const k = 2 / (n + 1);
  const out = [];
  let prev = arr[0];
  for (let i = 0; i < arr.length; i++) {
    prev = i === 0 ? arr[0] : arr[i] * k + prev * (1 - k);
    out.push(prev);
  }
  return out;
}
function smaX(arr, n, m) { // SMA(X,N,M)：Y=(X*M+Y'*(N-M))/N
  const out = [];
  let prev = null;
  for (let i = 0; i < arr.length; i++) {
    const v = arr[i];
    prev = prev == null ? v : (v * m + prev * (n - m)) / n;
    out.push(prev);
  }
  return out;
}

export default function TechPanel({ code }) {
  const [t, setT] = useState(null);
  useEffect(() => {
    let live = true;
    setT(null);
    fetch('/api/kline?code=' + code + '&limit=120')
      .then((r) => r.json())
      .then((d) => {
        if (!live) return;
        const bars = d.bars || d.rows || [];
        const closes = bars.map((b) => b[2]).filter((v) => Number.isFinite(v) && v > 0);
        if (closes.length < 40) { setT({ err: 'K线不足' }); return; }
        const C = closes;
        const highs = bars.map((b) => b[3]).filter(Number.isFinite);
        const lows = bars.map((b) => b[4]).filter(Number.isFinite);

        // MACD
        const e12 = ema(C, 12), e26 = ema(C, 26);
        const dif = C.map((_, i) => e12[i] - e26[i]);
        const dea = ema(dif, 9);
        const hist = dif.map((v, i) => (v - dea[i]) * 2);
        const cross = hist.length >= 2
          ? (hist.at(-1) > 0 && hist.at(-2) <= 0 ? '金叉' : hist.at(-1) < 0 && hist.at(-2) >= 0 ? '死叉' : hist.at(-1) > 0 ? '红柱' : '绿柱')
          : '—';

        // KDJ(9,3,3)
        const K = [], D = [];
        let k = 50, dv = 50;
        for (let i = 0; i < C.length; i++) {
          const lo = Math.min(...lows.slice(Math.max(0, i - 8), i + 1));
          const hi = Math.max(...highs.slice(Math.max(0, i - 8), i + 1));
          const rsv = hi > lo ? ((C[i] - lo) / (hi - lo)) * 100 : 50;
          k = (2 * k + rsv) / 3;
          dv = (2 * dv + k) / 3;
          K.push(k); D.push(dv);
        }
        const jv = 3 * K.at(-1) - 2 * D.at(-1);
        const kdjTag = jv > 100 ? '超买偏热' : jv < 0 ? '超卖偏冷' : K.at(-1) > D.at(-1) ? 'K>D 偏多' : 'K<D 偏空';

        // BOLL(20,2)
        const n20 = C.slice(-20);
        const ma = n20.reduce((a, b) => a + b, 0) / 20;
        const sd = Math.sqrt(n20.reduce((a, b) => a + (b - ma) ** 2, 0) / 20);
        const up = ma + 2 * sd, dn = ma - 2 * sd;
        const pos = up > dn ? +(((C.at(-1) - dn) / (up - dn)) * 100).toFixed(0) : 50;
        const bwNow = (up - dn) / ma;
        const bwPrev = (() => {
          const p = C.slice(-40, -20);
          if (p.length < 20) return null;
          const m = p.reduce((a, b) => a + b, 0) / 20;
          const s = Math.sqrt(p.reduce((a, b) => a + (b - m) ** 2, 0) / 20);
          return s > 0 ? ((m + 2 * s - (m - 2 * s)) / m) : null;
        })();
        const bollTag = bwPrev != null && bwNow < bwPrev * 0.7 ? '收口（变盘临近）' : pos >= 95 ? '贴上轨·强但防回落' : pos <= 10 ? '贴下轨·弱或超卖' : pos >= 50 ? '上半轨' : '下半轨';

        // RSI14（SMA(X,14,1) 国内口径）
        const gains = C.map((v, i) => (i === 0 ? 0 : Math.max(0, v - C[i - 1])));
        const losses = C.map((v, i) => (i === 0 ? 0 : Math.max(0, C[i - 1] - v)));
        const rg = smaX(gains.slice(1), 14, 1);
        const rl = smaX(losses.slice(1), 14, 1);
        const rsi = rg.at(-1) + rl.at(-1) > 0 ? +(100 * rg.at(-1) / (rg.at(-1) + rl.at(-1))).toFixed(1) : 50;
        const rsiTag = rsi >= 80 ? '超买' : rsi >= 65 ? '偏强' : rsi <= 20 ? '超卖' : rsi <= 35 ? '偏弱' : '中性';

        setT({
          dif: dif.at(-1), dea: dea.at(-1), hist: hist.at(-1), cross,
          k: K.at(-1), d: D.at(-1), j: jv, kdjTag,
          ma, up, dn, pos, bollTag,
          rsi, rsiTag,
          last: C.at(-1),
        });
      })
      .catch(() => live && setT({ err: '加载失败' }));
    return () => { live = false; };
  }, [code]);

  if (!t) return null;
  if (t.err) return null; // 静默：指标拿不到不占版面
  const f2 = (v) => (v == null || !Number.isFinite(v) ? '—' : Math.abs(v) >= 100 ? v.toFixed(2) : v.toFixed(2));
  return (
    <div className="panel" style={{ marginBottom: 12 }}>
      <h3>📐 技术指标<span className="page-tag">MACD(12,26,9) · KDJ(9,3,3) · BOLL(20,2) · RSI14 · 本站历史库自算</span></h3>
      <div className="cards">
        <div className="card">
          <div className="k">MACD · {t.cross}</div>
          <div className={'v ' + (t.hist >= 0 ? 'up' : 'down')} style={{ fontSize: 16 }}>{f2(t.hist)}</div>
          <div className="note">DIF {f2(t.dif)} · DEA {f2(t.dea)} · 金叉=趋势转多</div>
        </div>
        <div className="card">
          <div className="k">KDJ · {t.kdjTag}</div>
          <div className="v" style={{ fontSize: 16 }}>K{t.k?.toFixed(0)} D{t.d?.toFixed(0)} J{t.j?.toFixed(0)}</div>
          <div className="note">J&gt;100 超买 · J&lt;0 超卖；K&gt;D 短线偏多</div>
        </div>
        <div className="card">
          <div className="k">BOLL · {t.bollTag}</div>
          <div className="v" style={{ fontSize: 16 }}>{t.pos}%<span style={{ fontSize: 11, opacity: 0.7 }}>（轨内位置）</span></div>
          <div className="note">上{f2(t.up)} 中{f2(t.ma)} 下{f2(t.dn)} · 收口=变盘临近</div>
        </div>
        <div className="card">
          <div className="k">RSI14 · {t.rsiTag}</div>
          <div className={'v ' + (t.rsi >= 70 ? 'up' : t.rsi <= 30 ? 'down' : '')} style={{ fontSize: 16 }}>{t.rsi}</div>
          <div className="note">≥80 超买 · ≤20 超卖 · 50 中轴</div>
        </div>
      </div>
      <div className="hint" style={{ fontSize: 10 }}>
        指标是"现状描述"不是预言：MACD 看趋势方向、KDJ/RSI 看短线过热过冷、BOLL 看波动收缩。超短用法：强趋势（MACD 红柱+K&gt;D+上半轨）回调到 BOLL 中轨是低吸参照，破中轨减仓。
      </div>
    </div>
  );
}
