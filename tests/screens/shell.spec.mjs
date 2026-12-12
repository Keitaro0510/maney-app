// 画面比較（D20 の 0・D51）: アプリの枠（タブバー・設定を開く・通知から開く）
// 共通の手順（ログイン・待つ・写し）は helpers.mjs。このファイルの最初に、テスト用のユーザーのデータを入れ直す（ほかのファイルの操作に左右されない）
import { test, expect } from '@playwright/test';
import { open, settle, closeAll, dom, shot, reseed, ID_HEAD } from './helpers.mjs';
import { EMAIL, PASSWORD, NOW } from './constants.mjs';

test.beforeAll(reseed);

test('浮かぶタブバーで画面を切り替え、設定は右から重ねて開き、戻ると元のタブに戻る（D51）', async ({ page }) => {
  await open(page);
  await closeAll(page);
  for (const tab of ['cal', 'ledger', 'shift', 'task', 'home']) {
    await page.locator(`#nav-${tab}`).click();
    await expect(page.locator(`#sec-${tab}`)).toHaveClass(/active/);
    await expect(page.locator(`#nav-${tab}`)).toHaveAttribute('aria-current', 'page');
    // ほかのタブのページは、触れない・読み上げない（inert）
    expect(await page.locator('.pages > .sec:not(.active):not(.push)').evaluateAll(els => els.every(e => e.inert))).toBe(true);
  }
  // 設定: カレンダーの上に右から重ねて開く。右上の歯車は隠れ、下のページは触れなくなる
  await page.locator('#nav-cal').click();
  await page.locator('#settings-btn').click();
  await expect(page.locator('.app')).toHaveClass(/pushed/);
  await expect(page.locator('#settings-btn')).toBeHidden();
  expect(await page.locator('#sec-set').evaluate(e => e.inert)).toBe(false);
  expect(await page.locator('#sec-cal').evaluate(e => e.inert)).toBe(true);
  // 戻るボタン（設定の画面の左上）で、開く前のタブ（カレンダー）に戻る
  await page.locator('#set-back').click();
  await expect(page.locator('.app')).not.toHaveClass(/pushed/);
  await expect(page.locator('#sec-cal')).toHaveClass(/active/);
  await expect(page.locator('#settings-btn')).toBeVisible();
  expect(await page.evaluate(() => 'sw' in window)).toBe(false);
});

test('通知から開いたとき: 知らない画面の名前は無視して、ホームのまま', async ({ page }) => {
  await open(page, '/?tab=set');
  await expect(page.locator('#sec-home')).toHaveClass(/active/);
});

