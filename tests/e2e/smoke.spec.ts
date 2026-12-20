import { expect, test } from '@playwright/test';
import { generateMap } from '../../src/sim/map.js';

// 冒煙測試：頁面載入、地圖生成、瀏覽器雜湊與 Node 一致（跨引擎確定性）、
// 種子/圖層切換、拖曳與縮放不報錯。
// 注意：webkit project 為 Playwright WebKit 模擬測試，非實機 Safari（GDD §2.6）。
test('地圖頁面載入且雜湊與 Node 一致', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(String(err)));
  await page.goto('/');
  await expect(page.locator('#map-canvas')).toBeVisible();
  await expect(page.locator('#map-stats')).toContainText('雜湊');

  const browserHash = await page.evaluate(() =>
    (window as unknown as { __nationGame: { getHash: () => string } }).__nationGame.getHash(),
  );
  const nodeHash = generateMap('dumpling', 192).hash;
  expect(browserHash).toBe(nodeHash);

  // 切換種子
  const hash2 = await page.evaluate(() =>
    (window as unknown as { __nationGame: { regenerate: (s: string, n: number) => string } })
      .__nationGame.regenerate('alpha', 128),
  );
  expect(hash2).toBe(generateMap('alpha', 128).hash);
  expect(hash2).not.toBe(browserHash);

  // 圖層切換
  await page.selectOption('#layer-select', 'habitability');
  await page.selectOption('#layer-select', 'terrain');

  // 拖曳與滾輪縮放
  const box = await page.locator('#map-canvas').boundingBox();
  if (!box) throw new Error('canvas 無 boundingBox');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 80, box.y + box.height / 2 + 40);
  await page.mouse.up();
  await page.mouse.wheel(0, -600);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await expect(page.locator('#tile-fields')).toContainText('地形');

  expect(errors).toEqual([]);
});
