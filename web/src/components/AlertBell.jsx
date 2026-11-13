// 盘中预警 + 纪律提醒中心：轮询 /api/alerts 与 /api/discipline，命中即时吐司 + 声音 + 浏览器通知
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, CLOUD, postApi } from '../lib/api.js';

const TYPE_LABEL = { bigorder: '大单', zhaban: '炸板', zt: '涨停', watch: '自选', ice: '冰点', market: '大盘' };
const LEVEL_CLS = { hot: 'alert-hot', warn: 'alert-warn', info: 'alert-info' };
const fmtTime = (ts) => new Date(ts).toLocaleTimeString('zh-CN', { hour12: false, timeZone: 'Asia/Shanghai' });
const LIVE_LABEL = { armed: '布防中', triggered: '已触发', na: '需录入', cleared: '已解除', off: '休市' };

export default function AlertBell() {
  const [tab, setTab] = useState('alert');
  const [alerts, setAlerts] = useState([]);
  const [disc, setDisc] = useState({ rules: [], alerts: [], trades: [] });
  const [open, setOpen] = useState(false);
  const [toast, setToast] = useState(null);
  const [perm, setPerm] = useState(() => ('Notification' in window ? Notification.permission : 'unsupported'));
  const [tradeForm, setTradeForm] = useState({ code: '', name: '', side: 'buy', cost: '', pnl: '' });
  const seenA = useRef(0);
  const seenD = useRef(0);
  const openedAt = useRef(Date.now());
  const notified = useRef(new Set());
  const audioRef = useRef(null);

  // 懒创建：浏览器策略要求 AudioContext 必须在「可信用户手势」后才可启动。
  // 页面加载即 new 会产生 autoplay 警告；脚本触发的 click（isTrusted=false）同样不算。
  // 因此只在首次真实 pointerdown/keydown 时创建，既保留蜂鸣又让控制台无警告。
  useEffect(() => {
    const init = (e) => {
      if (!e.isTrusted) return;
      try {
        if (!audioRef.current) audioRef.current = new (window.AudioContext || window.webkitAudioContext)();
        if (audioRef.current?.state === 'suspended') audioRef.current.resume();
      } catch { /* 不支持 */ }
      window.removeEventListener('pointerdown', init, true);
      window.removeEventListener('keydown', init, true);
    };
    window.addEventListener('pointerdown', init, true);
    window.addEventListener('keydown', init, true);
    return () => {
      window.removeEventListener('pointerdown', init, true);
      window.removeEventListener('keydown', init, true);
    };
  }, []);
  const beep = () => {
    try {
      // 只有用户已点过铃铛（手势）后才有可用 context；否则静默，靠吐司/通知/手机推送兜底
      const c = audioRef.current; if (!c) return;
      if (c.state === 'suspended') c.resume();
      const o = c.createOscillator(); const g = c.createGain();
      o.connect(g); g.connect(c.destination); o.frequency.value = 880;
      g.gain.setValueAtTime(0.001, c.currentTime);
      g.gain.exponentialRampToValueAtTime(0.22, c.currentTime + 0.01);
      g.gain.exponentialRampToValueAtTime(0.001, c.currentTime + 0.25);
      o.start(); o.stop(c.currentTime + 0.26);
    } catch { /* 忽略 */ }
  };

  // 预警流
  useEffect(() => {
    const load = async () => {
      try {
        const d = await api('alerts');
        if (!d || d.error) return;
        const fresh = d.alerts || [];
        setAlerts(fresh);
        const newer = fresh.filter((a) => a.ts > seenA.current);
        if (seenA.current > 0 && newer.length) {
          const top = newer[0];
          setToast(top);
          setTimeout(() => setToast((cur) => (cur && cur.id === top.id ? null : cur)), 6000);
          if ((top.level === 'warn' || top.level === 'hot') && perm === 'granted' && !notified.current.has(top.id)) {
            notified.current.add(top.id);
            try { new Notification(top.title, { body: top.body, tag: top.id }); } catch { /* 部分浏览器不支持 */ }
          }
        }
        if (fresh.length) seenA.current = Math.max(seenA.current, ...fresh.map((a) => a.ts));
      } catch { /* 网络波动下轮重试 */ }
    };
    load();
    if (CLOUD) return;
    const t = setInterval(load, 15_000);
    return () => clearInterval(t);
  }, [perm]);

  // 纪律引擎
  const loadDisc = useCallback(async () => {
    try {
      const d = await api('discipline');
      if (!d) return;
      setDisc(d);
      const arr = d.alerts || [];
      const newer = arr.filter((a) => a.ts > seenD.current);
      if (seenD.current > 0 && newer.length) {
        const top = newer[newer.length - 1];
        setToast(top);
        setTimeout(() => setToast((cur) => (cur && cur.id === top.id ? null : cur)), 6000);
        beep();
        if (perm === 'granted' && !notified.current.has(top.id)) {
          notified.current.add(top.id);
          try { new Notification(top.title, { body: top.body, tag: top.id }); } catch { /* 不支持 */ }
        }
      }
      if (arr.length) seenD.current = Math.max(seenD.current, ...arr.map((a) => a.ts));
    } catch { /* 网络波动 */ }
  }, [perm]);
  useEffect(() => {
    loadDisc();
    if (CLOUD) return;
    const t = setInterval(loadDisc, 15_000);
    return () => clearInterval(t);
  }, [loadDisc]);

  const unread = alerts.filter((a) => a.ts > openedAt.current).length
    + (disc.alerts || []).filter((a) => a.ts > openedAt.current).length;

  const askPerm = () => {
    if ('Notification' in window && Notification.permission === 'default') {
      Notification.requestPermission().then(setPerm);
    }
  };
  const toggle = () => {
    setOpen((o) => !o);
    openedAt.current = Date.now();
    // 真实点击的 pointerdown 已在上面初始化音频；这里仅兜底恢复（CDP 脚本点击无 context 时静默）
    if (audioRef.current?.state === 'suspended') audioRef.current.resume();
  };

  const submitTrade = async (e) => {
    e.preventDefault();
    const code = (tradeForm.code || '').trim();
    if (!/^\d{6}$/.test(code)) { alert('请输入6位股票代码'); return; }
    try {
      await postApi('discipline/trade', {
        code, name: tradeForm.name.trim(), side: tradeForm.side,
        cost: tradeForm.cost === '' ? null : Number(tradeForm.cost),
        pnl: tradeForm.pnl === '' ? null : Number(tradeForm.pnl),
      });
      setTradeForm({ code: '', name: '', side: 'buy', cost: '', pnl: '' });
      loadDisc();
    } catch (err) { alert('录入失败：' + (err?.message || err)); }
  };

  return (
    <>
      <button className="alert-bell" title="盘中预警 / 纪律提醒" onClick={toggle}>
        🔔
        {unread > 0 && <em>{unread > 99 ? '99+' : unread}</em>}
      </button>

      {toast && (
        <div className={`alert-toast ${LEVEL_CLS[toast.level] || ''}`} onClick={() => setToast(null)}>
          <b>{toast.title}</b>
          <small>{toast.body}</small>
        </div>
      )}

      {open && (
        <div className="alert-panel">
          <div className="alert-panel-head">
            <b>盘中提醒</b>
            <span className="muted">近 30 分钟 · 15 秒刷新</span>
            {perm === 'default' && <button className="mini" onClick={askPerm}>开启浏览器推送</button>}
            {perm === 'granted' && <span className="muted">推送已开</span>}
          </div>

          <div className="disc-tabbar">
            <button className={tab === 'alert' ? 'active' : ''} onClick={() => setTab('alert')}>预警</button>
            <button className={tab === 'disc' ? 'active' : ''} onClick={() => setTab('disc')}>纪律</button>
          </div>

          {tab === 'alert' && (
            <>
              <div className="alert-list">
                {alerts.length === 0 && <div className="empty">暂无预警（交易时段持续监控炸板/涨停/自选异动/冰点）</div>}
                {alerts.map((a) => (
                  <div key={a.id} className={`alert-row ${LEVEL_CLS[a.level] || ''}`}>
                    <span className="alert-type">{TYPE_LABEL[a.type] || a.type}</span>
                    <div className="alert-body"><b>{a.title}</b><small>{a.body}</small></div>
                    <span className="alert-ts">{fmtTime(a.ts)}</span>
                  </div>
                ))}
              </div>
              <div className="hint">炸板/涨停/自选（涨幅分档·量比）/冰点/涨停家数里程碑/大单（分钟放量推断）；同一事件 10 分钟去重</div>
            </>
          )}

          {tab === 'disc' && (
            <>
              <div className="disc-list">
                {disc.rules.map((r) => (
                  <div key={r.id} className="disc-row">
                    <span className={`disc-badge ${r.live}`}>{LIVE_LABEL[r.live] || r.live}</span>
                    <div className="dr-trigger">{r.trigger}</div>
                    <div className="dr-action">→ {r.action}</div>
                    <div className="dr-detail">{r.detail}</div>
                    {r.live === 'na' && <div className="disc-na-tip">需在下方录入今日交易后才生效</div>}
                    {r.live === 'off' && <div className="disc-na-tip">非交易时段 · 开盘后自动布防</div>}
                  </div>
                ))}
              </div>

              {(disc.alerts || []).length > 0 && (
                <div className="alert-list" style={{ marginTop: 8 }}>
                  <div className="k" style={{ fontSize: 12, marginBottom: 4 }}>今日触发记录</div>
                  {disc.alerts.slice(0, 12).map((a) => (
                    <div key={a.id} className="alert-row alert-warn">
                      <span className="alert-type">纪律</span>
                      <div className="alert-body"><b>{a.title}</b><small>{a.body}</small></div>
                      <span className="alert-ts">{fmtTime(a.ts)}</span>
                    </div>
                  ))}
                </div>
              )}

              <form className="disc-trade" onSubmit={submitTrade}>
                <div className="k" style={{ fontSize: 12, margin: '4px 0' }}>录入今日交易（解锁「止损 / 连亏」两条纪律）</div>
                <div>
                  <input placeholder="代码" value={tradeForm.code} onChange={(e) => setTradeForm({ ...tradeForm, code: e.target.value })} />
                  <select value={tradeForm.side} onChange={(e) => setTradeForm({ ...tradeForm, side: e.target.value })}>
                    <option value="buy">买入</option>
                    <option value="sell">卖出</option>
                  </select>
                  <input placeholder="成本(买)" value={tradeForm.cost} onChange={(e) => setTradeForm({ ...tradeForm, cost: e.target.value })} />
                  <input placeholder="盈亏%" value={tradeForm.pnl} onChange={(e) => setTradeForm({ ...tradeForm, pnl: e.target.value })} />
                  <button className="mini primary" type="submit">录入</button>
                </div>
              </form>
              {(disc.trades || []).length > 0 && (
                <div className="disc-trade" style={{ borderTop: 'none' }}>
                  {disc.trades.map((t) => (
                    <div key={t.id} className="disc-trade-row">
                      <span>{t.name || t.code} · {t.side === 'buy' ? '买' : '卖'} · 成本 {t.cost ?? '-'}</span>
                      <span className={t.pnl == null ? '' : t.pnl >= 0 ? 'pnl-up' : 'pnl-down'}>{t.pnl == null ? '未填盈亏' : (t.pnl > 0 ? '+' : '') + t.pnl + '%'}</span>
                    </div>
                  ))}
                </div>
              )}
              <div className="hint">命中纪律会弹提示 + 蜂鸣 + 浏览器通知（需授权）。「需录入」规则在录入交易后自动布防。</div>
            </>
          )}
        </div>
      )}
    </>
  );
}
