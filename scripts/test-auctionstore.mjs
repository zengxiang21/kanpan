// 竞价存档单测：node scripts/test-auctionstore.mjs
// 覆盖语义：竞价中可覆盖（渐进存档），定稿后不覆盖（每日定稿一次）
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { saveAuctionSnapshot, getAuctionByDate, listAuctionDates } from '../server/src/auctionstore.js';

let pass = 0, fail = 0;
function eq(actual, expected, label) {
  if (actual === expected) { pass++; console.log(`  ok   ${label} => ${actual}`); }
  else { fail++; console.log(`  FAIL ${label} => got "${actual}", want "${expected}"}`); }
}

const DATE = '20991104'; // 未来日期，绝不碰真实存档
const FILE = path.join('C:/Users/Administrator/.zcode/workspace/draft-ca856cf0-c06d-4726-b997-0898f0364349/server/data/auction', `${DATE}.json`);
fs.rmSync(FILE, { force: true });
const restore = () => { try { fs.rmSync(FILE, { force: true }); } catch {} };
process.on('exit', restore);

const payload = (n, savedAt) => ({ date: DATE, savedAt, mode: 'auction', rows: Array.from({ length: n }, (_, i) => ({ code: '00' + i })), directions: [] });

console.log('\n[1] 首次保存成功');
eq(saveAuctionSnapshot(DATE, payload(3, 1000)), true, '首次保存返回 true');
eq(getAuctionByDate(DATE)?.rows.length, 3, '读出 3 行');

console.log('\n[2] 默认不覆盖（定稿后锁定）');
eq(saveAuctionSnapshot(DATE, payload(9, 2000)), false, '重复保存被拒');
eq(getAuctionByDate(DATE)?.rows.length, 3, '内容未被篡改');

console.log('\n[3] overwrite=true 可覆盖（竞价中渐进存档）');
eq(saveAuctionSnapshot(DATE, payload(7, 3000), true), true, '覆盖保存返回 true');
eq(getAuctionByDate(DATE)?.rows.length, 7, '内容已更新为 7 行');
eq(getAuctionByDate(DATE)?.savedAt, 3000, 'savedAt 更新');

console.log('\n[4] 坏日期拒绝');
eq(saveAuctionSnapshot('2026-11-04', payload(1, 1), true), false, '非 yyyyMMdd 拒绝');
eq(getAuctionByDate('20999999'), null, '不存在日期返回 null');
eq(listAuctionDates().includes(DATE), true, '测试日期在列表（进程退出时清理）');

console.log(`\n===== ${pass} passed, ${fail} failed =====`);
process.exit(fail ? 1 : 0);
