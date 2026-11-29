# -*- coding: utf-8 -*-
# ETF作战动量轮动 walk-forward 研究:严格复刻 etfops.js v4 口径,对比候选优化
# 口径: 20日加权OLS(权重1→2) annRet×R²;闸门: 站稳MA20/动量>0/≤500/溢价≤3%/ret20≤25/拥挤>90∧ret20>18
# 轮动: 跨集群Top2 + 25%防打脸缓冲 + 破MA20轮出;reboundWatch: !达标∧站稳MA20∧ret5≥4 Top3
# 约定: 用截至t收盘的数据决策,t→t+1 收盘价差记为持仓收益(尾盘切换口径);QDII溢价历史不可得→该闸门不生效
import json, math, sys
from collections import OrderedDict

START = sys.argv[1] if len(sys.argv) > 1 else '2023-04-01'
START = START.replace('-', '')

DATA = json.load(open('etf_klines.json', encoding='utf-8'))

# ---- etfops.js 精确复刻 ----
def calc_slope_r2(closes, win=20, weighted=True):
    if not closes or len(closes) < win: return None
    sub = [math.log(c) for c in closes[-win:]]
    n = len(sub)
    sw = swx = swy = swxx = swxy = 0.0
    for i in range(n):
        w = (1 + i / (n - 1)) if weighted else 1.0
        sw += w; swx += w * i; swy += w * sub[i]; swxx += w * i * i; swxy += w * i * sub[i]
    denom = sw * swxx - swx * swx
    if abs(denom) < 1e-12: return None
    slope = (sw * swxy - swx * swy) / denom
    intercept = (swy - slope * swx) / sw
    ym = swy / sw
    ssr = sst = 0.0
    for i in range(n):
        w = (1 + i / (n - 1)) if weighted else 1.0
        pred = intercept + slope * i
        ssr += w * (sub[i] - pred) ** 2; sst += w * (sub[i] - ym) ** 2
    r2 = max(0.0, min(1.0, 1 - ssr / sst)) if sst > 1e-12 else 0.0
    ann = (math.exp(slope * 250) - 1) * 100
    return {'ann': ann, 'r2': r2, 'score': round(ann * r2, 1)}

def calc_slope_r2_win(closes, win):
    return calc_slope_r2(closes, win=win, weighted=True)

def calc_crowd(bars):
    if not bars or len(bars) < 40: return None
    amts = [b['amt'] for b in bars[-120:] if b['amt'] > 0]
    if len(amts) < 30: return None
    avg20 = sum(amts[-20:]) / min(20, len(amts))
    below = sum(1 for v in amts if v <= avg20)
    return round(below / len(amts) * 100)

def calc_rsrs(bars, n=18, m=60):
    if not bars or len(bars) < n + 15: return None
    betas = []; last_r2 = 0.0
    start = max(n, len(bars) - m)
    for end in range(start, len(bars) + 1):
        seg = bars[end - n:end]
        sx = sy = sxx = sxy = 0.0
        for b in seg:
            sx += b['l']; sy += b['h']; sxx += b['l'] * b['l']; sxy += b['l'] * b['h']
        den = n * sxx - sx * sx
        if abs(den) < 1e-12: continue
        beta = (n * sxy - sx * sy) / den
        alpha = (sy - beta * sx) / n
        ym = sy / n
        sr = st = 0.0
        for b in seg:
            sr += (b['h'] - (alpha + beta * b['l'])) ** 2
            st += (b['h'] - ym) ** 2
        r2 = max(0.0, 1 - sr / st) if st > 1e-12 else 0.0
        betas.append(beta)
        if end == len(bars): last_r2 = r2
    if len(betas) < 10: return None
    mean = sum(betas) / len(betas)
    sd = math.sqrt(sum((b - mean) ** 2 for b in betas) / len(betas))
    if not sd > 1e-6: return None
    z = (betas[-1] - mean) / sd
    modz = round(z * last_r2, 2)
    return {'modZ': modz}

def eval_row(item, bars, closes, price, prev_close):
    if not bars or len(bars) < 25: return None
    ret5 = (price / closes[-6] - 1) * 100 if len(closes) >= 6 else None
    ret20 = (price / closes[-21] - 1) * 100 if len(closes) >= 21 else None
    ma20 = sum(closes[-20:]) / 20
    above_ma20 = price >= ma20
    reg = calc_slope_r2(closes, 20, True)
    crowd = calc_crowd(bars)
    score = reg['score'] if reg else None
    block = None
    if not above_ma20: block = '破MA20'
    elif score is None or score <= 0: block = '动量转负'
    elif score > 500: block = '斜率过热(>500)'
    elif ret20 is not None and ret20 > 25: block = '20日过热防追高'
    elif crowd is not None and crowd > 90 and (ret20 or 0) > 18: block = '拥挤防接棒'
    return {
        'code': item[0], 'name': item[1], 'cluster': item[2], 'haven': item[3],
        'price': price, 'ret5': ret5, 'ret20': ret20, 'momScore': score,
        'annRet': reg['ann'] if reg else None, 'r2': reg['r2'] if reg else None,
        'aboveMa20': above_ma20, 'crowd': crowd, 'qualified': block is None, 'block': block,
    }

