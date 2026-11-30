// 美联储 FOMC 追踪模块（数据源：MacroMargin 公开免费数据库 https://ocmacro.com/dashboard/fed + /api/fed-list）
// ---------------------------------------------------------------------------
// 覆盖：
//   1. 最新 FOMC 利率决议（利率区间、动作、投票比、异议票成员、声明核心变动、下次议息倒计时与静默期）
//   2. 美联储鹰鸽指数（2023 至今完整时序 + 较上次会议边际变化）
//   3. 19 位 FOMC 成员完整档案（票权轮值、点阵图立场分布推演、今年异议次数、最新原话与立场摘要）
//   4. 最新官员讲话与 FOMC 纪要动态流（中文摘要 + 直达原文）
//   5. 交易视角解读（美债/纳指/黄金/A股成长与红利风格影响）
//
// 节流与容错：30 分钟内存缓存 + server/data/fed-cache.json 落盘兜底，避免频繁请求源站。
// ---------------------------------------------------------------------------
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CACHE_FILE = path.join(__dirname, '..', 'data', 'fed-cache.json');

const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36',
  Accept: 'text/html,application/json;q=0.9,*/*;q=0.8',
};

const SOURCE_URL = 'https://ocmacro.com/dashboard/fed';
const FEED_URL = 'https://ocmacro.com/api/fed-list?limit=16';
const TTL_MS = 30 * 60_000;

const ACTION_ZH = { hold: '按兵不动', hike: '加息', cut: '降息' };
const CHAIR_ZH = { warsh: '沃什', powell: '鲍威尔', yellen: '耶伦', bernanke: '伯南克' };

// 2026-2027 FOMC 官方会议结束日（兜底计算下次议息倒计时与静默期）
const FOMC_SCHEDULE = [
  ['2026-01-27', '2026-01-28', false],
  ['2026-03-17', '2026-03-18', true],
  ['2026-04-28', '2026-04-29', false],
  ['2026-06-16', '2026-06-17', true],
  ['2026-07-28', '2026-07-29', false],
  ['2026-09-15', '2026-09-16', true],
  ['2026-10-27', '2026-10-28', false],
  ['2026-12-08', '2026-12-09', true],
  ['2027-01-26', '2027-01-27', false],
  ['2027-03-16', '2027-03-17', true],
  ['2027-04-27', '2027-04-28', false],
  ['2027-06-08', '2027-06-09', true],
  ['2027-07-27', '2027-07-28', false],
  ['2027-09-14', '2027-09-15', true],
  ['2027-10-26', '2027-10-27', false],
  ['2027-12-07', '2027-12-08', true],
];

let memCache = { at: 0, data: null };

function loadDiskCache() {
  try {
    if (!fs.existsSync(CACHE_FILE)) return null;
    const j = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8'));
    if (j && Array.isArray(j.officials) && j.officials.length) return j;
  } catch { /* ignore */ }
  return null;
}

function saveDiskCache(data) {
  try {
    fs.mkdirSync(path.dirname(CACHE_FILE), { recursive: true });
    fs.writeFileSync(CACHE_FILE, JSON.stringify(data));
  } catch { /* ignore */ }
}

/** 解码 Next.js App Router 的 self.__next_f.push RSC 负载 */
function decodeRsc(html) {
  const parts = [];
  for (const m of html.matchAll(/self\.__next_f\.push\(\[1,"((?:\\.|[^"\\])*)"\]\)/g)) {
    try {
      parts.push(JSON.parse(`"${m[1]}"`));
    } catch { /* skip malformed chunk */ }
  }
  return parts.join('');
}

/** 递归提取 React 虚拟树里的纯文本 */
function collectText(node, out = []) {
  if (node == null || typeof node === 'boolean') return out;
  if (typeof node === 'string' || typeof node === 'number') {
    out.push(String(node));
    return out;
  }
  if (Array.isArray(node)) {
    if (node[0] === '$' && node.length >= 4 && node[3] && typeof node[3] === 'object') {
      collectText(node[3].children, out);
    } else {
      for (const item of node) collectText(item, out);
    }
    return out;
  }
  if (typeof node === 'object' && 'children' in node) {
    collectText(node.children, out);
  }
  return out;
}

/** 从 FedDb_changes 节点提取「声明改了什么」逐条文本 */
function extractStatementChanges(rsc) {
  const changes = [];
  for (const line of rsc.split('\n')) {
    if (!line.includes('FedDb_changes__')) continue;
    const colon = line.indexOf(':');
    if (colon < 0) continue;
    try {
      const tree = JSON.parse(line.slice(colon + 1));
      const walk = (n) => {
        if (!Array.isArray(n)) return;
        if (n[0] === '$' && n[1] === 'li' && n[3]?.children != null) {
          const txt = collectText(n[3].children).join('').trim();
          if (txt) changes.push(txt);
          return;
        }
        if (n[0] === '$' && n[3]?.children != null) walk(n[3].children);
        else for (const x of n) walk(x);
      };
      walk(tree);
    } catch { /* ignore */ }
  }
  return changes;
}

