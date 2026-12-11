// 画面比較（D20 の 0・D51）: 家計簿・毎月のお金
// 共通の手順（ログイン・待つ・写し）は helpers.mjs。このファイルの最初に、テスト用のユーザーのデータを入れ直す（ほかのファイルの操作に左右されない）
import { test, expect } from '@playwright/test';
import { open, settle, closeAll, dom, shot, reseed, ID_HEAD } from './helpers.mjs';
import { EMAIL, PASSWORD, NOW } from './constants.mjs';

test.beforeAll(reseed);

test('家計簿（記録・グラフ・毎月のお金）', async ({ page }) => {
  await open(page);
  await closeAll(page);
  await page.locator('#nav-ledger').click();
  await settle(page);
  expect.soft(await dom(page, '#sec-ledger')).toMatchSnapshot('ledger-list.html');
  await shot(page, 'ledger-list.png');
  for (const tab of ['graph', 'monthly']) {
    await page.locator('#ldg-main-tabs button').nth(['list', 'graph', 'monthly'].indexOf(tab)).click();
    await settle(page);
    expect.soft(await dom(page, '#sec-ledger')).toMatchSnapshot(`ledger-${tab}.html`);
  }
});

test('家計簿の選択肢と毎月のお金の編集シート', async ({ page }) => {
  await open(page);
  await closeAll(page);
  await page.locator('#nav-ledger').click();
  const header = page.locator('#ldg-list .ldg-day-header').first();
  await header.focus();
  await header.press('Enter');
  await expect(header).toHaveAttribute('aria-expanded', 'true');
  await header.press('Space');
  await expect(header).toHaveAttribute('aria-expanded', 'false');
  await header.click();
  await page.locator('#ldg-list [data-ledger-action="list-edit"]').first().click();
  await expect(page.locator('#ldg-edit-mbg')).toHaveClass(/open/);
  await page.locator('#ldg-edit-mbg [data-ledger-action="edit-type-income"]').click();
  await page.locator('#lde-receive-chips [data-value="口座振込"]').click();
  await expect(page.locator('#lde-receive-chips [data-value="口座振込"]')).toHaveClass(/sel/);
  await page.locator('#ldg-edit-mbg [data-ledger-action="close-edit"]').click();

  await page.locator('#sec-ledger [data-ledger-action="open-add"]').click();
  await expect(page.locator('#ldg-mbg')).toHaveClass(/open/);
  await page.locator('#ldg-mbg [data-ledger-action="type-income"]').click();
  await page.locator('#ldg-receive-chips [data-value="口座振込"]').click();
  await expect(page.locator('#ldg-receive-chips [data-value="口座振込"]')).toHaveClass(/sel/);
  await page.locator('#ldg-mbg [data-ledger-action="type-expense"]').click();
  await page.locator('#cat-chips [data-ledger-action="select-cat"]').last().click();
  await expect(page.locator('#cat-chips [data-ledger-action="select-cat"]').last()).toHaveClass(/sel/);
  await page.locator('#ldg-pay-chips [data-ledger-action="select-pay"]').nth(1).click();
  await expect(page.locator('#ldg-pay-chips [data-ledger-action="select-pay"]').nth(1)).toHaveClass(/sel/);
  await page.locator('#ldg-repeat').check();
  await expect(page.locator('#ldg-repeat-hint')).toBeVisible();
  await page.locator('#ldg-mbg [data-ledger-action="close-add"]').click();

  await page.locator('#sec-ledger [data-ledger-action="open-add"]').click();
  await page.locator('#ldg-amount').fill('123');
  await page.locator('#ldg-name').fill('イベント登録の家計簿確認');
  await page.locator('#ldg-mbg [data-ledger-action="save-add"]').click();
  await expect(page.locator('#ldg-mbg')).not.toHaveClass(/open/);
  // 今日のまとまりは、上で開いたまま（保存しても、開いていたまとまりは閉じない。D50）
  const addedGroup = page.locator('#ldg-list .ldg-day-group').filter({ hasText: 'イベント登録の家計簿確認' });
  await expect(addedGroup.locator('.ldg-day-header')).toHaveAttribute('aria-expanded', 'true');
  await addedGroup.locator('.ri').filter({ hasText: 'イベント登録の家計簿確認' }).locator('[data-ledger-action="list-delete"]').click();
  await expect(page.locator('#ldg-list')).not.toContainText('イベント登録の家計簿確認');

  await page.locator('#ldg-main-tabs button').nth(2).click();
  await page.locator('#sec-ledger [data-ledger-action="open-monthly-add"]').click();
  await expect(page.locator('#ldg-repeat')).toBeChecked();
  await page.locator('#ldg-mbg [data-ledger-action="close-add"]').click();
  await page.locator('#monthly-list .monthly-row').first().click();
  await expect(page.locator('#monthly-sheet')).toBeVisible();
  await page.locator('#monthly-sheet [data-monthly-action="change-amount"]').click();
  await expect(page.locator('#monthly-amount-err')).toBeVisible();
  await page.locator('#monthly-sheet [data-monthly-action="close"]').click();
  await expect(page.locator('#monthly-sheet')).not.toBeVisible();
  await page.locator('#settings-btn').click();
  await page.locator('#settings-open-monthly').click();
  await expect(page.locator('#ldg-monthly-sec')).toBeVisible();
  expect(await page.evaluate(() => 'selLdgType' in window || 'stopMonthly' in window)).toBe(false);
});

