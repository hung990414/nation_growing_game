// 畫面層：Canvas 繪圖與操作。只讀取模擬狀態，不回寫（GDD §2.2）。
import { BIOME_NAMES, Biome, generateMap, type GameMap } from './sim/map.js';

type Layer = 'terrain' | 'habitability' | 'elevation' | 'moisture' | 'resources';

const BIOME_COLORS: Record<number, [number, number, number]> = {
  [Biome.DeepOcean]: [10, 46, 84],
  [Biome.Ocean]: [24, 84, 138],
  [Biome.Beach]: [222, 205, 150],
  [Biome.Desert]: [226, 190, 110],
  [Biome.Grassland]: [126, 184, 92],
  [Biome.Forest]: [52, 128, 66],
  [Biome.Rainforest]: [26, 102, 58],
  [Biome.Wetland]: [92, 148, 120],
  [Biome.Tundra]: [168, 176, 160],
  [Biome.Snow]: [238, 242, 246],
  [Biome.Hills]: [150, 138, 96],
  [Biome.Mountain]: [128, 120, 116],
  [Biome.Peak]: [196, 196, 202],
};

const canvas = document.getElementById('map-canvas') as HTMLCanvasElement;
const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
const seedInput = document.getElementById('seed-input') as HTMLInputElement;
const sizeSelect = document.getElementById('size-select') as HTMLSelectElement;
const layerSelect = document.getElementById('layer-select') as HTMLSelectElement;
const statsEl = document.getElementById('map-stats') as HTMLSpanElement;
const tileFields = document.getElementById('tile-fields') as HTMLDListElement;
const errorBox = document.getElementById('error-box') as HTMLParagraphElement;

let map: GameMap | null = null;
let layer: Layer = 'terrain';
let offscreen: HTMLCanvasElement | null = null;
// 相機：scale = 每格像素數，offset = 地圖原點在畫布上的像素位置
let scale = 3;
let offsetX = 0;
let offsetY = 0;
let hoverTile: { x: number; y: number } | null = null;

function tileColor(m: GameMap, i: number): [number, number, number] {
  const biome = m.biome[i] ?? 0;
  const isOcean = biome === Biome.DeepOcean || biome === Biome.Ocean;
  switch (layer) {
    case 'terrain': {
      if ((m.river[i] ?? 0) > 0 && !isOcean) return [64, 140, 220];
      return BIOME_COLORS[biome] ?? [255, 0, 255];
    }
    case 'habitability': {
      if (isOcean) return [16, 52, 92];
      const h = (m.habitability[i] ?? 0) / 100;
      // 紅 → 黃 → 綠
      return h < 0.5
        ? [Math.round(200 + h * 110), Math.round(60 + h * 320), 50]
        : [Math.round(255 - (h - 0.5) * 380), 220, 60];
    }
    case 'elevation': {
      const e = (m.elevation[i] ?? 0) / 1000;
      if (isOcean) return [Math.round(8 + e * 40), Math.round(40 + e * 90), Math.round(90 + e * 90)];
      const g = Math.round(70 + e * 185);
      return [g, g, g];
    }
    case 'moisture': {
      if (isOcean) return [16, 52, 92];
      const v = (m.moisture[i] ?? 0) / 1000;
      return [Math.round(210 - v * 180), Math.round(180 - v * 60), Math.round(90 + v * 165)];
    }
    case 'resources': {
      if (isOcean) return [16, 52, 92];
      return [
        Math.round((m.ore[i] ?? 0) * 2.4),
        Math.round((m.food[i] ?? 0) * 2.4),
        Math.round((m.wood[i] ?? 0) * 2.4),
      ];
    }
  }
}

function buildOffscreen(): void {
  if (!map) return;
  offscreen = document.createElement('canvas');
  offscreen.width = map.size;
  offscreen.height = map.size;
  const octx = offscreen.getContext('2d') as CanvasRenderingContext2D;
  const img = octx.createImageData(map.size, map.size);
  for (let i = 0; i < map.size * map.size; i++) {
    const [r, g, b] = tileColor(map, i);
    img.data[i * 4] = r;
    img.data[i * 4 + 1] = g;
    img.data[i * 4 + 2] = b;
    img.data[i * 4 + 3] = 255;
  }
  octx.putImageData(img, 0, 0);
}

function resizeCanvas(): void {
  const rect = canvas.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.max(1, Math.round(rect.width * dpr));
  canvas.height = Math.max(1, Math.round(rect.height * dpr));
  draw();
}

function fitMap(): void {
  if (!map) return;
  const dpr = window.devicePixelRatio || 1;
  scale = Math.min(canvas.width, canvas.height) / map.size;
  offsetX = (canvas.width - map.size * scale) / 2;
  offsetY = (canvas.height - map.size * scale) / 2;
  void dpr;
}

function draw(): void {
  ctx.fillStyle = '#0a2e4a';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  if (!map || !offscreen) return;
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(offscreen, offsetX, offsetY, map.size * scale, map.size * scale);
  if (hoverTile) {
    ctx.strokeStyle = 'rgba(255,255,255,0.9)';
    ctx.lineWidth = Math.max(1, scale * 0.12);
    ctx.strokeRect(offsetX + hoverTile.x * scale, offsetY + hoverTile.y * scale, scale, scale);
  }
}

