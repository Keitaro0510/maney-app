// 画面比較（D20 の 0・D51）: タスク
// 共通の手順（ログイン・待つ・写し）は helpers.mjs。このファイルの最初に、テスト用のユーザーのデータを入れ直す（ほかのファイルの操作に左右されない）
import { test, expect } from '@playwright/test';
import { open, settle, closeAll, dom, shot, reseed, ID_HEAD } from './helpers.mjs';
import { EMAIL, PASSWORD, NOW } from './constants.mjs';

test.beforeAll(reseed);

test('タスクの追加・編集・削除をボタンとフォームで行う', async ({ page }) => {
  await open(page);
  await page.locator('#task-startup [data-task-action="close"]').click();
  await expect(page.locator('#task-startup')).not.toBeVisible();
  await page.locator('#home-tasks').click();
  await expect(page.locator('#task-startup')).toBeVisible();
  await page.locator('#task-startup [data-task-action="all"]').click();
  await expect(page.locator('#sec-task')).toHaveClass(/active/);
  await page.locator('#task-add-due input[type="date"]').fill('2026-11-15');
  await expect(page.locator('#task-add-due [data-due="pick"]')).toHaveClass(/on/);
  await page.locator('#task-add-due button[data-due="today"]').click();
  await expect(page.locator('#task-add-due button[data-due="today"]')).toHaveAttribute('aria-pressed', 'true');

  const title = 'イベント登録の確認';
  await page.locator('#task-add-title').fill(title);
  await page.locator('#task-add-title').press('Enter');
  const row = page.locator('#task-list .check-row').filter({ hasText: title });
  await expect(row).toBeVisible();
  await row.locator('.task-edit').click();
  await page.locator('#task-sheet [data-task-action="close"]').first().click();
  await expect(page.locator('#task-sheet')).not.toBeVisible();
  await row.locator('.task-edit').click();
  await page.locator('#task-sheet .task-sheet-due button[data-due="tomorrow"]').click();
  await expect(page.locator('#task-due')).not.toHaveValue('');
  await page.locator('#task-sheet [data-task-action="save"]').click();
  await expect(page.locator('#task-sheet')).not.toBeVisible();
  await row.locator('.task-edit').click();
  await page.locator('#task-sheet [data-task-action="delete"]').click();
  await expect(row).toHaveCount(0);
});

test('タスクの複数タグを付け外し、タグで一覧を絞る', async ({ page }) => {
  await open(page);
  await page.locator('#task-startup [data-task-action="all"]').click();
  await page.locator('#task-add-title').fill('タグの確認');
  await page.locator('#task-add-tags').fill('仕事、就活、仕事');
  await page.locator('#sec-task .task-add button[type="submit"]').click();
  const row = page.locator('#task-list .check-row').filter({ hasText: 'タグの確認' });
  await expect(row.locator('.task-tag')).toHaveText(['仕事', '就活']);
  await expect(page.locator('#task-add-tag-suggestions button').filter({ hasText: '仕事' })).toBeVisible();
  await page.locator('#task-filter button').filter({ hasText: '就活' }).click();
  await expect(row).toBeVisible();
  await page.locator('#task-filter button').filter({ hasText: '仕事' }).click();
  await expect(row).toBeVisible();
  await row.locator('.task-edit').click();
  await page.locator('#task-edit-tag-suggestions button').filter({ hasText: '仕事' }).click();
  await expect(page.locator('#task-tags')).toHaveValue('就活');
  await page.locator('#task-tags').fill('お金');
  await page.locator('#task-sheet [data-task-action="save"]').click();
  await expect(page.locator('#task-filter button').filter({ hasText: '仕事' })).toHaveCount(0);
  await page.locator('#task-filter button').filter({ hasText: 'お金' }).click();
  await expect(row).toBeVisible();
  await expect(row.locator('.task-tag')).toHaveText('お金');
  await row.locator('.task-edit').click();
  await page.locator('#task-sheet [data-task-action="delete"]').click();
});

test('通知から開いたとき: ?tab=task でタスクの画面が開く', async ({ page }) => {
  await open(page, '/?tab=task', { anyScreen: true });
  await expect(page.locator('#sec-task')).toHaveClass(/active/);
  await expect(page.locator('#sec-home')).not.toHaveClass(/active/);
  expect(new URL(page.url()).searchParams.has('tab')).toBe(false);
});

test('タスク（写し）', async ({ page }) => {
  await open(page);
  await closeAll(page);
  await page.locator('#nav-task').click();
  await settle(page);
  expect.soft(await dom(page, '#sec-task')).toMatchSnapshot('task.html');
  await shot(page, 'task.png');
});

test('入力画面（写し）', async ({ page }) => {
  await open(page);
  await closeAll(page);
  // [名前, 画面の操作, 写す要素, 写真も撮るか]
  const modals = [
    ['task-edit', async () => { await page.locator('#nav-task').click(); await page.locator('#task-list .task-edit').first().click(); }, '#task-sheet', false],
  ];
  for (const [name, openIt, selector, withShot] of modals) {
    await openIt();
    await settle(page);
    expect.soft(await dom(page, selector)).toMatchSnapshot(`modal-${name}.html`);
    if (withShot) await shot(page, `modal-${name}.png`, { fullPage: false });
    await closeAll(page);
  }
});