def diversified_top(rows, limit=2, extra=None):
    out, seen = [], set()
    pool = list(rows) + (list(extra) if extra else [])
    for r in pool:
        if len(out) >= limit: break
        if r['code'] in seen: continue
        seen.add(r['code']); out.append(r)
    return out

def build_targets(rows, variant, prev_main=None):
    """rows: 当日全池评估;variant: 'V0'|'V1'|'V2'|'V3'|'V5';prev_main: 上日主仓code
    返回 (targets[list of row], rebound[list of row])"""
    if variant == 'V5':
        # 排名仍用 20d 加权 OLS,仅放宽入围:站稳MA20 ∧ ret5≥4 ∧ ret20≥0 → 视为达标(V 型急拉闸门豁免)
        for r in rows:
            if not r['qualified'] and r['aboveMa20'] and (r['ret5'] or 0) >= 4 and (r['ret20'] or -1) >= 0 \
               and (r['crowd'] is None or r['crowd'] <= 90 or (r['ret20'] or 0) <= 18):
                r['qualified'] = True
                r['block'] = None
    if variant in ('V1', 'V3'):
        for r in rows:
            s20 = calc_slope_r2_win([b['c'] for b in BARS_UPTO[r['code']]], 20)
            s10 = calc_slope_r2_win([b['c'] for b in BARS_UPTO[r['code']]], 10)
            if s20 and s10:
                blend = round(0.6 * s20['score'] + 0.4 * s10['score'], 1)
                r['momScore'] = blend
                r['qualified'] = r['aboveMa20'] and blend > 0 and blend <= 500 and (r['ret20'] is None or r['ret20'] <= 25) and not (r['crowd'] is not None and r['crowd'] > 90 and (r['ret20'] or 0) > 18)
            else:
                r['qualified'] = False
    risk_q = [r for r in rows if not r['haven'] and r['qualified']]
    haven_q = [r for r in rows if r['haven'] and r['qualified']]
    defensive = False  # 防御宏闸(env freeze / modZ≤-0.6)另行注入
    targets = []
    if risk_q and not defensive:
        # 主仓 25% 防打脸缓冲(镜像 rot23-state 逻辑)
        slot1 = None
        top2 = diversified_top(sorted(risk_q, key=lambda r: -(r['momScore'] or 0)), 2)
        if prev_main:
            old = next((r for r in risk_q if r['code'] == prev_main), None)
            new_top = top2[0] if top2 else None
            if old and new_top and new_top['code'] != prev_main:
                ratio = new_top['momScore'] / old['momScore'] if old['momScore'] > 0 else 99
                if ratio < 1.25:
                    slot1 = old
        if slot1 is None:
            slot1 = top2[0] if top2 else None
        targets = [slot1] if slot1 else []
        # 第2辅仓: 跨集群去重从剩余达标里选
        rest = [r for r in sorted(risk_q, key=lambda r: -(r['momScore'] or 0)) if r['code'] != (slot1 or {}).get('code')]
        if rest and len(targets) < 2:
            if not any(r['cluster'] == targets[0]['cluster'] for r in rest[:1]):
                pass
            targets.append(next((r for r in rest if r['cluster'] != targets[0]['cluster']), rest[0]))
    elif haven_q:
        targets = sorted(haven_q, key=lambda r: -(r['momScore'] or 0))[:2]
    # V2/V3: 辅仓空缺时用 reboundWatch Top1 补位
    rebound = [r for r in rows if not r['haven'] and not r['qualified'] and r['aboveMa20'] and (r['ret5'] or 0) >= 4]
    rebound.sort(key=lambda r: -(r['ret5'] or 0))
    rebound = rebound[:3]
    if variant in ('V2', 'V3') and len(targets) < 2 and rebound:
        used = {t['code'] for t in targets}
        cand = next((r for r in rebound if r['code'] not in used), None)
        if cand: targets.append(cand)
    return targets, rebound

# ---- walk-forward ----
dates = sorted({b['d'] for c in DATA.values() for b in c['bars'] if b['d'] >= START})
idx = {c: {b['d']: i for i, b in enumerate(v['bars'])} for c, v in DATA.items()}