function screenToTile(clientX: number, clientY: number): { x: number; y: number } | null {
  if (!map) return null;
  const rect = canvas.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  const px = (clientX - rect.left) * dpr;
  const py = (clientY - rect.top) * dpr;
  const x = Math.floor((px - offsetX) / scale);
  const y = Math.floor((py - offsetY) / scale);
  if (x < 0 || y < 0 || x >= map.size || y >= map.size) return null;
  return { x, y };
}

function showTileInfo(tile: { x: number; y: number }): void {
  if (!map) return;
  const i = tile.y * map.size + tile.x;
  const rows: Array<[string, string]> = [
    ['座標', `${tile.x}, ${tile.y}`],
    ['地形', BIOME_NAMES[map.biome[i] ?? 0] ?? '未知'],
    ['高度', String(map.elevation[i] ?? 0)],
    ['溫度', String(map.temperature[i] ?? 0)],
    ['濕度', String(map.moisture[i] ?? 0)],
    ['河流', (map.river[i] ?? 0) > 0 ? `流量等級 ${map.river[i]}` : '無'],
    ['糧食潛力', String(map.food[i] ?? 0)],
    ['木材', String(map.wood[i] ?? 0)],
    ['礦產', String(map.ore[i] ?? 0)],
    ['宜居度', String(map.habitability[i] ?? 0)],
  ];
  tileFields.innerHTML = rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('');
}

function regenerate(): void {
  const seed = seedInput.value.trim() || 'dumpling';
  const size = Number(sizeSelect.value);
  try {
    map = generateMap(seed, size);
    errorBox.hidden = true;
    const s = map.stats;
    statsEl.textContent =
      `雜湊 ${map.hash}｜陸地 ${(s.landRatio * 100).toFixed(1)}%｜` +
      `最大陸塊 ${(s.largestLandmassRatio * 100).toFixed(1)}%｜` +
      `宜居格 ${(s.habitableRatio * 100).toFixed(1)}%｜河流 ${s.riverCells} 格｜重試 ${map.retries} 次`;
    buildOffscreen();
    fitMap();
    draw();
  } catch (err) {
    errorBox.hidden = false;
    errorBox.textContent = err instanceof Error ? err.message : String(err);
  }
}

// --- 操作：拖曳平移、滾輪縮放（以游標為中心） ---
let dragging = false;
let lastX = 0;
let lastY = 0;
canvas.addEventListener('pointerdown', (ev) => {
  dragging = true;
  lastX = ev.clientX;
  lastY = ev.clientY;
  canvas.setPointerCapture(ev.pointerId);
});
canvas.addEventListener('pointermove', (ev) => {
  const dpr = window.devicePixelRatio || 1;
  if (dragging) {
    offsetX += (ev.clientX - lastX) * dpr;
    offsetY += (ev.clientY - lastY) * dpr;
    lastX = ev.clientX;
    lastY = ev.clientY;
    draw();
  }
  const tile = screenToTile(ev.clientX, ev.clientY);
  hoverTile = tile;
  if (tile) showTileInfo(tile);
  draw();
});
canvas.addEventListener('pointerup', () => {
  dragging = false;
});
canvas.addEventListener('wheel', (ev) => {
  ev.preventDefault();
  if (!map) return;
  const rect = canvas.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  const px = (ev.clientX - rect.left) * dpr;
  const py = (ev.clientY - rect.top) * dpr;
  const factor = ev.deltaY < 0 ? 1.15 : 1 / 1.15;
  const newScale = Math.min(60, Math.max(0.4, scale * factor));
  // 保持游標下的地圖點不動
  offsetX = px - ((px - offsetX) / scale) * newScale;
  offsetY = py - ((py - offsetY) / scale) * newScale;
  scale = newScale;
  draw();
}, { passive: false });

document.getElementById('generate-btn')?.addEventListener('click', regenerate);
document.getElementById('random-btn')?.addEventListener('click', () => {
  // 畫面層可用未種子化隨機挑種子碼；種子碼本身進入模擬後即確定（GDD §2.3）
  seedInput.value = `seed-${Math.floor(Math.random() * 1000000)}`;
  regenerate();
});
seedInput.addEventListener('keydown', (ev) => {
  if (ev.key === 'Enter') regenerate();
});
sizeSelect.addEventListener('change', regenerate);
layerSelect.addEventListener('change', () => {
  layer = layerSelect.value as Layer;
  buildOffscreen();
  draw();
});
window.addEventListener('resize', resizeCanvas);

// 測試掛鉤：供 Playwright 冒煙測試讀取地圖雜湊與統計（唯讀）
interface NationGameHook {
  getHash: () => string | null;
  getStats: () => GameMap['stats'] | null;
  regenerate: (seed: string, size: number) => string;
}
(window as unknown as { __nationGame: NationGameHook }).__nationGame = {
  getHash: () => map?.hash ?? null,
  getStats: () => map?.stats ?? null,
  regenerate: (seed: string, size: number) => {
    seedInput.value = seed;
    sizeSelect.value = String(size);
    regenerate();
    return map?.hash ?? '';
  },
};

resizeCanvas();
regenerate();