test('家計簿をカード払いで追加し、編集して口座払いにして保存し、消す（D47 の手順3）', async ({ page }) => {
  await open(page);
  await closeAll(page);
  await page.locator('#nav-ledger').click();
  await page.locator('#sec-ledger [data-ledger-action="open-add"]').click();
  await page.locator('#ldg-amount').fill('2400');
  await page.locator('#ldg-name').fill('行の保存の確認');
  const cat = page.locator('#cat-chips [data-ledger-action="select-cat"]').nth(1);
  const catName = (await cat.textContent()).trim();
  await cat.click();
  const card = page.locator('#ldg-pay-chips [data-ledger-action="select-pay"]').nth(2); // 現金・口座のあとの、最初のカード
  const cardName = (await card.textContent()).trim();
  await card.click();
  await expect(page.locator('#ldg-pay-hint')).toContainText('カードの引き落とし日');
  await page.locator('#ldg-mbg [data-ledger-action="save-add"]').click();
  await expect(page.locator('#ldg-mbg')).not.toHaveClass(/open/);

  const group = page.locator('#ldg-list .ldg-day-group').filter({ hasText: '行の保存の確認' });
  await group.locator('.ldg-day-header').click();
  const item = () => group.locator('.ri').filter({ hasText: '行の保存の確認' });
  await expect(item()).toContainText(catName);
  await expect(item()).toContainText(cardName);
  await expect(item()).toContainText('2,400');

  await item().locator('[data-ledger-action="list-edit"]').click();
  await expect(page.locator('#ldg-edit-mbg')).toHaveClass(/open/);
  await expect(page.locator('#lde-pay-chips .pay-chip.sel')).toHaveText(cardName);
  await page.locator('#lde-amount').fill('2500');
  await page.locator('#lde-pay-chips [data-ledger-action="select-edit-pay"]').nth(1).click(); // 口座
  await page.locator('#ldg-edit-mbg [data-ledger-action="save-edit"]').click();
  await expect(page.locator('#ldg-edit-mbg')).not.toHaveClass(/open/);
  // 保存しても、開いていた日のまとまりは閉じない（D50）
  await expect(group.locator('.ldg-day-header')).toHaveAttribute('aria-expanded', 'true');
  await expect(item()).toContainText('口座');
  await expect(item()).toContainText('2,500');
  await expect(item()).toContainText(catName);

  await item().locator('[data-ledger-action="list-delete"]').click();
  await expect(page.locator('#ldg-list')).not.toContainText('行の保存の確認');
});

test('入力画面（写し）', async ({ page }) => {
  await open(page);
  await closeAll(page);
  // [名前, 画面の操作, 写す要素, 写真も撮るか]
  const modals = [
    ['ledger-edit', async () => { await page.locator('#nav-ledger').click(); await page.locator('#ldg-list .ldg-day-header').first().click(); await page.locator('#ldg-list [data-ledger-action="list-edit"]').first().click(); }, '#ldg-edit-mbg', false],
    ['monthly-edit', async () => { await page.locator('#nav-ledger').click(); await page.locator('#ldg-main-tabs button').nth(2).click(); await page.locator('#monthly-list .monthly-row').first().click(); }, '#monthly-sheet', false],
  ];
  for (const [name, openIt, selector, withShot] of modals) {
    await openIt();
    await settle(page);
    expect.soft(await dom(page, selector)).toMatchSnapshot(`modal-${name}.html`);
    if (withShot) await shot(page, `modal-${name}.png`, { fullPage: false });
    await closeAll(page);
  }
});
