// 產生 reports/milestone-1-report.html：單一自包含 HTML，無外部資源。
// 數據來自實際生成 50 個種子的統計；效能數據若 reports/perf.json 存在則一併呈現。
// 重跑：npm run report
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { generateMap, PARAM_VERSION } from '../src/sim/map.js';

const SEEDS = Array.from({ length: 50 }, (_, i) => `batch-${i}`);
const SIZE = 192;

interface Row {
  seed: string;
  hash: string;
  retries: number;
  land: number;
  largest: number;
  habitable: number;
  river: number;
  biomes: number;
  genMs: number;
}

const rows: Row[] = [];
const biomeTotals: Record<string, number> = {};
for (const seed of SEEDS) {
  const t0 = performance.now();
  const map = generateMap(seed, SIZE);
  const genMs = performance.now() - t0;
  rows.push({
    seed,
    hash: map.hash,
    retries: map.retries,
    land: map.stats.landRatio * 100,
    largest: map.stats.largestLandmassRatio * 100,
    habitable: map.stats.habitableRatio * 100,
    river: map.stats.riverCells,
    biomes: Object.keys(map.stats.biomeCounts).length,
    genMs,
  });
  for (const [name, count] of Object.entries(map.stats.biomeCounts)) {
    biomeTotals[name] = (biomeTotals[name] ?? 0) + count;
  }
}

function range(values: number[], digits = 1): string {
  const min = Math.min(...values);
  const max = Math.max(...values);
  const avg = values.reduce((a, b) => a + b, 0) / values.length;
  return `${min.toFixed(digits)} – ${max.toFixed(digits)}（平均 ${avg.toFixed(digits)}）`;
}

const sample = generateMap('dumpling', SIZE);
const sampleData = {
  size: sample.size,
  biome: Array.from(sample.biome),
  river: Array.from(sample.river),
  habitability: Array.from(sample.habitability),
};

let perfHtml = '<p>尚無瀏覽器效能數據（執行 <code>npm run perf</code> 後重跑本報告）。</p>';
const perfPath = 'reports/perf.json';
if (existsSync(perfPath)) {
  const perf = JSON.parse(readFileSync(perfPath, 'utf8')) as {
    environment: string;
    generationMs: Record<string, { avg: number; min: number; max: number }>;
    browsers: Array<{ engine: string; note: string; hash: string; fps: number }>;
    failures?: string[];
  };
  const genRows = Object.entries(perf.generationMs)
    .map(([size, v]) => `<tr><td>${size}×${size}</td><td>${v.avg.toFixed(1)}</td><td>${v.min.toFixed(1)}</td><td>${v.max.toFixed(1)}</td></tr>`)
    .join('');
  const browserRows = perf.browsers
    .map((b) => `<tr><td>${b.engine}</td><td>${b.note}</td><td><code>${b.hash}</code></td><td>${b.fps.toFixed(1)}</td></tr>`)
    .join('');
  perfHtml = `
    <p>量測環境：${perf.environment}</p>
    <h3>Node 生成時間（ms，20 次）</h3>
    <table><tr><th>尺寸</th><th>平均</th><th>最快</th><th>最慢</th></tr>${genRows}</table>
    <h3>瀏覽器冒煙與縮放/拖曳幀率（headless）</h3>
    <table><tr><th>引擎</th><th>註記</th><th>種子 dumpling 雜湊</th><th>幀率 fps</th></tr>${browserRows}</table>` +
    (perf.failures && perf.failures.length > 0
      ? `<p>未成功量測：${perf.failures.join('；')}（如實記錄，不宣稱已驗證）</p>`
      : '');
}

const biomeRows = Object.entries(biomeTotals)
  .sort((a, b) => b[1] - a[1])
  .map(([name, total]) => {
    const pct = (total / (SEEDS.length * SIZE * SIZE)) * 100;
    return `<tr><td>${name}</td><td>${pct.toFixed(2)}%</td><td><div class="bar" style="width:${Math.min(100, pct * 3)}%"></div></td></tr>`;
  })
  .join('');

const seedRows = rows
  .map(
    (r) =>
      `<tr><td>${r.seed}</td><td><code>${r.hash}</code></td><td>${r.retries}</td>` +
      `<td>${r.land.toFixed(1)}%</td><td>${r.largest.toFixed(1)}%</td><td>${r.habitable.toFixed(1)}%</td>` +
      `<td>${r.river}</td><td>${r.biomes}</td><td>${r.genMs.toFixed(0)}</td></tr>`,
  )
  .join('');

