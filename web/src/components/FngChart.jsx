// 恐贪指数交互走势图：悬停/触摸/点击显示当日数值与档位
// - mousemove/touchmove：十字光标 + 气泡（日期/数值/五档）
// - click/tap：钉住气泡（再点取消），手机可点看具体某一天
// - 分区底色：恐惧区(<25) / 中性区(25-75) / 贪婪区(>75)
import { useRef, useState } from 'react';

const TIER_COLORS = { 极度恐惧: '#16a34a', 恐惧: '#65a30d', 中性: '#ca8a04', 贪婪: '#ea580c', 极度贪婪: '#dc2626' };

function tierOf(v) {
  if (v < 25) return '极度恐惧';
  if (v < 45) return '恐惧';
  if (v < 55) return '中性';
  if (v < 75) return '贪婪';
  return '极度贪婪';
}

export default function FngChart({ points, height = 110, color = 'var(--accent)' }) {
  const svgRef = useRef(null);
  const [hover, setHover] = useState(null); // { i, x, y }
  const [pinned, setPinned] = useState(null);

  if (!points || points.length < 2) {
    return <div className="muted" style={{ fontSize: 12 }}>暂无走势数据</div>;
  }

  const W = 320;
  const H = height;
  const padL = 6;
  const padR = 6;
  const iw = W - padL - padR;
  const vals = points.map((p) => p[1]);
  const min = Math.min(...vals);
  const max = Math.max(...vals);
  const span = max - min || 1;
  const step = iw / (points.length - 1);
  const xOf = (i) => padL + i * step;
  const yOf = (v) => H - 8 - ((v - min) / span) * (H - 20);

  const linePath = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${xOf(i).toFixed(1)},${yOf(p[1]).toFixed(1)}`).join(' ');
  const areaPath = `${linePath} L${xOf(points.length - 1).toFixed(1)},${H} L${padL},${H} Z`;

  const last = points[points.length - 1];
  const minIdx = vals.indexOf(min);
  const maxIdx = vals.indexOf(max);

  const locate = (clientX) => {
    const svg = svgRef.current;
    if (!svg) return null;
    const rect = svg.getBoundingClientRect();
    const px = ((clientX - rect.left) / rect.width) * W;
    const i = Math.max(0, Math.min(points.length - 1, Math.round((px - padL) / step)));
    return { i, x: xOf(i), y: yOf(points[i][1]) };
  };

  const onMove = (e) => {
    const p = locate(e.touches ? e.touches[0].clientX : e.clientX);
    if (p) setHover(p);
  };
  const onLeave = () => setHover(null);
  const onClick = () => {
    if (!hover) return;
    setPinned((cur) => (cur && cur.i === hover.i ? null : hover));
  };

  const active = pinned || hover;
  const activePoint = active ? points[active.i] : null;
  const activeTier = activePoint ? tierOf(activePoint[1]) : null;

  const clampY = (val) => Math.max(0, Math.min(H, yOf(val)));
  const y75 = clampY(75);
  const y25 = clampY(25);

  return (
    <div style={{ position: 'relative' }}>
      <svg
        ref={svgRef}
        viewBox={`0 0 ${W} ${H}`}
        width="100%"
        height={H}
        style={{ display: 'block', cursor: 'crosshair', touchAction: 'none' }}
        onMouseMove={onMove}
        onMouseLeave={onLeave}
        onTouchStart={onMove}
        onTouchMove={onMove}
        onClick={onClick}
      >
        {/* 分区底色：上方 >75 为贪婪红区，下方 <25 为恐惧绿区（严格钳制在画布内） */}
        {y75 > 0 && <rect x={padL} y={0} width={iw} height={y75} fill="#dc2626" opacity="0.08" />}
        {y25 < H && <rect x={padL} y={y25} width={iw} height={H - y25} fill="#16a34a" opacity="0.08" />}
        {/* 参考线：仅绘制落入当前值域内的 25 / 50 / 75 基准线 */}
        {[25, 50, 75].map((t) => {
          const yy = yOf(t);
          if (yy < 4 || yy > H - 4) return null;
          return (
            <line key={t} x1={padL} x2={W - padR} y1={yy} y2={yy} stroke="var(--border)" strokeWidth="0.5" strokeDasharray={t === 50 ? '' : '2,2'} />
          );
        })}
        <path d={areaPath} fill={color} opacity="0.10" />
        <path d={linePath} fill="none" stroke={color} strokeWidth="1.5" />
        {/* 最低/最高点标记 */}
        <circle cx={xOf(minIdx)} cy={yOf(min)} r="2.5" fill="#16a34a" />
        <text x={xOf(minIdx)} y={Math.max(9, yOf(min) - 5)} fontSize="8" fill="#16a34a" textAnchor="middle">低{min}</text>
        <circle cx={xOf(maxIdx)} cy={yOf(max)} r="2.5" fill="#dc2626" />
        <text x={xOf(maxIdx)} y={Math.max(9, yOf(max) - 5)} fontSize="8" fill="#dc2626" textAnchor="middle">高{max}</text>
        {/* 末值 */}
        <circle cx={xOf(points.length - 1)} cy={yOf(last[1])} r="3" fill={color} />
        <text x={W - padR} y={11} fontSize="10" fill="var(--muted)" textAnchor="end">{last[1]}</text>
        {/* 悬停十字光标 */}
        {active && (
          <>
            <line x1={active.x} x2={active.x} y1={0} y2={H} stroke="var(--accent)" strokeWidth="0.8" strokeDasharray="3,2" />
            <circle cx={active.x} cy={active.y} r="4" fill="var(--accent)" stroke="#0d1117" strokeWidth="1" />
          </>
        )}
      </svg>
      {/* 气泡：悬停或钉住时显示 */}
      {active && activePoint && (
        <div
          className="fng-tip"
          style={{
            left: `${(active.x / W) * 100}%`,
            transform: active.x > W * 0.6 ? 'translateX(-110%)' : 'translateX(10%)',
          }}
        >
          <b style={{ color: TIER_COLORS[activeTier] }}>{activePoint[1]} · {activeTier}</b>
          <small>{activePoint[0]}{pinned ? ' · 已钉住(点击取消)' : ' · 点击钉住'}</small>
        </div>
      )}
      <div className="fng-tip-dates">
        <span>{points[0][0]}</span>
        <span>{points[points.length - 1][0]}</span>
      </div>
    </div>
  );
}
