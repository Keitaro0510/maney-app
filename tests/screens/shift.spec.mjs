// 画面比較（D20 の 0・D51）: シフト・バイト先
// 共通の手順（ログイン・待つ・写し）は helpers.mjs。このファイルの最初に、テスト用のユーザーのデータを入れ直す（ほかのファイルの操作に左右されない）
import { test, expect } from '@playwright/test';
import { open, settle, closeAll, dom, shot, reseed, ID_HEAD } from './helpers.mjs';
import { EMAIL, PASSWORD, NOW } from './constants.mjs';

test.beforeAll(reseed);

test('シフトとバイト先の操作をボタンから行う', async ({ page }) => {
  await open(page);
  await closeAll(page);
  await page.locator('#nav-shift').click();
  const month = await page.locator('#shift-list-month-label').textContent();
  await page.locator('#sec-shift [data-shift-action="list-prev"]').click();
  await expect(page.locator('#shift-list-month-label')).not.toHaveText(month);
  await page.locator('#sec-shift [data-shift-action="list-next"]').click();
  await expect(page.locator('#shift-list-month-label')).toHaveText(month);

  await page.locator('#job-add-toggle').click();
  await expect(page.locator('#job-add-form')).toBeVisible();
  await page.locator('#job-name').fill('操作テストのバイト先');
  await page.locator('#job-wage').fill('1200');
  await page.locator('#job-color-swatches [data-shift-action="add-color"]').nth(1).click();
  await page.locator('#job-add-form [data-shift-action="add-job"]').click();
  const job = page.locator('#job-list .ri').filter({ hasText: '操作テストのバイト先' });
  await expect(job).toBeVisible();
  // 使っているバイト先と同じ名前は、DB が受け付けないので、保存する前に知らせる（D47 の手順4）
  await page.locator('#job-add-toggle').click();
  await page.locator('#job-name').fill('操作テストのバイト先');
  await page.locator('#job-wage').fill('1300');
  await page.locator('#job-add-form [data-shift-action="add-job"]').click();
  await expect(page.locator('#ui-toast')).toContainText('「操作テストのバイト先」はもうあります');
  await expect(job).toHaveCount(1);
  await page.locator('#job-add-form [data-shift-action="close-job-add"]').click();
  await job.locator('[data-shift-action="edit-job"]').click();
  await page.locator('#je-name').fill('操作テストのバイト先編集');
  await page.locator('#je-color-swatches [data-shift-action="edit-color"]').nth(2).click();
  await page.locator('#job-edit-mbg [data-shift-action="save-job-edit"]').click();
  const edited = page.locator('#job-list .ri').filter({ hasText: '操作テストのバイト先編集' });
  await expect(edited).toBeVisible();

  await page.locator('#sec-shift [data-shift-action="open-add"]').click();
  await expect(page.locator('#shift-mbg')).toHaveClass(/open/);
  await page.locator('#m-job').selectOption({ label: '操作テストのバイト先編集' });
  await page.locator('#m-rest-chips [data-shift-action="rest"]').nth(2).click();
  await expect(page.locator('#m-rest')).toHaveValue('60');
  await page.locator('#shift-mbg [data-shift-action="cal-next"]').click();
  await expect(page.locator('#m-month-lbl')).toContainText('12月');
  await page.locator('#shift-mbg [data-shift-action="cal-prev"]').click();
  await page.locator('#shift-cal-grid .chk-day:not(.off)').first().click();
  await expect(page.locator('#sel-days-count')).toHaveText('1日');
  await page.locator('#shift-mbg [data-shift-action="save-shift"]').click();
  await expect(page.locator('#shift-mbg')).not.toHaveClass(/open/);
  const shift = page.locator('#shift-list .ri').filter({ hasText: '操作テストのバイト先編集' });
  await expect(shift).toBeVisible();
  const salary = page.locator('#salary-table > div').filter({ hasText: '操作テストのバイト先編集' }).locator('.salary-input:visible').first();
  await salary.fill('1234');
  await salary.dispatchEvent('change');
  await expect(salary).toHaveValue('1234');
  await salary.fill('');
  await salary.dispatchEvent('change');
  // 消したあと「元に戻す」で戻せる（D45 の追記）。戻したあと、もう一度消す
  await shift.locator('[data-shift-action="delete-shift"]').click();
  await expect(shift).toHaveCount(0);
  await page.locator('#ui-toast .toast-action', { hasText: '元に戻す' }).click();
  await expect(shift).toHaveCount(1);
  await shift.locator('[data-shift-action="delete-shift"]').click();
  await expect(shift).toHaveCount(0);
  await edited.locator('[data-shift-action="delete-job"]').click();
  await expect(edited).toHaveCount(0);
  expect(await page.evaluate(() => 'openShiftModal' in window && 'saveShift' in window)).toBe(false);
});

test('シフトタブ: 今年の収入の数字が重ならない', async ({ page }) => {
  await open(page);
  await closeAll(page);
  await page.locator('#nav-shift').click();
  await settle(page);
  await expect(page.locator('#income-content')).toContainText('今までに受け取った額');
  await expect(page.locator('#income-content')).toContainText('今年の合計（シフト通りなら）');
  await expect(page.locator('#sec-shift')).not.toContainText('今年の確定収入');
  await expect(page.locator('#sec-shift')).not.toContainText('今年のシフト予想');
  await expect(page.locator('#sec-shift')).toContainText('今月と月別の収入');
  await expect(page.locator('#year-this-month')).toBeVisible();
  await expect(page.locator('#year-transport')).toBeVisible();
});

// ホームの棒人間の動き（D41・D42）。どの動きを出すかの決め事は tests/mascot-play.test.mjs、骨組みと動きの計算は tests/mascot-rig.test.mjs。ここでは、画面で動くことを確かめる

test('シフト（写し）', async ({ page }) => {
  await open(page);
  await closeAll(page);
  await page.locator('#nav-shift').click();
  await settle(page);
  expect.soft(await dom(page, '#sec-shift')).toMatchSnapshot('shift.html');
  await shot(page, 'shift.png');
});

test('入力画面（写し）', async ({ page }) => {
  await open(page);
  await closeAll(page);
  // [名前, 画面の操作, 写す要素, 写真も撮るか]
  const modals = [
    ['shift-add', async () => { await page.locator('#nav-shift').click(); await page.locator('#sec-shift [data-shift-action="open-add"]').click(); }, '#shift-mbg', false],
    ['job-edit', async () => { await page.locator('#nav-shift').click(); await page.locator('#job-list [data-shift-action="edit-job"]').first().click(); }, '#job-edit-mbg', false],
  ];
  for (const [name, openIt, selector, withShot] of modals) {
    await openIt();
    await settle(page);
    expect.soft(await dom(page, selector)).toMatchSnapshot(`modal-${name}.html`);
    if (withShot) await shot(page, `modal-${name}.png`, { fullPage: false });
    await closeAll(page);
  }
});
