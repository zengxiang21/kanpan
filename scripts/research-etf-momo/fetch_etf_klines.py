# 拉取 23 只 ETF 全量前复权日线(东财,与 etfops.js 同源),落盘 JSON 供 walk-forward 研究
import json, time, urllib.request

POOL = [
    ('159915', '创业板ETF', 'A股成长宽基', False), ('588000', '科创50ETF', '芯片科技', False),
    ('588200', '科创芯片ETF', '芯片科技', False), ('512480', '半导体ETF', '芯片科技', False),
    ('159998', '计算机ETF', '软件AI', False), ('515050', '5G通信ETF', '通信算力', False),
    ('512660', '军工ETF', '军工', False), ('512010', '医药ETF', '医药', False),
    ('515030', '新能源车ETF', '新能源', False), ('512880', '证券ETF', '非银金融', False),
    ('510300', '沪深300ETF', 'A股蓝筹宽基', False), ('510500', '中证500ETF', 'A股中盘宽基', False),
    ('512890', '红利低波ETF', '红利价值', False), ('510880', '红利ETF', '红利价值', False),
    ('512800', '银行ETF', '红利价值', False), ('515220', '煤炭ETF', '能源周期', False),
    ('159928', '消费ETF', '消费', False), ('513100', '纳指ETF', '美股', False),
    ('513500', '标普500ETF', '美股', False), ('513130', '恒生科技ETF', '港股科技', False),
    ('513050', '中概互联ETF', '港股科技', False), ('518880', '黄金ETF', '黄金', True),
    ('511260', '十年国债ETF', '国债', True),
]

def secid(code):
    if code.startswith(('5', '6')): return f"1.{code}"
    return f"0.{code}"

out = {}
for code, name, cluster, haven in POOL:
    url = (f"https://push2his.eastmoney.com/api/qt/stock/kline/get?secid={secid(code)}"
           f"&klt=101&fqt=1&beg=0&end=20500101"
           f"&fields1=f1,f2,f3,f4,f5,f6&fields2=f51,f52,f53,f54,f55,f56,f57")
    req = urllib.request.Request(url, headers={'Referer': 'https://data.eastmoney.com/', 'User-Agent': 'Mozilla/5.0'})
    try:
        j = json.load(urllib.request.urlopen(req, timeout=10))
        klines = j.get('data', {}).get('klines') or []
        bars = []
        for line in klines:
            f = line.split(',')
            try:
                bars.append({'d': f[0].replace('-', ''), 'c': float(f[2]), 'h': float(f[3]), 'l': float(f[4]), 'amt': float(f[6]) or 0.0})
            except (ValueError, IndexError):
                pass
        bars = [b for b in bars if b['c'] > 0]
        out[code] = {'name': name, 'cluster': cluster, 'haven': haven, 'bars': bars}
        print(f"{name:<12} {code}  {len(bars)} bars  {bars[0]['d']}~{bars[-1]['d']}")
    except Exception as e:
        print(f"{name:<12} {code}  FAIL {e}")
    time.sleep(0.25)

with open('etf_klines.json', 'w', encoding='utf-8') as fp:
    json.dump(out, fp, ensure_ascii=False)
print('saved etf_klines.json,', len(out), 'codes')
