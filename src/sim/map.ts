// 里程碑 1：地圖生成。純模擬核心，不依賴 DOM（GDD §2.2）。
// 確定性：僅整數雜湊噪聲 + 基本浮點運算，禁用 Math 超越函式（GDD §2.3）。
import { deriveSeed, hash32, hashSeedString } from './rng.js';
import { fbm } from './noise.js';

export const PARAM_VERSION = 1;
export const MAP_SIZES = [128, 192, 256] as const;
export type MapSize = (typeof MAP_SIZES)[number];
export const DEFAULT_MAP_SIZE: MapSize = 192;
export const MAX_GENERATION_RETRIES = 20;

export const Biome = {
  DeepOcean: 0,
  Ocean: 1,
  Beach: 2,
  Desert: 3,
  Grassland: 4,
  Forest: 5,
  Rainforest: 6,
  Wetland: 7,
  Tundra: 8,
  Snow: 9,
  Hills: 10,
  Mountain: 11,
  Peak: 12,
} as const;
export type BiomeId = (typeof Biome)[keyof typeof Biome];

export const BIOME_NAMES: Record<number, string> = {
  [Biome.DeepOcean]: '深海',
  [Biome.Ocean]: '海洋',
  [Biome.Beach]: '海岸',
  [Biome.Desert]: '沙漠',
  [Biome.Grassland]: '草原',
  [Biome.Forest]: '森林',
  [Biome.Rainforest]: '雨林',
  [Biome.Wetland]: '濕地',
  [Biome.Tundra]: '凍原',
  [Biome.Snow]: '雪原',
  [Biome.Hills]: '丘陵',
  [Biome.Mountain]: '山脈',
  [Biome.Peak]: '高峰',
};

export interface MapStats {
  landRatio: number;
  largestLandmassRatio: number;
  habitableRatio: number;
  habitableCells: number;
  landCells: number;
  riverCells: number;
  biomeCounts: Record<string, number>;
}

export interface GameMap {
  version: number;
  seed: string;
  seedValue: number;
  /** 實際生成所用的子種子（重試後可能不同於 seedValue）。 */
  attemptSeed: number;
  retries: number;
  size: number;
  seaLevel: number;
  /** 0..1000 */
  elevation: Int16Array;
  /** 填窪後排水高度，河流流向依此單調遞減。 */
  drainage: Int16Array;
  /** 0..1000，越高越熱 */
  temperature: Int16Array;
  /** 0..1000，越高越濕 */
  moisture: Int16Array;
  biome: Uint8Array;
  /** 0 = 無河流，1..3 流量等級 */
  river: Uint8Array;
  /** 流向的格索引，海洋為 -1 */
  flowTo: Int32Array;
  flowAccumulation: Int32Array;
  /** 資源蘊藏 0..100 */
  food: Uint8Array;
  wood: Uint8Array;
  ore: Uint8Array;
  /** 宜居度 0..100，海洋為 0 */
  habitability: Uint8Array;
  stats: MapStats;
  hash: string;
}

