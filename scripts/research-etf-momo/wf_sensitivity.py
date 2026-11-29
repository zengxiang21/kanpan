# -*- coding: utf-8 -*-
# V5 参数敏感性 + 稳健性检验:ret5阈值 × ret20下限 × 过热闸保留 × 起始年份
import json, math, sys
sys.path.insert(0, '.')
from wf_research import calc_slope_r2, calc_crowd, calc_rsrs, eval_row, diversified_top, DATA, dates, idx, BARS_UPTO
from collections import OrderedDict

def build_targets_v5(rows, prev_main, ret5_min=4, ret20_floor=0, keep_overheat=True):
    risk_q, haven_q = [], []
    for r in rows:
        if not r['qualified'] and keep_overheat and (r['ret20'] is not None and r['ret20'] > 25):
            pass  # 过热闸保留,不豁免
        elif not r['qualified'] and r['aboveMa20'] and (r['ret5'] or 0) >= ret5_min and (r['ret20'] or -1) >= ret20_floor \
             and (r['crowd'] is None or r['crowd'] <= 90 or (r['ret20'] or 0) <= 18):
            r['qualified'] = True; r['block'] = None
        if r['qualified']:
            (haven_q if r['haven'] else risk_q).append(r)
    targets = []
    if risk_q:
        top2 = diversified_top(sorted(risk_q, key=lambda r: -(r['momScore'] or 0)), 2)
        slot1 = None
        if prev_main:
            old = next((r for r in risk_q if r['code'] == prev_main), None)
            new_top = top2[0] if top2 else None
            if old and new_top and new_top['code'] != prev_main:
                ratio = new_top['momScore'] / old['momScore'] if old['momScore'] > 0 else 99
                if ratio < 1.25: slot1 = old
        if slot1 is None: slot1 = top2[0] if top2 else None
        if slot1: targets.append(slot1)
        rest = [r for r in sorted(risk_q, key=lambda r: -(r['momScore'] or 0)) if r['code'] != (slot1 or {}).get('code')]
        if rest and len(targets) < 2:
            targets.append(next((r for r in rest if r['cluster'] != targets[0]['cluster']), rest[0]))
    elif haven_q:
        targets = sorted(haven_q, key=lambda r: -(r['momScore'] or 0))[:2]
    return targets

def run_v5(ret5_min, ret20_floor, keep_overheat, start):
    ds_all = [d for d in dates if d >= start]
    equity = [1.0]; n_trades = 0; prev_main = None; prev_t = set()
    for t, d in enumerate(ds_all):
        rows = []
        for code, v in DATA.items():
            bars = v['bars']
            i = idx[code].get(d)
            if i is None or i < 24: continue
            upto = bars[:i + 1]
            closes = [b['c'] for b in upto]
            r = eval_row((code, v['name'], v['cluster'], v['haven']), upto, closes, bars[i]['c'], bars[i-1]['c'])
            if r: rows.append(r)
        targets = build_targets_v5(rows, prev_main, ret5_min, ret20_floor, keep_overheat)
        prev_main = targets[0]['code'] if targets else None
        if targets and t + 1 < len(ds_all):
            dn = ds_all[t + 1]; rets = []
            for tgt in targets:
                bars = DATA[tgt['code']]['bars']
                j = idx[tgt['code']].get(dn)
                if j is not None and j > 0: rets.append(bars[j]['c'] / bars[j - 1]['c'] - 1)
            pr = sum(rets) / len(rets) if rets else 0.0
        else: pr = 0.0
        cur = {x['code'] for x in targets}
        if cur != prev_t and t + 1 < len(ds_all): n_trades += 1
        prev_t = cur
        equity.append(equity[-1] * (1 + pr))
    n = len(equity) - 1
    total = equity[-1] - 1
    ann = (equity[-1]) ** (244 / max(n, 1)) - 1
    peak = -1e9; mdd = 0.0
    for e in equity:
        peak = max(peak, e); mdd = max(mdd, 1 - e / peak)
    return total, ann, mdd, n_trades

print(f"{'参数组合':<44} {'累计':>9} {'年化':>8} {'回撤':>7} {'换仓':>5}")
for ret5_min in (3, 4, 5, 6):
    for ret20_floor in (-2, 0, 2):
        for oh in (True, False):
            tag = f"ret5≥{ret5_min} ret20≥{ret20_floor} {'过热闸留' if oh else '过热闸豁免'}"
            total, ann, mdd, tr = run_v5(ret5_min, ret20_floor, oh, '20230403')
            print(f"{tag:<44} {total*100:>8.1f}% {ann*100:>7.2f}% {mdd*100:>6.1f}% {tr:>5}")

print()
print('起始年敏感性(ret5≥4, ret20≥0, 过热闸留):')
for start in ('20230403', '20240101', '20250101', '20260101'):
    total, ann, mdd, tr = run_v5(4, 0, True, start)
    print(f"  起始 {start}: 累计 {total*100:>7.1f}%  年化 {ann*100:>6.2f}%  回撤 {mdd*100:>5.1f}%")
