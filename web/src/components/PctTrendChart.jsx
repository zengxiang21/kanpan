// 每日百分位走势图：全历史分区底色（绿=出清区 0-20，红=高位区 80-100）
// points: [[date, pct], ...]
export default function PctTrendChart({ points, height = 140 }) {
  if (!points || points.length < 2) return <div className="muted" style={{ fontSize: 12 }}>暂无百分位走势数据</div>;
  const W = 300, H = height, padL = 24, padR = 30, padT = 8, padB = 16;
  const iw = W - padL - padR, ih = H - padT - padB;
  const y = (v) => padT + (1 - v / 100) * ih;
  const step = iw / (points.length - 1);
  const d = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${(padL + i * step).toFixed(1)},${y(p[1]).toFixed(1)}`).join(' ');
  const last = points[points.length - 1];
  const first = points[0];
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H} style={{ display: 'block' }}>
      <rect x={padL} y={y(100)} width={iw} height={y(80) - y(100)} fill="var(--up)" opacity="0.10" />
      <rect x={padL} y={y(20)} width={iw} height={y(0) - y(20)} fill="var(--down)" opacity="0.10" />
      <text x={padL + 2} y={y(90) + 3} fontSize="8" fill="var(--up)">高位区 80-100</text>
      <text x={padL + 2} y={y(10) + 3} fontSize="8" fill="var(--down)">出清区 0-20</text>
      {[0, 20, 50, 80, 100].map((v) => (
        <g key={v}>
          <line x1={padL} x2={W - padR} y1={y(v)} y2={y(v)} stroke="var(--border)" strokeWidth="0.5" strokeDasharray={v === 50 ? '' : '2,2'} />
          <text x={2} y={y(v) + 3} fontSize="8" fill="var(--muted)">{v}</text>
        </g>
      ))}
      <path d={d} fill="none" stroke="var(--accent)" strokeWidth="1.4" />
      <circle cx={padL + (points.length - 1) * step} cy={y(last[1])} r="2.6" fill="var(--accent)" />
      <text x={W - padR + 3} y={y(last[1]) + 3} fontSize="10" fill="var(--accent)">{last[1]}%</text>
      <text x={padL} y={H - 4} fontSize="8" fill="var(--muted)">{first[0].slice(2)}</text>
      <text x={W - padR} y={H - 4} textAnchor="end" fontSize="8" fill="var(--muted)">{last[0].slice(2)}</text>
    </svg>
  );
}