export class MapGenerationError extends Error {
  readonly seed: string;
  readonly size: number;
  readonly attempts: number;
  readonly bestStats: MapStats | null;
  constructor(seed: string, size: number, attempts: number, bestStats: MapStats | null) {
    super(
      `地圖生成失敗：種子「${seed}」尺寸 ${size}，嘗試 ${attempts} 次仍未通過驗收` +
        (bestStats
          ? `（最佳一次：陸地 ${(bestStats.landRatio * 100).toFixed(1)}%、` +
            `最大陸塊 ${(bestStats.largestLandmassRatio * 100).toFixed(1)}%、` +
            `宜居格 ${(bestStats.habitableRatio * 100).toFixed(1)}%）`
          : ''),
    );
    this.name = 'MapGenerationError';
    this.seed = seed;
    this.size = size;
    this.attempts = attempts;
    this.bestStats = bestStats;
  }
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

const SALT_ELEVATION = 11;
const SALT_MOISTURE = 23;
const SALT_TEMPERATURE = 37;
const SALT_ORE = 53;

/** 單次生成嘗試（不含驗收重試）。 */
function generateAttempt(seed: string, seedValue: number, attemptSeed: number, size: number): GameMap {
  const n = size * size;
  const elevation = new Int16Array(n);
  const center = (size - 1) / 2;
  // 大陸中心與形狀隨種子偏移，避免每張地圖都是正圓（整數雜湊，確定性）
  const centerX = center + ((hash32(attemptSeed, 71, 0) % 1001) / 1000 - 0.5) * size * 0.22;
  const centerY = center + ((hash32(attemptSeed, 73, 0) % 1001) / 1000 - 0.5) * size * 0.22;
  const radiusX = size * (0.42 + (hash32(attemptSeed, 79, 0) % 1001) / 1000 * 0.14);
  const radiusY = size * (0.42 + (hash32(attemptSeed, 83, 0) % 1001) / 1000 * 0.14);

  // --- 高度：fBm + 大陸遮罩（邊緣海洋包圍、不環繞） ---
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      const base = fbm(x, y, size / 4, 5, attemptSeed, SALT_ELEVATION); // 0..1000
      const dx = (x - centerX) / radiusX;
      const dy = (y - centerY) / radiusY;
      const dist2 = dx * dx + dy * dy;
      const mask = clamp(1 - dist2 * 1.05, 0, 1); // 中心 1，邊緣 0
      let e = base * 0.66 + mask * 460 - 110;
      // 邊框強制入海，保證海洋包圍
      const edgeDist = Math.min(x, y, size - 1 - x, size - 1 - y);
      if (edgeDist < 3) e = Math.min(e, 120 + edgeDist * 60);
      elevation[i] = Math.round(clamp(e, 0, 1000));
    }
  }

  // 海平面取高度分位數，陸地比例約 42%（驗收區間 30%–60% 內）
  const sorted = Int16Array.from(elevation).sort();
  const seaLevel = sorted[Math.floor(n * 0.58)] ?? 500;
  // 邊框兩格強制入海（海洋包圍、不環繞，GDD §5.1 定案）
  for (let x = 0; x < size; x++) {
    for (const y of [0, 1, size - 2, size - 1]) {
      const i = y * size + x;
      elevation[i] = Math.min(elevation[i] ?? 0, seaLevel - 40);
    }
  }
  for (let y = 0; y < size; y++) {
    for (const x of [0, 1, size - 2, size - 1]) {
      const i = y * size + x;
      elevation[i] = Math.min(elevation[i] ?? 0, seaLevel - 40);
    }
  }
  const isLand = (i: number): boolean => (elevation[i] ?? 0) > seaLevel;

  // --- 距海距離（BFS），供濕度使用 ---
  const distToSea = new Int32Array(n).fill(-1);
  const queue: number[] = [];
  for (let i = 0; i < n; i++) {
    if (!isLand(i)) {
      distToSea[i] = 0;
      queue.push(i);
    }
  }
  for (let head = 0; head < queue.length; head++) {
    const cur = queue[head] ?? 0;
    const cx = cur % size;
    const cy = Math.floor(cur / size);
    const d = (distToSea[cur] ?? 0) + 1;
    const neighbors = [
      cx > 0 ? cur - 1 : -1,
      cx < size - 1 ? cur + 1 : -1,
      cy > 0 ? cur - size : -1,
      cy < size - 1 ? cur + size : -1,
    ];
    for (const nb of neighbors) {
      if (nb >= 0 && distToSea[nb] === -1) {
        distToSea[nb] = d;
        queue.push(nb);
      }
    }
  }

  // --- 溫度與濕度 ---
  const temperature = new Int16Array(n);
  const moisture = new Int16Array(n);
  const maxCoastDist = size * 0.38;
  for (let y = 0; y < size; y++) {
    let rainShadow = 0; // 西風雨影：山脈東側變乾（簡化版）
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      const e = elevation[i] ?? 0;
      const lat = Math.abs(y / (size - 1) - 0.5) * 2; // 0 赤道，1 極地
      const lapse = Math.max(0, e - seaLevel) * 0.55;
      const tNoise = (fbm(x, y, size / 6, 3, attemptSeed, SALT_TEMPERATURE) - 500) * 0.08;
      temperature[i] = Math.round(clamp(960 - lat * 760 - lapse + tNoise, 0, 1000));

      const baseM = fbm(x, y, size / 5, 4, attemptSeed, SALT_MOISTURE);
      const coast = clamp(1 - (distToSea[i] ?? 0) / maxCoastDist, 0, 1);
      if (isLand(i) && e > seaLevel + 260) rainShadow = Math.min(260, rainShadow + 90);
      else rainShadow = Math.max(0, rainShadow - 14);
      moisture[i] = Math.round(clamp(baseM * 0.52 + coast * 470 - rainShadow, 0, 1000));
    }
  }

  // --- 填窪（priority-flood）：排水高度 ---
  const drainage = new Int16Array(n);
  const visited = new Uint8Array(n);
  // 二元堆積（以 drainage 為鍵）
  const heapIdx: number[] = [];
  const heapKey: number[] = [];
  const heapPush = (idx: number, key: number): void => {
    heapIdx.push(idx);
    heapKey.push(key);
    let c = heapIdx.length - 1;
    while (c > 0) {
      const p = Math.floor((c - 1) / 2);
      if ((heapKey[p] ?? 0) <= (heapKey[c] ?? 0)) break;
      [heapIdx[p], heapIdx[c]] = [heapIdx[c] ?? 0, heapIdx[p] ?? 0];
      [heapKey[p], heapKey[c]] = [heapKey[c] ?? 0, heapKey[p] ?? 0];
      c = p;
    }
  };
  const heapPop = (): number => {
    const top = heapIdx[0] ?? 0;
    const lastIdx = heapIdx.pop() ?? 0;
    const lastKey = heapKey.pop() ?? 0;
    if (heapIdx.length > 0) {
      heapIdx[0] = lastIdx;
      heapKey[0] = lastKey;
      let c = 0;
      for (;;) {
        const l = c * 2 + 1;
        const r = l + 1;
        let smallest = c;
        if (l < heapIdx.length && (heapKey[l] ?? 0) < (heapKey[smallest] ?? 0)) smallest = l;
        if (r < heapIdx.length && (heapKey[r] ?? 0) < (heapKey[smallest] ?? 0)) smallest = r;
        if (smallest === c) break;
        [heapIdx[smallest], heapIdx[c]] = [heapIdx[c] ?? 0, heapIdx[smallest] ?? 0];
        [heapKey[smallest], heapKey[c]] = [heapKey[c] ?? 0, heapKey[smallest] ?? 0];
        c = smallest;
      }
    }
    return top;
  };
  for (let i = 0; i < n; i++) {
    if (!isLand(i)) {
      visited[i] = 1;
      drainage[i] = elevation[i] ?? 0;
      heapPush(i, drainage[i] ?? 0);
    }
  }
  while (heapIdx.length > 0) {
    const cur = heapPop();
    const cx = cur % size;
    const cy = Math.floor(cur / size);
    const curDrain = drainage[cur] ?? 0;
    const neighbors = [
      cx > 0 ? cur - 1 : -1,
      cx < size - 1 ? cur + 1 : -1,
      cy > 0 ? cur - size : -1,
      cy < size - 1 ? cur + size : -1,
    ];
    for (const nb of neighbors) {
      if (nb < 0 || visited[nb]) continue;
      visited[nb] = 1;
      const e = elevation[nb] ?? 0;
      // 窪地/平地逐格加最小梯度，保證排水路徑單調遞減
      drainage[nb] = e > curDrain ? e : curDrain + 1;
      heapPush(nb, drainage[nb] ?? 0);
    }
  }

  // --- 流向與匯流累積 ---
  const flowTo = new Int32Array(n).fill(-1);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      if (!isLand(i)) continue;
      let best = -1;
      let bestDrain = Number.POSITIVE_INFINITY;
      const neighbors = [
        x > 0 ? i - 1 : -1,
        x < size - 1 ? i + 1 : -1,
        y > 0 ? i - size : -1,
        y < size - 1 ? i + size : -1,
      ];
      for (const nb of neighbors) {
        if (nb < 0) continue;
        const d = drainage[nb] ?? 0;
        if (d < bestDrain || (d === bestDrain && nb < best)) {
          bestDrain = d;
          best = nb;
        }
      }
      flowTo[i] = best;
    }
  }
  const flowAccumulation = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    if (isLand(i)) flowAccumulation[i] = 1 + Math.floor((moisture[i] ?? 0) / 250);
  }
  const order = Array.from({ length: n }, (_, i) => i).sort(
    (a, b) => (drainage[b] ?? 0) - (drainage[a] ?? 0) || a - b,
  );
  for (const i of order) {
    const to = flowTo[i] ?? -1;
    if (to >= 0) flowAccumulation[to] = (flowAccumulation[to] ?? 0) + (flowAccumulation[i] ?? 0);
  }
  const river = new Uint8Array(n);
  const riverThreshold = Math.max(24, Math.floor(size * 0.55));
  for (let i = 0; i < n; i++) {
    if (!isLand(i)) continue;
    const acc = flowAccumulation[i] ?? 0;
    if (acc >= riverThreshold * 4) river[i] = 3;
    else if (acc >= riverThreshold * 2) river[i] = 2;
    else if (acc >= riverThreshold) river[i] = 1;
  }

  // --- 生態區、資源、宜居度 ---
  const biome = new Uint8Array(n);
  const food = new Uint8Array(n);
  const wood = new Uint8Array(n);
  const ore = new Uint8Array(n);
  const habitability = new Uint8Array(n);
  const heightRange = Math.max(1, 1000 - seaLevel);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      const e = elevation[i] ?? 0;
      const t = temperature[i] ?? 0;
      const m = moisture[i] ?? 0;
      if (!isLand(i)) {
        biome[i] = e < seaLevel - 170 ? Biome.DeepOcean : Biome.Ocean;
        continue;
      }
      const hNorm = (e - seaLevel) / heightRange; // 0..1
      let b: BiomeId;
      if (hNorm > 0.72) b = Biome.Peak;
      else if (hNorm > 0.48) b = Biome.Mountain;
      else if (hNorm > 0.32) b = Biome.Hills;
      else if (t < 210) b = Biome.Snow;
      else if (t < 330) b = Biome.Tundra;
      else if (hNorm < 0.045 && (distToSea[i] ?? 99) <= 1) b = Biome.Beach;
      else if (m < 340 && t > 560) b = Biome.Desert;
      else if (m > 760 && t > 640) b = Biome.Rainforest;
      else if (m > 700 && hNorm < 0.12) b = Biome.Wetland;
      else if (m > 520) b = Biome.Forest;
      else b = Biome.Grassland;
      biome[i] = b;

      const riverBonus = (river[i] ?? 0) * 12;
      const foodBase =
        b === Biome.Grassland ? 62 :
        b === Biome.Forest ? 44 :
        b === Biome.Rainforest ? 48 :
        b === Biome.Wetland ? 52 :
        b === Biome.Beach ? 34 :
        b === Biome.Hills ? 30 :
        b === Biome.Desert ? 8 :
        b === Biome.Tundra ? 14 :
        b === Biome.Snow ? 4 :
        b === Biome.Mountain ? 10 : 6;
      food[i] = Math.round(clamp(foodBase + m * 0.03 + riverBonus, 0, 100));
      wood[i] = Math.round(
        clamp(
          (b === Biome.Forest ? 78 : b === Biome.Rainforest ? 92 : b === Biome.Wetland ? 40 : b === Biome.Hills ? 34 : b === Biome.Grassland ? 16 : 4) +
            m * 0.012,
          0,
          100,
        ),
      );
      const oreNoise = hash32(attemptSeed ^ SALT_ORE, x, y) % 100;
      const oreBase = b === Biome.Mountain ? 62 : b === Biome.Peak ? 70 : b === Biome.Hills ? 44 : 6;
      ore[i] = Math.round(clamp(oreBase + (oreNoise - 50) * 0.55, 0, 100));

      // 宜居度：溫度適中、濕度足夠、糧食潛力高、近河/近海加分，高山/沙漠/雪原扣分
      const tempScore = 100 - Math.abs(t - 620) * 0.16;
      const moistScore = clamp(m * 0.11, 0, 100);
      let hab = tempScore * 0.34 + moistScore * 0.22 + (food[i] ?? 0) * 0.34 + riverBonus * 0.7;
      if ((distToSea[i] ?? 99) <= 2) hab += 6;
      if (b === Biome.Mountain || b === Biome.Peak) hab -= 38;
      if (b === Biome.Desert || b === Biome.Snow) hab -= 30;
      if (b === Biome.Wetland) hab -= 8;
      habitability[i] = Math.round(clamp(hab * 0.88 - 6, 0, 100));
    }
  }

  const stats = computeStats(size, elevation, seaLevel, biome, river, habitability);
  const map: GameMap = {
    version: PARAM_VERSION,
    seed,
    seedValue,
    attemptSeed,
    retries: 0,
    size,
    seaLevel,
    elevation,
    drainage,
    temperature,
    moisture,
    biome,
    river,
    flowTo,
    flowAccumulation,
    food,
    wood,
    ore,
    habitability,
    stats,
    hash: '',
  };
  map.hash = computeMapHash(map);
  return map;
}