function fmtCnDate(iso) {
  if (!iso || typeof iso !== 'string') return iso || '—';
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return iso;
  return `${Number(m[2])}月${Number(m[3])}日`;
}

function fmtBp(bp) {
  if (!Number.isFinite(bp)) return '—';
  if (bp === 0) return '0bp';
  return `${bp > 0 ? '+' : ''}${bp}bp`;
}

function hawkLabel(v) {
  if (v == null || !Number.isFinite(v)) return { label: '未知', tone: 'neutral' };
  if (v >= 2.5) return { label: '强鹰', tone: 'hawk' };
  if (v >= 0.8) return { label: '偏鹰', tone: 'hawk' };
  if (v > -0.8) return { label: '中性', tone: 'neutral' };
  if (v > -2.5) return { label: '偏鸽', tone: 'dove' };
  return { label: '强鸽', tone: 'dove' };
}

function computeNextMeeting() {
  const nowBj = new Date(Date.now() + 8 * 3600_000);
  const todayUtc = Date.UTC(nowBj.getUTCFullYear(), nowBj.getUTCMonth(), nowBj.getUTCDate());
  for (const [start, end, hasSep] of FOMC_SCHEDULE) {
    const [ey, em, ed] = end.split('-').map(Number);
    const [sy, sm, sd] = start.split('-').map(Number);
    const endUtc = Date.UTC(ey, em - 1, ed);
    const startUtc = Date.UTC(sy, sm - 1, sd);
    if (endUtc >= todayUtc) {
      const daysLeft = Math.max(0, Math.round((endUtc - todayUtc) / 86400_000));
      // 美联储静默期：会议前第二个周六起（约距会议开始前 10 天内）
      const daysToStart = Math.round((startUtc - todayUtc) / 86400_000);
      const inBlackout = daysToStart <= 10;
      return {
        start,
        end,
        label: sm === em ? `${sm}月${sd}–${ed}日` : `${sm}月${sd}日–${em}月${ed}日`,
        hasSep,
        daysLeft,
        inBlackout,
      };
    }
  }
  return null;
}

function medianOf(nums) {
  if (!nums.length) return null;
  const s = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : Math.round((s[mid - 1] + s[mid]) / 2);
}

function buildTradingImpact({ latest, hawkDove, dotSummary, nextMeeting }) {
  const hd = hawkDove?.latest;
  const hdDelta = hawkDove?.deltaVsMeeting;
  const voterMed = dotSummary?.voterMedianBp;
  const bullets = [];

  if (hd != null && hd >= 2.0) {
    bullets.push(`鹰鸽指数处于高位（${hd > 0 ? '+' : ''}${hd}${hdDelta != null ? `，较上次会议 ${hdDelta > 0 ? '+' : ''}${hdDelta}` : ''}），美联储整体偏鹰，压制美债价格与高估值纳指/成长股估值上限。`);
  } else if (hd != null && hd <= -1.5) {
    bullets.push(`鹰鸽指数明显转鸽（${hd}），宽松预期升温，利好纳指科技、黄金与 A 股高弹性成长风格。`);
  } else if (hd != null) {
    bullets.push(`鹰鸽指数温和（${hd > 0 ? '+' : ''}${hd}），政策预期分歧不大，美债与美元大概率区间震荡。`);
  }

  if (voterMed != null && voterMed > 0) {
    bullets.push(`票委全年路径中位 ${fmtBp(voterMed)}（年底目标 ${dotSummary?.voterMedianRange || '—'}），若后续通胀/非农超预期，谨防加息定价抬头带来外围波动；A 股红利低波与黄金抗震属性占优。`);
  } else if (voterMed != null && voterMed < 0) {
    bullets.push(`票委全年路径中位 ${fmtBp(voterMed)}，降息周期预期明确，利好全球流动性与科技成长估值修复。`);
  }

  if (nextMeeting) {
    bullets.push(`距下次 FOMC（${nextMeeting.label}${nextMeeting.hasSep ? '·含点阵图' : ''}）仅 ${nextMeeting.daysLeft} 天${nextMeeting.inBlackout ? '（已进入静默期，官员不再发声，行情只盯非农/CPI/PCE数据）' : ''}。`);
  }

  const stanceTag = (hd != null && hd >= 1.5) || (voterMed != null && voterMed > 0)
    ? { label: '偏鹰紧缩预期 · 控估值防美债上行', cls: 'up' }
    : (hd != null && hd <= -1.0) || (voterMed != null && voterMed < 0)
      ? { label: '偏鸽宽松预期 · 利好成长与黄金', cls: 'down' }
      : { label: '中性观望 · 紧盯数据与声明边际', cls: '' };

  return {
    stanceTag,
    bullets,
    summary: bullets[0] || `最新利率 ${latest?.range || '—'}%（${latest?.actionZh || '—'}），按数据驱动跟踪。`,
  };
}