def run(variant):
    equity = [1.0]; eq_dates = []; trades = 0; prev_main = None; prev_targets = []
    daily = OrderedDict()
    for t, d in enumerate(dates):
        rows = []
        BARS_UPTO.clear()
        for code, v in DATA.items():
            bars = v['bars']
            i = idx[code].get(d)
            if i is None or i < 24: continue
            upto = bars[:i + 1]
            closes = [b['c'] for b in upto]
            price = bars[i]['c']
            prev_close = bars[i - 1]['c'] if i > 0 else price
            r = eval_row((code, v['name'], v['cluster'], v['haven']), upto, closes, price, prev_close)
            if r: rows.append(r); BARS_UPTO[code] = upto
        targets, rebound = build_targets(rows, variant, prev_main)
        prev_main = targets[0]['code'] if targets else None
        # 组合收益: targets 等权,享受 d→下一交易日 收盘价差
        if targets and t + 1 < len(dates):
            d_next = dates[t + 1]
            rets = []
            for tgt in targets:
                bars = DATA[tgt['code']]['bars']
                j = idx[tgt['code']].get(d_next)
                if j is not None and j > 0:
                    rets.append(bars[j]['c'] / bars[j - 1]['c'] - 1)
            pr = sum(rets) / len(rets) if rets else 0.0
        else:
            pr = 0.0
        # 换仓统计:目标集变化
        cur = {x['code'] for x in targets}
        if cur != prev_targets and t + 1 < len(dates): trades += 1
        prev_targets = cur
        equity.append(equity[-1] * (1 + pr))
        eq_dates.append(d)
        daily[d] = pr
    return equity, eq_dates, trades, daily

def metrics(equity, eq_dates, trades, daily, label):
    n = len(equity) - 1
    total = equity[-1] / equity[0] - 1
    ann = (equity[-1] / equity[0]) ** (244 / max(n, 1)) - 1
    peak, mdd = -1e9, 0.0
    for e in equity:
        peak = max(peak, e); mdd = max(mdd, 1 - e / peak)
    rets = list(daily.values())
    mean = sum(rets) / n; sd = math.sqrt(sum((r - mean) ** 2 for r in rets) / n)
    sharpe = mean / sd * math.sqrt(244) if sd > 0 else 0
    print(f"{label:<22} 累计 {total*100:>8.1f}%  年化 {ann*100:>7.2f}%  最大回撤 {mdd*100:>6.1f}%  Sharpe {sharpe:>5.2f}  换仓 {trades} 次")
    return {'label': label, 'total': total, 'ann': ann, 'mdd': mdd, 'sharpe': sharpe, 'equity': equity, 'dates': eq_dates}

BARS_UPTO = {}


if __name__ == '__main__':
    print(f"区间: {dates[0]} ~ {dates[-1]}  ({len(dates)} 个交易日)\n")
    res = {}
    for v, label in [('V0', 'V0 基线(现行)'), ('V1', 'V1 动量0.6×20d+0.4×10d'), ('V2', 'V2 rebound补辅仓'), ('V3', 'V3 混合+补位'), ('V5', 'V5 闸门豁免(入围放宽)')]:
        eq, ds, tr, dl = run(v)
        res[v] = metrics(eq, ds, tr, dl, label)

    # 分年表现(V0 vs V5)
    print()
    print('分年累计:')
    years = sorted({dd[:4] for dd in res['V0']['dates']})
    for y in years:
        line = f"  {y}: "
        for v in ['V0', 'V5']:
            ds, eq = res[v]['dates'], res[v]['equity']
            vals = [(dd, e) for dd, e in zip(ds, eq) if dd[:4] == y]
            line += f"{res[v]['label'].split(' ')[0]} {((vals[-1][1]/vals[0][1])-1)*100:>7.1f}%   "
        print(line)

    print()
    # 关键 V 型反转窗口对比(区间内累计)
    WINDOWS = [('2024-09-18', '2024-10-15', '924行情'), ('2025-04-03', '2025-04-30', '关税V反转'), ('2026-11-10', '2026-11-27', '本周反转')]
    for a, b, name in WINDOWS:
        a, b = a.replace('-', ''), b.replace('-', '')
        print(f"—— {name}({a}~{b}) 区间累计:")
        for v in res:
            ds, eq = res[v]['dates'], res[v]['equity']
            vals = [(dd, e) for dd, e in zip(ds, eq) if a <= dd <= b]
            if len(vals) >= 2:
                print(f"   {res[v]['label']:<24} {((vals[-1][1]/vals[0][1])-1)*100:>8.2f}%")

    # 锚点验证: 2026-11-27 当日 momScore 复现
    print()
    d = '20261127'
    for code in ['512800', '588000', '512890']:
        v = DATA[code]
        i = idx[code][d]
        upto = v['bars'][:i + 1]
        closes = [b['c'] for b in upto]
        r = eval_row((code, v['name'], v['cluster'], v['haven']), upto, closes, v['bars'][i]['c'], v['bars'][i-1]['c'])
        print(f"锚点复现 {r['name']}: momScore={r['momScore']} r2={r['r2']} annRet={r['annRet']} ret5={r['ret5']} (线上: 银行100.8/0.8/126.8, 科创50 0/0, 红利低波17.8)")