export function computeStats(
  size: number,
  elevation: Int16Array,
  seaLevel: number,
  biome: Uint8Array,
  river: Uint8Array,
  habitability: Uint8Array,
): MapStats {
  const n = size * size;
  let landCells = 0;
  let habitableCells = 0;
  let riverCells = 0;
  const biomeCounts: Record<string, number> = {};
  for (let i = 0; i < n; i++) {
    const name = BIOME_NAMES[biome[i] ?? 0] ?? '未知';
    biomeCounts[name] = (biomeCounts[name] ?? 0) + 1;
    if ((elevation[i] ?? 0) > seaLevel) landCells++;
    if ((habitability[i] ?? 0) >= 50) habitableCells++;
    if ((river[i] ?? 0) > 0) riverCells++;
  }
  // 最大陸塊（4 連通 BFS）
  const seen = new Uint8Array(n);
  let largest = 0;
  for (let start = 0; start < n; start++) {
    if (seen[start] || (elevation[start] ?? 0) <= seaLevel) continue;
    let count = 0;
    const stack = [start];
    seen[start] = 1;
    while (stack.length > 0) {
      const cur = stack.pop() ?? 0;
      count++;
      const cx = cur % size;
      const cy = Math.floor(cur / size);
      const neighbors = [
        cx > 0 ? cur - 1 : -1,
        cx < size - 1 ? cur + 1 : -1,
        cy > 0 ? cur - size : -1,
        cy < size - 1 ? cur + size : -1,
      ];
      for (const nb of neighbors) {
        if (nb >= 0 && !seen[nb] && (elevation[nb] ?? 0) > seaLevel) {
          seen[nb] = 1;
          stack.push(nb);
        }
      }
    }
    if (count > largest) largest = count;
  }
  return {
    landRatio: landCells / n,
    largestLandmassRatio: landCells > 0 ? largest / landCells : 0,
    habitableRatio: habitableCells / n,
    habitableCells,
    landCells,
    riverCells,
    biomeCounts,
  };
}