export async function buildFedDashboard(force = false) {
  if (!force && memCache.data && Date.now() - memCache.at < TTL_MS) {
    return memCache.data;
  }

  try {
    const [html, feedJson] = await Promise.all([
      fetch(SOURCE_URL, { headers: HEADERS, signal: AbortSignal.timeout(12000) }).then((r) => {
        if (!r.ok) throw new Error(`ocmacro HTTP ${r.status}`);
        return r.text();
      }),
      fetch(FEED_URL, { headers: HEADERS, signal: AbortSignal.timeout(10000) })
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null),
    ]);

    const rsc = decodeRsc(html);
    let coreProps = null;
    let hdRaw = null;

    for (const line of rsc.split('\n')) {
      const colon = line.indexOf(':');
      if (colon < 0) continue;
      const body = line.slice(colon + 1);
      if (!coreProps && body.includes('"officials":[') && body.includes('"isVoter"')) {
        try {
          const parsed = JSON.parse(body);
          const p = parsed?.[3];
          if (Array.isArray(p?.officials) && p.officials[0]?.zh) coreProps = p;
        } catch { /* ignore */ }
      }
      if (!hdRaw && body.includes('"asOf":"') && body.includes('"ev":[')) {
        try {
          const parsed = JSON.parse(body);
          if (parsed?.[3]?.data?.asOf) hdRaw = parsed[3].data;
        } catch { /* ignore */ }
      }
    }

    if (!coreProps) throw new Error('未能从 ocmacro 解析出 FOMC 成员数据');

    const year = coreProps.year || 2026;
    const rawOfficials = coreProps.officials || [];
    const slugToZh = new Map(rawOfficials.map((o) => [o.slug, o.zh]));

    // 1. 历史与最新 FOMC 会议
    const meetings = (coreProps.meetings || []).slice(-12);
    const latestRaw = meetings[meetings.length - 1] || null;
    const prevRaw = meetings[meetings.length - 2] || null;
    const formatMeeting = (m) => {
      if (!m) return null;
      const dissenters = (m.dissenters || []).map((d) => ({
        slug: d.slug || d,
        zh: slugToZh.get(d.slug || d) || d.zh || d.slug || String(d),
        side: d.side || d.tone || null,
      }));
      // 若 dissenters 为空数组但 dissents map 有内容，补充映射
      if (!dissenters.length && m.dissents && typeof m.dissents === 'object') {
        for (const [slug, side] of Object.entries(m.dissents)) {
          dissenters.push({ slug, zh: slugToZh.get(slug) || slug, side });
        }
      }
      return {
        date: m.date,
        dateCn: fmtCnDate(m.date),
        action: m.action,
        actionZh: ACTION_ZH[m.action] || m.action,
        bp: m.bp,
        range: m.range,
        tally: m.tally,
        chair: m.chair,
        chairZh: CHAIR_ZH[m.chair] || m.chair,
        dissenters,
      };
    };

    const latestMeeting = formatMeeting(latestRaw);
    const prevMeeting = formatMeeting(prevRaw);
    const statementChanges = extractStatementChanges(rsc);
    const nextMeeting = computeNextMeeting();

    // 2. 鹰鸽指数
    let hawkDove = null;
    if (hdRaw && Array.isArray(hdRaw.ev) && hdRaw.ev.length) {
      const ev = hdRaw.ev;
      const lastPt = ev[ev.length - 1];
      const latestVal = Number(lastPt[1]);
      const lastMeetPub = hdRaw.lastMeeting?.pub != null ? Number(hdRaw.lastMeeting.pub) : null;
      const deltaVsMeeting = lastMeetPub != null ? +(latestVal - lastMeetPub).toFixed(2) : null;
      const lbl = hawkLabel(latestVal);
      // 近 240 个观测点用于前端折线图
      const series = ev.slice(-240).map(([d, v]) => [d, +Number(v).toFixed(2)]);
      hawkDove = {
        asOf: hdRaw.asOf || lastPt[0],
        asOfCn: fmtCnDate(hdRaw.asOf || lastPt[0]),
        latest: +latestVal.toFixed(2),
        label: lbl.label,
        tone: lbl.tone,
        lastMeetingDate: hdRaw.lastMeeting?.m || null,
        lastMeetingVal: lastMeetPub != null ? +lastMeetPub.toFixed(2) : null,
        deltaVsMeeting,
        series,
        meetings: (hdRaw.meetings || []).slice(-16),
      };
    }

    // 3. 19 位成员精简档案 + 立场分布统计
    const officials = rawOfficials.map((o) => {
      const stanceTag = (o.tags || []).find((t) => t.kind === 'stance') || (o.tags || [])[0] || null;
      return {
        id: o.id,
        slug: o.slug,
        zh: o.zh,
        full: o.full,
        en: o.en,
        kind: o.kind, // board | bank
        roleLabel: o.roleLabel,
        org: o.org,
        appointedBy: o.appointedBy || null,
        sinceText: o.sinceText || null,
        previousJob: o.previousJob || null,
        isVoter: !!o.isVoter,
        voter2027: !!o.votes?.['2027'],
        bp: typeof o.bp === 'number' ? o.bp : null,
        bpText: fmtBp(o.bp),
        yearEnd: typeof o.yearEnd === 'object' ? (o.yearEnd?.text || null) : (o.yearEnd || null),
        estimated: !!o.estimated,
        rank: typeof o.rank === 'number' ? o.rank : 99,
        stanceLabel: stanceTag?.label || '中性',
        stanceTone: stanceTag?.tone || 'neutral', // hawk | dove | neutral
        thisYearDissents: o.dissents?.thisYear || 0,
        thisYearHawkDissents: o.dissents?.thisYearHawk || 0,
        stance: o.stance || '',
        stanceDate: o.stanceDate || null,
        quote: o.quote?.zh || null,
        quoteDate: o.quote?.date || null,
        quoteTitle: o.quote?.title || null,
        quoteUrl: o.quote?.url || null,
      };
    });

    // 点阵图立场分档（全部 19 人 & 当年票委 12 人）
    const bucketMap = new Map();
    for (const o of officials) {
      if (o.bp == null) continue;
      if (!bucketMap.has(o.bp)) {
        bucketMap.set(o.bp, { bp: o.bp, bpText: fmtBp(o.bp), yearEnd: o.yearEnd || '—', allCount: 0, voterCount: 0, members: [] });
      }
      const b = bucketMap.get(o.bp);
      b.allCount++;
      if (o.isVoter) b.voterCount++;
      b.members.push({ zh: o.zh, isVoter: o.isVoter, estimated: o.estimated, dissents: o.thisYearDissents });
      if (!b.yearEnd || b.yearEnd === '—') b.yearEnd = o.yearEnd || '—';
    }
    const buckets = [...bucketMap.values()].sort((a, b) => a.bp - b.bp);
    const allBps = officials.map((o) => o.bp).filter((v) => v != null);
    const voterBps = officials.filter((o) => o.isVoter).map((o) => o.bp).filter((v) => v != null);
    const allMedianBp = medianOf(allBps);
    const voterMedianBp = medianOf(voterBps);
    const voterMedianRange = buckets.find((b) => b.bp === voterMedianBp)?.yearEnd || '—';
    const dissentRanking = officials
      .filter((o) => o.thisYearDissents > 0)
      .sort((a, b) => b.thisYearDissents - a.thisYearDissents)
      .map((o) => ({ zh: o.zh, org: o.org, count: o.thisYearDissents, voter2027: o.voter2027 }));

    const dotSummary = {
      year,
      totalCount: officials.length,
      voterCount: officials.filter((o) => o.isVoter).length,
      allMedianBp,
      allMedianText: fmtBp(allMedianBp),
      voterMedianBp,
      voterMedianText: fmtBp(voterMedianBp),
      voterMedianRange,
      buckets,
      dissentRanking,
    };

    // 4. 最新官员讲话 / FOMC 纪要动态
    const speeches = (feedJson?.results || []).slice(0, 14).map((item) => ({
      id: item.id,
      title: item.title,
      date: item.date || item.display?.date || null,
      dateCn: item.display?.formattedDate || fmtCnDate(item.date),
      category: item.display?.category || item.tag || '动态',
      summary: item.display?.commentText || '',
      officials: (item.display?.officials || []).map((x) => x.title?.split(' ')[0] || x.title).filter(Boolean),
      url: `https://ocmacro.com/dashboard/fed/${item.id}`,
    }));

    const tradingImpact = buildTradingImpact({ latest: latestMeeting, hawkDove, dotSummary, nextMeeting });

    const out = {
      updatedAt: Date.now(),
      source: 'MacroMargin 公开追踪数据库',
      sourceUrl: SOURCE_URL,
      year,
      latestMeeting,
      prevMeeting,
      nextMeeting,
      statementChanges,
      hawkDove,
      dotSummary,
      tradingImpact,
      officials,
      speeches,
      recentMeetings: meetings.slice(-8).reverse().map(formatMeeting),
    };

    memCache = { at: Date.now(), data: out };
    saveDiskCache(out);
    return out;
  } catch (err) {
    const fallback = memCache.data || loadDiskCache();
    if (fallback) {
      return { ...fallback, stale: true, staleReason: err.message };
    }
    throw err;
  }
}
