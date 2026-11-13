// 移动端溢出回归测试（静态分析，不依赖浏览器）
//
// 背景：用户反馈「手机上有些文案会超出屏幕」。根因是三层叠加：
//   1) .tbl td { white-space: nowrap } —— 桌面端为对齐好看，窄屏下必然横向溢出
//   2) 组件里 20+ 处 td/th 的 inline width:N —— CSS 覆盖不了 inline，
//      且 width 是硬约束无法被压缩，多列累加直接顶破视口
//   3) .reasons-cell 只有 min-width 没有 max-width，长文案把单元格无限撑开
// 另有两个经典陷阱：flex/grid 子项默认 min-width:auto（长内容撑宽容器）、
// 以及 .tp-reasons/.wide-card 写死 260px min-width。
//
// 这个套件把上述修复固化成断言，防止回归。
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const COMP_DIR = path.join(ROOT, 'web', 'src', 'components');
const CSS = path.join(ROOT, 'web', 'src', 'styles.css');

let pass = 0;
let fail = 0;
const ok = (cond, msg) => {
  if (cond) { pass++; console.log('  ok   ' + msg); } else { fail++; console.log('  FAIL ' + msg); }
};

const css = fs.readFileSync(CSS, 'utf8');
const jsxFiles = fs.readdirSync(COMP_DIR).filter((f) => f.endsWith('.jsx'));

// 取出手机 media query 块
const mMatch = css.match(/@media \(max-width: 768px\) \{([\s\S]*?)\n\}/);
const mobileBlock = mMatch ? mMatch[1] : '';

console.log('[1] td/th 不再使用 inline width（硬约束，窄屏无法压缩）');
{
  const bad = [];
  for (const f of jsxFiles) {
    const src = fs.readFileSync(path.join(COMP_DIR, f), 'utf8');
    const tagRe = /<(td|th)\b[^>]*>/g;
    let m;
    while ((m = tagRe.exec(src))) {
      const styleRe = /style=\{\{([^}]*)\}\}/.exec(m[0]);
      if (!styleRe) continue;
      // 去掉 maxWidth/minWidth 后，若还剩裸 width: 就是问题
      const stripped = styleRe[1].replace(/(max|min)Width\s*:/g, '');
      if (/(^|[^a-zA-Z])width\s*:/.test(stripped)) {
        bad.push(`${f}:${src.slice(0, m.index).split('\n').length}`);
      }
    }
  }
  ok(bad.length === 0, `无 inline width 的 td/th${bad.length ? '，违规：' + bad.join(', ') : ''}`);
}

