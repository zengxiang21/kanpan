// 每日宏观速览：读取结构化 JSON（人工/外部流程每日落盘），供盘前页展示。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FILE = path.join(__dirname, '..', 'data', 'macro-brief.json');
const cache = { at: 0, data: null };

export function getMacroBrief(date = '') {
  if (cache.data && Date.now() - cache.at < 10 * 60 * 1000) {
    return !date || cache.data.date === date ? cache.data : null;
  }
  if (!fs.existsSync(FILE)) return null;
  let data = null;
  try { data = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { return null; }
  cache.at = Date.now();
  cache.data = data;
  return !date || data.date === date ? data : null;
}
