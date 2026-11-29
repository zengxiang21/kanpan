// 股债交汇时刻面板（2026-11-20）：金融线×全A线 累计重合监测
// 原理：全A = w·金融 + (1−w)·非金融 ⇒ 金融累计==全A累计 ⇔ 金融线与"全A除金融"线重合（代数恒等）
// 历史 6 轮交汇（2008/2012/2016/2018/2022/2024）后市场反弹 25%~150%（用户参考图）
import { useEffect, useRef, useState } from 'react';
import echarts from '../lib/echarts.js';
import { api } from '../lib/api.js';

function Chart({ data, events }) {
  const ref = useRef(null);
  const chartRef = useRef(null);
  const key = data ? data.length + '_' + (data[0]?.date || '') + '_' + (data.at(-1)?.date || '') + '_' + (events || []).length : 'empty';
  useEffect(() => {
    if (!ref.current || !data || data.length < 10) return;
    if (!chartRef.current) chartRef.current = echarts.init(ref.current);
    const c = chartRef.current;
    const evMarks = (events || []).map((e) => {
      const row = data.find((x) => x.date === e.date);
      if (!row) return null;
      return { coord: [e.date, Math.min(row.cumA, row.cumF)], value: e.dir.slice(0, 6), symbolSize: 9, itemStyle: { color: '#e33' } };
    }).filter(Boolean);
    c.setOption({
      grid: { left: 44, right: 14, top: 26, bottom: 42 },
      tooltip: { trigger: 'axis', confine: true, valueFormatter: (v) => v },
      legend: { top: 0, textStyle: { fontSize: 10 }, itemWidth: 14 },
      xAxis: { type: 'category', data: data.map((x) => x.date), axisLabel: { fontSize: 9, interval: Math.max(1, Math.floor(data.length / 7)) } },
      yAxis: { type: 'value', scale: true, axisLabel: { fontSize: 9 } },
      series: [
        { name: '全A线', type: 'line', data: data.map((x) => x.cumA), showSymbol: false, lineStyle: { width: 1.4, color: '#7aa2f7' }, itemStyle: { color: '#7aa2f7' } },
        {
          name: '金融线', type: 'line', data: data.map((x) => x.cumF), showSymbol: false, lineStyle: { width: 1.4, color: '#e08a8a' }, itemStyle: { color: '#e08a8a' },
          markPoint: { data: evMarks, label: { fontSize: 9, color: '#e33', formatter: (p) => '●' } },
        },
      ],
    }, { notMerge: true });
  }, [key]);
  useEffect(() => () => { chartRef.current?.dispose?.(); chartRef.current = null; }, []);
  useEffect(() => { const f = () => chartRef.current?.resize?.(); window.addEventListener('resize', f); return () => window.removeEventListener('resize', f); }, []);
  return <div ref={ref} style={{ height: 240 }} />;
}

export default function ConvergePanel() {
  const [d, setD] = useState(null);
  useEffect(() => {
    api('converge').then((x) => x && x.ratio != null && setD(x)).catch(() => {});
  }, []);
  if (!d) return null;
  const fmtDate = (s) => (s ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}` : '—');
  return (
    <div className="panel" style={{ marginBottom: 12, borderColor: d.inBand ? 'var(--up)' : 'var(--border)' }}>
      <h3>⚖️ 金融×全A 风格收敛监测<span className="page-tag">{d.window.first?.slice(0, 4)}-{d.window.first?.slice(4, 6)} 基期 · {d.window.years} 年窗口 · {d.src === 'sina-5y' ? '新浪5年窗' : '东财全历史'}</span></h3>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', marginBottom: 8 }}>
        <div style={{ minWidth: 108, textAlign: 'center', background: 'var(--bg2, rgba(255,255,255,.04))', borderRadius: 8, padding: '6px 10px' }}>
          <div style={{ fontSize: 11, opacity: 0.7 }}>金融/全A 累计比</div>
          <div className="bold" style={{ fontSize: 20 }}>{d.ratio}</div>
        </div>
        <div style={{ minWidth: 96, textAlign: 'center', background: 'var(--bg2, rgba(255,255,255,.04))', borderRadius: 8, padding: '6px 10px' }}>
          <div style={{ fontSize: 11, opacity: 0.7 }}>距重合</div>
          <div className={'bold ' + (d.inBand ? 'up' : '')} style={{ fontSize: 20 }}>{d.gapPct >= 0 ? '+' : ''}{d.gapPct}%</div>
        </div>
        <div style={{ flex: 1, minWidth: 220 }}>
          <div className="bold" style={{ fontSize: 13 }}>{d.verdict}</div>
          <div style={{ fontSize: 11, opacity: 0.8 }}>深分化收敛事件 {d.deepEvents?.length || 0} 次 · 浅收敛 {d.events?.length || 0} 次（带内=两线累计差 ≤{d.bandPct}%）</div>
        </div>
      </div>
      <Chart data={d.lineAll} events={d.deepEvents?.length ? d.deepEvents : d.events} />
      <table className="tbl compact" style={{ marginTop: 6 }}>
        <thead><tr><th>交汇日</th><th>方向</th><th>级别</th><th>此前分化峰值</th><th>后120日全A最大反弹</th><th>后250日</th></tr></thead>
        <tbody>
          {(d.events || []).slice().reverse().map((e) => (
            <tr key={e.date} className={e.deep ? 'row-up' : ''}>
              <td className="bold">{fmtDate(e.date)}</td>
              <td style={{ fontSize: 12 }}>{e.dir}</td>
              <td>{e.deep ? <em className="lb lb-high">深收敛</em> : <em className="lb">浅</em>}</td>
              <td className="muted">{e.divDepth}%</td>
              <td className={(e.rebound120 ?? 0) > 0 ? 'up bold' : 'down'}>{e.rebound120 != null ? '+' + e.rebound120 + '%' : '—'}</td>
              <td className={(e.rebound250 ?? 0) > 0 ? 'up' : 'down'}>{e.rebound250 != null ? '+' + e.rebound250 + '%' : '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="hint" style={{ fontSize: 10 }}>
        原理：全A = w·金融 + (1−w)·非金融 ⇒ <b>金融累计=全A累计 ⇔ 金融线与"全A除金融"线重合</b>（代数恒等，免"除金融"序列）。
        参考复盘：2008 交汇后 +110% / 2012 后 +150% / 2016 后 +40% / 2018 后 +55% / 2022 后 +25% / 2024.9 后 +30%。
        深分化（峰值≥8%）后进入带内或穿越 → Bark 提醒。{d.note}
      </div>
    </div>
  );
}
