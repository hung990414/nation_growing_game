// 種子化隨機與整數雜湊。模擬核心禁用 Math 超越函式與未種子化隨機（GDD §2.3），
// 本檔僅使用 Math.imul 與位元運算，保證跨引擎逐位元一致。

/** 把任意種子字串雜湊成 uint32。 */
export function hashSeedString(seed: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** 整數雜湊混合（splitmix32 風格），輸入皆為整數。 */
export function hash32(a: number, b: number, c: number): number {
  let h = (a >>> 0) ^ Math.imul(b | 0, 0x9e3779b1) ^ Math.imul(c | 0, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 16), 0x21f0aaad);
  h = Math.imul(h ^ (h >>> 15), 0x735a2d97);
  return (h ^ (h >>> 15)) >>> 0;
}

/** 由主種子衍生子種子（重試、不同隨機流用）。 */
export function deriveSeed(seedValue: number, salt: number): number {
  return hash32(seedValue, salt, 0x51ab);
}

/** 種子化 RNG（mulberry32 類，僅整數運算）。 */
export class Rng {
  private state: number;
  constructor(seedValue: number) {
    this.state = seedValue >>> 0;
  }
  nextUint32(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) >>> 0;
  }
  /** [0, 1) 浮點，由整數除法得到，跨引擎一致。 */
  nextFloat(): number {
    return this.nextUint32() / 4294967296;
  }
  /** [min, max] 整數（含端點）。 */
  nextInt(min: number, max: number): number {
    return min + (this.nextUint32() % (max - min + 1));
  }
  getState(): number {
    return this.state >>> 0;
  }
}
