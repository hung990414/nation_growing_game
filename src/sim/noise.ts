// 整數雜湊 value noise + fBm。插值只用多項式（smoothstep），不用任何超越函式。
import { hash32 } from './rng.js';

/** 格點雜湊值，範圍 [0, 1000] 整數。 */
function latticeValue(ix: number, iy: number, seedValue: number, salt: number): number {
  return hash32(seedValue ^ salt, ix, iy) % 1001;
}

function smoothstep(t: number): number {
  return t * t * (3 - 2 * t);
}

/**
 * 單層 value noise。cellSize 為格點間距（地圖格數）。
 * 回傳 [0, 1000] 浮點（僅基本運算，跨引擎一致）。
 */
export function valueNoise(
  x: number,
  y: number,
  cellSize: number,
  seedValue: number,
  salt: number,
): number {
  const gx = x / cellSize;
  const gy = y / cellSize;
  const ix = Math.floor(gx);
  const iy = Math.floor(gy);
  const fx = smoothstep(gx - ix);
  const fy = smoothstep(gy - iy);
  const v00 = latticeValue(ix, iy, seedValue, salt);
  const v10 = latticeValue(ix + 1, iy, seedValue, salt);
  const v01 = latticeValue(ix, iy + 1, seedValue, salt);
  const v11 = latticeValue(ix + 1, iy + 1, seedValue, salt);
  const top = v00 + (v10 - v00) * fx;
  const bottom = v01 + (v11 - v01) * fx;
  return top + (bottom - top) * fy;
}

/** 多層疊加（fBm），回傳約 [0, 1000]。 */
export function fbm(
  x: number,
  y: number,
  baseCellSize: number,
  octaves: number,
  seedValue: number,
  salt: number,
): number {
  let sum = 0;
  let weight = 0;
  let amp = 1;
  let cell = baseCellSize;
  for (let o = 0; o < octaves; o++) {
    sum += valueNoise(x, y, cell, seedValue, salt + o * 101) * amp;
    weight += amp;
    amp *= 0.5;
    cell = Math.max(2, cell / 2);
  }
  return sum / weight;
}