/** 生成驗收條件（GDD §5.1 定案）。 */
export function passesAcceptance(stats: MapStats): boolean {
  return (
    stats.landRatio >= 0.3 &&
    stats.landRatio <= 0.6 &&
    stats.largestLandmassRatio >= 0.55 &&
    stats.habitableRatio >= 0.03
  );
}

/**
 * 生成地圖：驗收不通過時以子種子確定性重試（上限 20 次），
 * 達上限拋出 MapGenerationError，不靜默放寬（GDD §5.1）。
 */
export function generateMap(seed: string, size: number = DEFAULT_MAP_SIZE): GameMap {
  if (!MAP_SIZES.includes(size as MapSize)) {
    throw new Error(`不支援的地圖尺寸：${size}（支援 ${MAP_SIZES.join('/')}）`);
  }
  const seedValue = hashSeedString(seed);
  let best: MapStats | null = null;
  for (let attempt = 0; attempt <= MAX_GENERATION_RETRIES; attempt++) {
    const attemptSeed = attempt === 0 ? seedValue : deriveSeed(seedValue, attempt);
    const map = generateAttempt(seed, seedValue, attemptSeed, size);
    map.retries = attempt;
    if (passesAcceptance(map.stats)) return map;
    if (!best || map.stats.largestLandmassRatio > best.largestLandmassRatio) best = map.stats;
  }
  throw new MapGenerationError(seed, size, MAX_GENERATION_RETRIES + 1, best);
}

