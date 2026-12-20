import { describe, expect, it } from 'vitest';
import {
  Biome,
  deserializeMap,
  generateMap,
  passesAcceptance,
  serializeMap,
} from '../src/sim/map.js';

const BATCH_SEEDS = Array.from({ length: 50 }, (_, i) => `batch-${i}`);

describe('地圖生成驗收（50 種子批次）', () => {
  it('50 個種子全部通過驗收且重試不超上限', () => {
    for (const seed of BATCH_SEEDS) {
      const map = generateMap(seed, 192);
      expect(passesAcceptance(map.stats), seed).toBe(true);
      expect(map.stats.landRatio).toBeGreaterThanOrEqual(0.3);
      expect(map.stats.landRatio).toBeLessThanOrEqual(0.6);
      expect(map.stats.largestLandmassRatio).toBeGreaterThanOrEqual(0.55);
      expect(map.stats.habitableRatio).toBeGreaterThanOrEqual(0.03);
      expect(map.retries).toBeLessThanOrEqual(20);
    }
  });

  it('三種尺寸皆可生成並通過驗收', () => {
    for (const size of [128, 192, 256]) {
      const map = generateMap('size-check', size);
      expect(map.size).toBe(size);
      expect(passesAcceptance(map.stats)).toBe(true);
    }
  });

  it('不支援的尺寸明確報錯', () => {
    expect(() => generateMap('x', 100)).toThrow(/不支援的地圖尺寸/);
  });
});

describe('確定性', () => {
  it('同種子逐格相同（雜湊與陣列一致）', () => {
    const a = generateMap('dumpling', 192);
    const b = generateMap('dumpling', 192);
    expect(a.hash).toBe(b.hash);
    expect(Array.from(a.elevation)).toEqual(Array.from(b.elevation));
    expect(Array.from(a.biome)).toEqual(Array.from(b.biome));
    expect(Array.from(a.river)).toEqual(Array.from(b.river));
    expect(Array.from(a.habitability)).toEqual(Array.from(b.habitability));
  });

  it('不同種子地圖明顯不同', () => {
    const hashes = new Set(BATCH_SEEDS.slice(0, 10).map((s) => generateMap(s, 128).hash));
    expect(hashes.size).toBe(10);
  });

  it('序列化往返後雜湊一致', () => {
    const map = generateMap('roundtrip', 128);
    const restored = deserializeMap(serializeMap(map));
    expect(restored.hash).toBe(map.hash);
    expect(Array.from(restored.elevation)).toEqual(Array.from(map.elevation));
  });

  it('序列化資料損壞時明確報錯', () => {
    const data = serializeMap(generateMap('roundtrip', 128));
    data.elevation[100] = (data.elevation[100] ?? 0) + 1;
    expect(() => deserializeMap(data)).toThrow(/雜湊不一致/);
  });
});

describe('河流（填窪排水）', () => {
  it('每條河流路徑沿排水高度單調遞減並抵達海洋，無逆流/中斷/循環', () => {
    for (const seed of ['alpha', 'beta', 'gamma', 'dumpling', 'batch-7']) {
      const map = generateMap(seed, 192);
      const n = map.size * map.size;
      let riverCells = 0;
      for (let i = 0; i < n; i++) {
        if ((map.river[i] ?? 0) === 0) continue;
        riverCells++;
        let cur = i;
        let steps = 0;
        while ((map.elevation[cur] ?? 0) > map.seaLevel) {
          const to = map.flowTo[cur] ?? -1;
          expect(to, `${seed} 格 ${cur} 無流向`).toBeGreaterThanOrEqual(0);
          // 排水高度嚴格遞減（海洋格排水高度為其高度，必低於陸地）
          expect(map.drainage[to] ?? 0).toBeLessThan(map.drainage[cur] ?? 0);
          cur = to;
          steps++;
          expect(steps).toBeLessThan(n);
        }
      }
      expect(riverCells).toBeGreaterThan(0);
    }
  });

  it('所有陸地格都有流向且最終入海', () => {
    const map = generateMap('drainage-check', 128);
    const n = map.size * map.size;
    for (let i = 0; i < n; i++) {
      if ((map.elevation[i] ?? 0) <= map.seaLevel) continue;
      let cur = i;
      let guard = 0;
      while ((map.elevation[cur] ?? 0) > map.seaLevel && guard < n) {
        cur = map.flowTo[cur] ?? -1;
        expect(cur).toBeGreaterThanOrEqual(0);
        guard++;
      }
      expect((map.elevation[cur] ?? 0) <= map.seaLevel).toBe(true);
    }
  });
});

describe('生態區與資源', () => {
  it('每張地圖至少五種生態區，批次涵蓋多樣生態', () => {
    const allBiomes = new Set<number>();
    for (const seed of BATCH_SEEDS) {
      const map = generateMap(seed, 128);
      const present = new Set(Array.from(map.biome));
      expect(present.size, seed).toBeGreaterThanOrEqual(5);
      expect(present.has(Biome.Mountain) || present.has(Biome.Hills)).toBe(true);
      for (const b of present) allBiomes.add(b);
    }
    // 批次整體應出現絕大多數生態區
    expect(allBiomes.size).toBeGreaterThanOrEqual(10);
  });

  it('資源與宜居度在合法範圍，海洋宜居度為 0', () => {
    const map = generateMap('ranges', 192);
    const n = map.size * map.size;
    for (let i = 0; i < n; i++) {
      for (const v of [map.food[i] ?? 0, map.wood[i] ?? 0, map.ore[i] ?? 0, map.habitability[i] ?? 0]) {
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(100);
      }
      if ((map.elevation[i] ?? 0) <= map.seaLevel) {
        expect(map.habitability[i]).toBe(0);
      }
    }
  });

  it('邊緣為海洋包圍', () => {
    const map = generateMap('edges', 192);
    const size = map.size;
    for (let x = 0; x < size; x++) {
      expect(map.elevation[x] ?? 0).toBeLessThanOrEqual(map.seaLevel);
      expect(map.elevation[(size - 1) * size + x] ?? 0).toBeLessThanOrEqual(map.seaLevel);
    }
    for (let y = 0; y < size; y++) {
      expect(map.elevation[y * size] ?? 0).toBeLessThanOrEqual(map.seaLevel);
      expect(map.elevation[y * size + size - 1] ?? 0).toBeLessThanOrEqual(map.seaLevel);
    }
  });
});