console.log('[2] 手机端表格改为横向滚动，不能逐字断行（曾经的过度修复）');
{
  // 曾经的错误方案：white-space:normal + overflow-wrap:anywhere + word-break:break-word
  // 中文无空格，anywhere 会在任意字符间断行 → 每列只剩一个字宽，比溢出更难读
  ok(!/\.tbl td,\s*\.tbl th\s*\{[^}]*white-space:\s*normal/.test(mobileBlock), '不再把 td 改成 normal（避免逐字断行）');
  ok(!/\.tbl td[^{]*\{[^}]*overflow-wrap:\s*anywhere/.test(mobileBlock), 'td 不再用 overflow-wrap:anywhere（逐字断的元凶）');
  ok(!/\.tbl td[^{]*\{[^}]*word-break/.test(mobileBlock), 'td 不再用 word-break');
  ok(/\.tbl td,\s*\.tbl th\s*\{[^}]*white-space:\s*nowrap/.test(mobileBlock), 'td/th 保持 nowrap，列宽由内容决定');
  ok(/\.panel\s*\{\s*overflow-x:\s*auto/.test(mobileBlock), '.panel 可横向滚动（窄屏表格的正确解法）');
  ok(/\.tbl\s*\{\s*min-width:\s*max-content/.test(mobileBlock), '.tbl 用 min-width:max-content 按内容展开');
  // 长文案列仍然要能换行
  ok(/\.reasons-cell,\s*\.plan-action,\s*\.case-plain\s*\{[^}]*white-space:\s*normal\s*!important/.test(mobileBlock), '长文案列仍允许换行');
  // reasons-cell 还要有最小列宽：否则 5 列 nowrap 表格会把它挤到 ~48px，中文逐字竖排
  // （实测「明日关注」命中点列一字一行完全不可读）。给 110px 下限后表格自然超过面板宽度，交给 .panel 横滚。
  ok(/\.reasons-cell\s*\{[^}]*min-width:\s*1\d\dpx/.test(mobileBlock), 'reasons-cell 手机端有最小列宽（防竖排一字一行）');
}

console.log('[3] 全局兜底');
{
  ok(/overflow-x:\s*hidden/.test(css), 'body 不产生横向滚动条');
  ok(/overflow-wrap:\s*anywhere/.test(css.split('.shell')[0]), 'body 全局断词');
}

console.log('[4] flex/grid 子项 min-width 归零（默认 auto 会被长内容撑宽）');
{
  ok(/\.panel,\s*\.row2\s*>\s*\*,\s*\.ranks\s*>\s*\*,\s*\.cards\s*>\s*\*\s*\{\s*min-width:\s*0/.test(mobileBlock), 'panel/row2/ranks/cards 子项归零');
  ok(/\.tp-reasons,\s*\.wide-card\s*\{\s*min-width:\s*0\s*!important/.test(mobileBlock), '260px 写死宽度的两个类归零');
  // chip 相反：必须保留足够 min-width，否则票名（最多4汉字）被压到逐字竖排
  ok(!/\.lp-cell\s*\{\s*min-width:\s*0/.test(mobileBlock), 'lp-cell 不再被归零')
  ok(/\.stock-chip\s*\{\s*min-width:\s*8\d/.test(mobileBlock), 'stock-chip 有足够 min-width 显示票名')
  ok(/\.lp-cell\s*\{\s*min-width:\s*1\d\d/.test(mobileBlock), 'lp-cell 有足够 min-width 显示票名')
  ok(/\.stock-chip b\s*\{\s*white-space:\s*nowrap/.test(mobileBlock), 'chip 内票名不换行')
  ok(/\.score-cell\s*\{\s*min-width:\s*0\s*!important/.test(mobileBlock), '评分列归零');
}

console.log('[5] .reasons-cell 有上限（原来只有 min-width，长文案无限撑开）');
{
  ok(/\.reasons-cell\s*\{[^}]*max-width/.test(css), '桌面端有 max-width');
  ok(/\.reasons-cell\s*\{[^}]*max-width:\s*100%\s*!important/.test(mobileBlock), '手机端 max-width 100%');
}

console.log('[6] 防御性规则：万一再有人写 inline width');
{
  ok(/\.tbl td\[style\*="width"\][\s\S]{0,80}width:\s*auto\s*!important/.test(mobileBlock), 'inline width 被强制转 auto');
  ok(/\.tbl td\[style\*="max-width"\][^}]*max-width:\s*none/.test(mobileBlock), '手机端解除 inline max-width（nowrap 下内容溢出会画到相邻列——用户截图「财报公司名叠在日期上」的根因）');
}

console.log('[7] 长文案容器可换行');
{
  ok(/\.hint[^}]*overflow-wrap:\s*anywhere/.test(mobileBlock), 'hint 断词');
  ok(/\.plan-action,\s*\.case-plain\s*\{[^}]*white-space:\s*normal\s*!important/.test(mobileBlock), '计划/案例文案换行');
}

console.log('[8] 构建产物同步（若存在 dist）');
{
  const distDir = path.join(ROOT, 'web', 'dist', 'assets');
  const files = fs.existsSync(distDir) ? fs.readdirSync(distDir).filter((f) => f.endsWith('.css')) : [];
  if (!files.length) {
    console.log('  --   跳过（未构建）');
  } else {
    const built = fs.readFileSync(path.join(distDir, files[0]), 'utf8');
    ok(built.includes('white-space:normal!important'), '产物含表格换行规则');
    ok(built.includes('overflow-x:hidden'), '产物含 body 防横滚');
    ok(built.includes('min-width:0!important'), '产物含 min-width 归零');
    ok(/\.hint[^{]*\{[^}]*overflow-wrap:anywhere/.test(built), '产物含 hint 断词');
  }
}

console.log('[9] 顶部栏 + 底部固定 TabBar（2026-11-06 换方案：一级入口移到底部，顶栏不再横滑）');
{
  // 顶栏：固定在顶部、高度用 --bar-h，分隔线是下边框
  ok(/\.sidebar\s*\{[^}]*position:\s*fixed/.test(mobileBlock), '菜单栏固定顶部');
  ok(/\.sidebar\s*\{[^}]*top:\s*0/.test(mobileBlock), '菜单栏 top:0');
  ok(!/\.sidebar\s*\{[^}]*bottom:\s*0/.test(mobileBlock), '不再固定底部');
  ok(/\.sidebar\s*\{[^}]*border-bottom/.test(mobileBlock), '分隔线改为下边框（顶部栏在内容上方）');
  ok(!/\.sidebar\s*\{[^}]*border-top/.test(mobileBlock), '不再用上边框');
  // 顶栏横滑菜单整体退场（用户反馈「顶部的标签页不好滑动」）
  ok(/\.menu\s*\{\s*display:\s*none\s*!important/.test(mobileBlock), '顶栏横滑菜单整体隐藏');
  // 内容区留白与栏高同源
  ok(/\.content\s*\{[^}]*padding:\s*calc\(var\(--bar-h\)/.test(mobileBlock), '内容顶部留白用 --bar-h 计算');
  ok(!/\.content\s*\{[^}]*padding:[^}]*120px/.test(mobileBlock), '不再留 120px 底部避让');
  // 表头手机端必须 static 化：.panel 是横滚容器，sticky top:48px 会把 th 从自然位置
  // 下压 48px，不透明表头背景直接盖住第一行数据——2026-11-06 用户反馈「明日关注
  // 第一行手机看不到」的根因（实测 th.top 5389 vs 首行 row.top 5368，差 48px）
  ok(/\.tbl th\s*\{[^}]*position:\s*static/.test(mobileBlock), '手机端 th 取消吸顶（position: static）');
  ok(!/\.tbl th\s*\{[^}]*top:\s*var\(--bar-h\)/.test(mobileBlock), 'th 不再用 --bar-h 做吸顶偏移（下压盖住第一行）');
  // 三处必须同源：栏高、内容留白、表格阈值都引用变量，不写死
  ok(/:root\s*\{\s*--bar-h:\s*\d+px/.test(mobileBlock), '定义了 --bar-h 变量');
  ok(/:root\s*\{[^}]*--tabbar-h:\s*\d+px/.test(mobileBlock), '定义了 --tabbar-h 变量');
  ok(/\.sidebar\s*\{[^}]*height:\s*var\(--bar-h\)/.test(mobileBlock), '栏高用 --bar-h（固定高度，消除竞态）');
  ok(!/\.tbl th\s*\{[^}]*top:\s*\d+px/.test(mobileBlock), '表头 top 不再写死 px');
  ok(!/\.content\s*\{[^}]*padding:\s*\d+px\s+10px/.test(mobileBlock), '内容 padding-top 不再写死 px');

  // ---- 底部固定 TabBar（6 个一级入口） ----
  ok(/\.mobile-tabbar\s*\{[^}]*position:\s*fixed/.test(mobileBlock), '底部 TabBar 固定定位');
  ok(/\.mobile-tabbar\s*\{[^}]*bottom:\s*0/.test(mobileBlock), 'TabBar 在底部');
  ok(/\.mobile-tabbar\s*\{[^}]*height:\s*calc\(var\(--tabbar-h\)/.test(mobileBlock), 'TabBar 高度用 --tabbar-h（含 iOS 安全区）');
  ok(/\.mtab\s*\{[^}]*flex:\s*1\s*1\s*0/.test(mobileBlock), 'TabBar 格子均分宽度');
  ok(/\.mtab\.active\s*\{/.test(mobileBlock), '当前 tab 高亮');
  // 完整模式：底栏变「☰ 全部功能」+ 底部抽屉（18 项菜单竖排点选）
  ok(/\.mtab-wide\s*\{/.test(mobileBlock), '完整模式底栏是宽按钮');
  ok(/\.mobile-drawer\s*\{[^}]*max-height:\s*72vh/.test(mobileBlock), '完整模式菜单用底部抽屉');
  ok(/\.mobile-drawer-mask\s*\{[^}]*position:\s*fixed/.test(mobileBlock), '抽屉遮罩 fixed 全屏');
  // 浮层统一抬升避开 TabBar（铃铛/打板速览/吐司/提醒面板）——规则在媒体块末尾单独声明，断言取全量 css
  ok(/\.alert-bell\s*\{[^}]*bottom:\s*calc\(var\(--tabbar-h\)/.test(css), '铃铛浮层抬升避开 TabBar（独立规则）');
  ok(/\.ban-float\s*\{[^}]*bottom:\s*calc\(var\(--tabbar-h\)/.test(css), '打板速览浮层抬升避开 TabBar（独立规则）');
  ok(/\.ban-float-panel\s*\{[^}]*bottom:\s*calc\(var\(--tabbar-h\)/.test(css), '打板面板抬升避开 TabBar');
  ok(/\.alert-panel\s*\{[^}]*bottom:\s*calc\(var\(--tabbar-h\)/.test(css), '提醒面板抬升避开 TabBar');
  ok(/\.alert-toast\s*\{[^}]*bottom:\s*calc\(var\(--tabbar-h\)/.test(css), '吐司抬升避开 TabBar');
  // （alert-panel / alert-toast / ban-float-panel 的抬升已在上面逐条断言）
  // 防横滑误触返回手势（换方案后保留）
  ok(/overscroll-behavior-x:\s*contain/.test(mobileBlock), '防止横滑触发浏览器返回手势');
  // 顶栏腾出空间后，日期与备源角标恢复显示
  ok(/\.sidebar-foot\s*\.day,[\s\S]{0,60}\.sidebar-foot\s*\.fallback-badge\s*\{\s*display:\s*inline/.test(mobileBlock), '恢复显示日期与备源角标');
  ok(!/\.sidebar-foot\s*\.ts\s*\{\s*display:\s*none/.test(mobileBlock), '保留时间（数据新鲜度是关键信息）');
  ok(/\.brand\s*\.logo\s*\{[^}]*width:\s*2\dpx/.test(mobileBlock), 'logo 缩小成图标');
}

console.log('[10] 状态灯样式（此前 .dot/.ts/.phase/.day/.fallback-badge 完全无样式定义）');
{
  // .dot 原本是个没有 width/height 的空 div —— 实时状态灯其实从来没显示过
  ok(/\.dot\s*\{[^}]*width:\s*\d+px/.test(css), '.dot 有尺寸（否则状态灯不可见）');
  ok(/\.dot\s*\{[^}]*border-radius:\s*50%/.test(css), '.dot 是圆形');
  ok(/\.dot\.on\s*\{/.test(css), '有 .dot.on 在线态');
  ok(/\.dot\.on\s*\{[^}]*background/.test(css), '在线态有颜色');
  ok(/\.sidebar-foot\s*\.phase\s*\{/.test(css), '.phase 有样式（阶段文字可读）');
  ok(/\.fallback-badge\s*\{/.test(css), '.fallback-badge 有样式（桌面端可见）');
  ok(/\.sidebar-foot\s*\.ts\s*\{[^}]*tabular-nums/.test(css), '时间用等宽数字，刷新时不抖动');
}

console.log('');
console.log('[11] 宽表横滚提示（用户反馈龙头分层「下面的没法滑动，有遮挡」）');
{
  // .panel 有 overflow-x:auto，但视觉上看不出能左右拖，右侧内容像被屏幕裁掉
  // 用 :has() 只给含表格的面板加提示，不动任何 JSX
  ok(/\.panel:has\(>?\s*\.tbl\)::?after\s*\{/.test(mobileBlock), "有 :has() 选中含表格的面板");
  ok(/content:\s*'[^']*滑动[^']*'/.test(mobileBlock), '提示文案含「滑动」');
  ok(/\.panel:has\(>?\s*\.tbl\)::?after\s*\{[^}]*display:\s*block/.test(mobileBlock), "提示是 block（位于表格下方一行，不参与横滚）");
  ok(/\.panel:has\(>?\s*\.tbl\)::?after\s*\{[^}]*text-align:\s*center/.test(mobileBlock), "提示居中");
  ok(/\.panel:has\(>?\s*\.tbl\)::?after\s*\{[^}]*color:\s*var\(--muted\)/.test(mobileBlock), "提示用弱化色，不抢视觉");
}

console.log('[12] 横滚能力本身必须保留（提示只是辅助，不能替代能滚）');
{
  ok(/\.panel\s*\{\s*overflow-x:\s*auto/.test(mobileBlock), ".panel 仍可横向滚动");
  ok(/-webkit-overflow-scrolling:\s*touch/.test(mobileBlock), "iOS 惯性滚动仍在");
  ok(/\.tbl\s*\{\s*min-width:\s*max-content/.test(mobileBlock), "表格按内容展开（否则没有可滚的溢出量）");
  ok(/\.tbl td,\s*\.tbl th\s*\{[^}]*white-space:\s*nowrap/.test(mobileBlock), "单元格 nowrap（列宽不被压缩）");
}

console.log('');
console.log(`===== ${pass} passed, ${fail} failed =====`);
process.exit(fail ? 1 : 0);