const html = `<!doctype html>
<html lang="zh-Hant">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>里程碑 1 模擬報告：地圖</title>
<style>
  body { font-family: system-ui, "Noto Sans TC", sans-serif; margin: 2rem auto; max-width: 960px; padding: 0 1rem; color: #1c2733; line-height: 1.6; }
  h1 { font-size: 1.5rem; } h2 { margin-top: 2rem; border-bottom: 2px solid #2c4a73; padding-bottom: .3rem; }
  table { border-collapse: collapse; width: 100%; margin: .6rem 0; font-size: .92rem; }
  th, td { border: 1px solid #c9d4e2; padding: .35rem .6rem; text-align: right; }
  th { background: #e8eff7; } td:first-child, th:first-child { text-align: left; }
  .bar { height: .8rem; background: #4a7fb5; min-width: 2px; }
  canvas { image-rendering: pixelated; border: 1px solid #8899aa; max-width: 100%; }
  .maps { display: flex; gap: 1rem; flex-wrap: wrap; }
  .maps figure { margin: 0; } figcaption { text-align: center; color: #55677a; }
  code { background: #eef2f7; padding: 0 .3rem; border-radius: 4px; }
  .note { background: #f4f8fc; border-left: 4px solid #2c4a73; padding: .6rem 1rem; }
</style>
</head>
<body>
<h1>文明模擬沙盒 — 里程碑 1 模擬報告：地圖</h1>
<p>參數版本 v${PARAM_VERSION}｜地圖尺寸 ${SIZE}×${SIZE}｜批次種子 batch-0 … batch-49（共 50 張）｜範例種子 <code>dumpling</code>（雜湊 <code>${sample.hash}</code>）</p>
<p class="note">本報告數據由 <code>scripts/generate-report.ts</code> 實際生成 50 張地圖後統計產生，可重跑驗證。驗收條件（GDD §5.1）：陸地比例 30%–60%、最大陸塊占陸地 ≥ 55%、宜居格（宜居度 ≥ 50）占全圖 ≥ 3%、重試上限 20 次。</p>

<h2>50 種子統計總覽</h2>
<table>
<tr><th>指標</th><th>範圍（平均）</th><th>驗收條件</th></tr>
<tr><td>陸地比例 %</td><td>${range(rows.map((r) => r.land))}</td><td>30 – 60</td></tr>
<tr><td>最大陸塊占陸地 %</td><td>${range(rows.map((r) => r.largest))}</td><td>≥ 55</td></tr>
<tr><td>宜居格比例 %</td><td>${range(rows.map((r) => r.habitable))}</td><td>≥ 3</td></tr>
<tr><td>河流格數</td><td>${range(rows.map((r) => r.river), 0)}</td><td>—</td></tr>
<tr><td>生態區種類數</td><td>${range(rows.map((r) => r.biomes), 0)}</td><td>≥ 5</td></tr>
<tr><td>重試次數</td><td>${range(rows.map((r) => r.retries), 0)}</td><td>≤ 20</td></tr>
<tr><td>生成時間 ms（Node）</td><td>${range(rows.map((r) => r.genMs), 0)}</td><td>—</td></tr>
</table>

<h2>範例地圖（種子 dumpling，實際生成數據繪製）</h2>
<div class="maps">
  <figure><canvas id="map-terrain" width="${SIZE * 2}" height="${SIZE * 2}"></canvas><figcaption>地形（含河流）</figcaption></figure>
  <figure><canvas id="map-hab" width="${SIZE * 2}" height="${SIZE * 2}"></canvas><figcaption>宜居度</figcaption></figure>
</div>

<h2>生態區分布（50 張合計）</h2>
<table><tr><th>生態區</th><th>占比</th><th></th></tr>${biomeRows}</table>

<h2>效能與跨引擎驗證</h2>
${perfHtml}
<p class="note">確定性：模擬核心禁用 Math 超越函式、噪聲用整數雜湊（GDD §2.3），並有自動掃描測試強制執行。WebKit 為 Playwright 模擬測試，非實機 Safari。</p>

<h2>逐種子明細</h2>
<table>
<tr><th>種子</th><th>雜湊</th><th>重試</th><th>陸地</th><th>最大陸塊</th><th>宜居格</th><th>河流格</th><th>生態區</th><th>生成 ms</th></tr>
${seedRows}
</table>

<script>
const DATA = ${JSON.stringify(sampleData)};
const COLORS = {0:[10,46,84],1:[24,84,138],2:[222,205,150],3:[226,190,110],4:[126,184,92],5:[52,128,66],6:[26,102,58],7:[92,148,120],8:[168,176,160],9:[238,242,246],10:[150,138,96],11:[128,120,116],12:[196,196,202]};
function draw(id, colorFn) {
  const canvas = document.getElementById(id);
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(DATA.size, DATA.size);
  for (let i = 0; i < DATA.size * DATA.size; i++) {
    const [r, g, b] = colorFn(i);
    img.data[i*4] = r; img.data[i*4+1] = g; img.data[i*4+2] = b; img.data[i*4+3] = 255;
  }
  const tmp = document.createElement('canvas');
  tmp.width = DATA.size; tmp.height = DATA.size;
  tmp.getContext('2d').putImageData(img, 0, 0);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(tmp, 0, 0, canvas.width, canvas.height);
}
draw('map-terrain', (i) => DATA.river[i] > 0 && DATA.biome[i] > 1 ? [64,140,220] : COLORS[DATA.biome[i]]);
draw('map-hab', (i) => {
  if (DATA.biome[i] <= 1) return [16,52,92];
  const h = DATA.habitability[i] / 100;
  return h < 0.5 ? [200 + h*110, 60 + h*320, 50] : [255 - (h-0.5)*380, 220, 60];
});
</script>
</body>
</html>
`;

mkdirSync('reports', { recursive: true });
writeFileSync('reports/milestone-1-report.html', html);
console.log(`報告已產生：reports/milestone-1-report.html（50 種子，範例雜湊 ${sample.hash}）`);
