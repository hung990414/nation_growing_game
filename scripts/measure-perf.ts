// 量測效能並寫入 reports/perf.json（供報告頁呈現）：
// 1) Node 生成時間（128/192/256，各 20 次）
// 2) Playwright 三引擎 headless 冒煙：雜湊一致性 + 拖曳/縮放幀率
// WebKit 為模擬測試，非實機 Safari（GDD §2.6）。重跑：npm run build && npm run perf
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium, firefox, webkit, type BrowserType } from '@playwright/test';
import { generateMap } from '../src/sim/map.js';

const generationMs: Record<string, { avg: number; min: number; max: number }> = {};
for (const size of [128, 192, 256]) {
  const times: number[] = [];
  for (let i = 0; i < 20; i++) {
    const t0 = performance.now();
    generateMap(`perf-${i}`, size);
    times.push(performance.now() - t0);
  }
  generationMs[String(size)] = {
    avg: times.reduce((a, b) => a + b, 0) / times.length,
    min: Math.min(...times),
    max: Math.max(...times),
  };
  console.log(`生成 ${size}x${size}: 平均 ${generationMs[String(size)]?.avg.toFixed(1)} ms`);
}

const PORT = 4173;
const server: ChildProcess = spawn(
  'npm',
  ['run', 'preview', '--', '--host', '127.0.0.1', '--port', String(PORT)],
  { stdio: 'ignore', detached: true },
);

async function waitForServer(): Promise<void> {
  for (let i = 0; i < 60; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/`);
      if (res.ok) return;
    } catch {
      // 尚未啟動
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error('preview server 啟動逾時');
}

interface BrowserResult {
  engine: string;
  note: string;
  hash: string;
  fps: number;
}

const browsers: BrowserResult[] = [];
const failures: string[] = [];
try {
  await waitForServer();
  const engines: Array<{ name: string; note: string; type: BrowserType }> = [
    { name: 'Chromium', note: 'Playwright headless', type: chromium },
    { name: 'Firefox', note: 'Playwright headless', type: firefox },
    { name: 'WebKit', note: 'WebKit 模擬測試，非實機 Safari', type: webkit },
  ];
  for (const { name, note, type } of engines) {
    try {
      const browser = await type.launch({ timeout: 30000 });
      const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
      await page.goto(`http://127.0.0.1:${PORT}/`);
      await page.waitForFunction(
        () => (window as unknown as { __nationGame?: unknown }).__nationGame !== undefined,
      );
      const hash = await page.evaluate(() =>
        (window as unknown as { __nationGame: { getHash: () => string } }).__nationGame.getHash(),
      );
      // 模擬拖曳+縮放期間量測 rAF 幀率（2 秒）
      const fps = (await page.evaluate(`(async () => {
        const canvas = document.getElementById('map-canvas');
        const rect = canvas.getBoundingClientRect();
        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height / 2;
        canvas.dispatchEvent(new PointerEvent('pointerdown', { clientX: cx, clientY: cy, pointerId: 1, bubbles: true }));
        let frames = 0;
        const start = performance.now();
        await Promise.race([
          new Promise((resolve) => setTimeout(resolve, 4000)),
          new Promise((resolve) => {
            const tick = () => {
              frames++;
              const t = performance.now() - start;
              canvas.dispatchEvent(new PointerEvent('pointermove', {
                clientX: cx + Math.sin(t / 300) * 120,
                clientY: cy + Math.cos(t / 300) * 80,
                pointerId: 1, bubbles: true,
              }));
              if (t % 500 < 17) {
                canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: -120, clientX: cx, clientY: cy, bubbles: true, cancelable: true }));
              }
              if (t < 2000) requestAnimationFrame(tick);
              else resolve();
            };
            requestAnimationFrame(tick);
          }),
        ]);
        canvas.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1, bubbles: true }));
        return frames / Math.max(0.001, (performance.now() - start) / 1000);
      })()`)) as number;
      browsers.push({ engine: name, note, hash, fps });
      console.log(`${name}: hash=${hash} fps=${fps.toFixed(1)}`);
      await browser.close();
    } catch (err) {
      const msg = err instanceof Error ? err.message.split('\n')[0] : String(err);
      failures.push(`${name}: ${msg}`);
      console.log(`${name}: 量測失敗 — ${msg}`);
    }
  }
} finally {
  if (server.pid) {
    try { process.kill(-server.pid, 'SIGTERM'); } catch { server.kill(); }
  }
}

mkdirSync('reports', { recursive: true });
writeFileSync(
  'reports/perf.json',
  JSON.stringify(
    {
      environment: `Node ${process.version} / ${process.platform} ${process.arch}（headless 瀏覽器，VM 環境）`,
      generationMs,
      browsers,
      failures,
    },
    null,
    2,
  ),
);
console.log('已寫入 reports/perf.json');
