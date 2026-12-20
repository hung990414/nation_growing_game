import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// GDD §2.3：模擬核心禁用 Math 超越函式、Math.random、Date，以自動掃描強制執行。
const BANNED = [
  'Math.sin', 'Math.cos', 'Math.tan',
  'Math.asin', 'Math.acos', 'Math.atan', 'Math.atan2',
  'Math.sinh', 'Math.cosh', 'Math.tanh',
  'Math.exp', 'Math.expm1', 'Math.log', 'Math.log2', 'Math.log10', 'Math.log1p',
  'Math.pow', 'Math.sqrt', 'Math.cbrt', 'Math.hypot',
  'Math.random',
  'Date.now', 'new Date',
  'performance.now',
];

function listTsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listTsFiles(path));
    else if (entry.name.endsWith('.ts')) out.push(path);
  }
  return out;
}

describe('模擬核心禁用函式掃描（GDD §2.3）', () => {
  it('src/sim/ 不含任何禁用函式', () => {
    const files = listTsFiles(join(process.cwd(), 'src/sim'));
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const content = readFileSync(file, 'utf8');
      for (const banned of BANNED) {
        expect(content.includes(banned), `${file} 含禁用函式 ${banned}`).toBe(false);
      }
    }
  });

  it('src/sim/ 不依賴 DOM', () => {
    const files = listTsFiles(join(process.cwd(), 'src/sim'));
    for (const file of files) {
      const content = readFileSync(file, 'utf8');
      expect(/\bdocument\b|\bwindow\b|Canvas/.test(content), `${file} 依賴 DOM`).toBe(false);
    }
  });
});