/** 狀態雜湊：固定欄位順序 FNV-1a，排除快取（GDD §2.3）。 */
export function computeMapHash(map: GameMap): string {
  let h = 0x811c9dc5;
  const mix = (v: number): void => {
    h ^= v & 0xff;
    h = Math.imul(h, 0x01000193);
    h ^= (v >> 8) & 0xff;
    h = Math.imul(h, 0x01000193);
  };
  mix(map.version);
  mix(map.size);
  mix(map.attemptSeed & 0xffff);
  mix((map.attemptSeed >>> 16) & 0xffff);
  mix(map.seaLevel);
  const arrays: ArrayLike<number>[] = [
    map.elevation,
    map.drainage,
    map.temperature,
    map.moisture,
    map.biome,
    map.river,
    map.food,
    map.wood,
    map.ore,
    map.habitability,
  ];
  for (const arr of arrays) {
    for (let i = 0; i < arr.length; i++) mix(arr[i] ?? 0);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

export interface SerializedMap {
  version: number;
  seed: string;
  seedValue: number;
  attemptSeed: number;
  retries: number;
  size: number;
  seaLevel: number;
  hash: string;
  elevation: number[];
  drainage: number[];
  temperature: number[];
  moisture: number[];
  biome: number[];
  river: number[];
  flowTo: number[];
  flowAccumulation: number[];
  food: number[];
  wood: number[];
  ore: number[];
  habitability: number[];
}

export function serializeMap(map: GameMap): SerializedMap {
  return {
    version: map.version,
    seed: map.seed,
    seedValue: map.seedValue,
    attemptSeed: map.attemptSeed,
    retries: map.retries,
    size: map.size,
    seaLevel: map.seaLevel,
    hash: map.hash,
    elevation: Array.from(map.elevation),
    drainage: Array.from(map.drainage),
    temperature: Array.from(map.temperature),
    moisture: Array.from(map.moisture),
    biome: Array.from(map.biome),
    river: Array.from(map.river),
    flowTo: Array.from(map.flowTo),
    flowAccumulation: Array.from(map.flowAccumulation),
    food: Array.from(map.food),
    wood: Array.from(map.wood),
    ore: Array.from(map.ore),
    habitability: Array.from(map.habitability),
  };
}

export function deserializeMap(data: SerializedMap): GameMap {
  if (data.version !== PARAM_VERSION) {
    throw new Error(`存檔版本不相容：${data.version}（目前 ${PARAM_VERSION}）`);
  }
  const elevation = Int16Array.from(data.elevation);
  const biome = Uint8Array.from(data.biome);
  const river = Uint8Array.from(data.river);
  const habitability = Uint8Array.from(data.habitability);
  const map: GameMap = {
    version: data.version,
    seed: data.seed,
    seedValue: data.seedValue,
    attemptSeed: data.attemptSeed,
    retries: data.retries,
    size: data.size,
    seaLevel: data.seaLevel,
    elevation,
    drainage: Int16Array.from(data.drainage),
    temperature: Int16Array.from(data.temperature),
    moisture: Int16Array.from(data.moisture),
    biome,
    river,
    flowTo: Int32Array.from(data.flowTo),
    flowAccumulation: Int32Array.from(data.flowAccumulation),
    food: Uint8Array.from(data.food),
    wood: Uint8Array.from(data.wood),
    ore: Uint8Array.from(data.ore),
    habitability,
    stats: computeStats(data.size, elevation, data.seaLevel, biome, river, habitability),
    hash: '',
  };
  map.hash = computeMapHash(map);
  if (map.hash !== data.hash) {
    throw new Error(`存檔雜湊不一致：${map.hash} ≠ ${data.hash}，資料可能損壞`);
  }
  return map;
}
