// 画面比較（D20 の 0・D51）: 家計簿（記録・分析・毎月のお金）
// 共通の手順（ログイン・待つ・写し）は helpers.mjs。このファイルの最初に、テスト用のユーザーのデータを入れ直す（ほかのファイルの操作に左右されない）
// 記録する・直す・毎月のお金のシートは、下に浮かぶシート（Base UI の Drawer。D51）。閉じているときは DOM にない。閉じるのは Esc
import { test, expect } from '@playwright/test';
import { open, settle, closeAll, dom, shot, reseed } from './helpers.mjs';

test.beforeAll(reseed);

const tab = (page, i) => page.locator('#ldg-main-tabs [role=radio]').nth(i);
// 数字キーで金額を入れる（'2400' なら 2・4・0・0 を押す）
async function typeAmount(page, sheet, digits) {
  for (const d of digits) await page.locator(`${sheet} .k-key[data-key="${d}"]`).click();
}
// シートを Esc で閉じて、閉じ終わるのを待つ
async function closeSheet(page, sheet) {
  await page.keyboard.press('Escape');
  await expect(page.locator(sheet)).toHaveCount(0);
}
async function openLedger(page) {
  await open(page);
  await closeAll(page);
  await page.locator('#nav-ledger').click();
}

test('家計簿（記録・分析・毎月のお金）', async ({ page }) => {
  await openLedger(page);
  await settle(page);
  expect.soft(await dom(page, '#sec-ledger')).toMatchSnapshot('ledger-list.html');
  await shot(page, 'ledger-list.png');
  for (const [i, name] of [[1, 'graph'], [2, 'monthly']]) {
    await tab(page, i).click();
    await expect(tab(page, i)).toHaveAttribute('aria-checked', 'true');
    await settle(page);
    expect.soft(await dom(page, '#sec-ledger')).toMatchSnapshot(`ledger-${name}.html`);
  }
});

test('分析: 月の棒を選ぶ・ほかの見方を押した先のページで開く', async ({ page }) => {
  await openLedger(page);
  await tab(page, 1).click();
  // 月ごとの支出の棒は、選んだ月が押された状態。前の月へ動かすと、選ぶ月も動く
  const bars = page.locator('#ana-months .mb');
  await expect(bars).toHaveCount(6);
  await expect(bars.last()).toHaveAttribute('aria-pressed', 'true');
  await bars.last().focus();
  await page.keyboard.press('ArrowLeft');
  await expect(bars.nth(4)).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#ana-cats')).toContainText('10月のカテゴリ別');
  // ほかの見方: 押すと、押した先のページで開き、戻るで閉じる
  await page.locator('#ana-more .rowline').first().click();
  await expect(page.locator('#ldg-more-page')).toHaveClass(/open/);
  await expect(page.locator('#ldg-more-page')).toContainText('曜日ごとの支出');
  await page.locator('#ldg-more-page-back').click();
  await expect(page.locator('#ldg-more-page')).not.toHaveClass(/open/);
  // 開いたままほかのタブへ行き、設定から「毎月のお金」を開くと、押した先のページは閉じる
  await page.locator('#ana-more .rowline').nth(1).click();
  await expect(page.locator('#ldg-more-page')).toHaveClass(/open/);
  await page.locator('#nav-home').click();
  await page.locator('#settings-btn').click();
  await page.locator('#settings-open-monthly').click();
  await expect(page.locator('#ldg-more-page')).not.toHaveClass(/open/);
  await expect(page.locator('#ldg-monthly-sec')).toBeVisible();
});

test('家計簿の選択肢と毎月のお金の編集シート', async ({ page }) => {
  await openLedger(page);
  // 一覧の行を押すと「記録を直す」が開く。収入にすると、受け取り方を選べる
  await page.locator('#ldg-list .ldg-row').first().click();
  await expect(page.locator('#ldg-edit-mbg')).toBeVisible();
  await page.locator('#ldg-edit-mbg [data-ledger-action="edit-type-income"]').click();
  const editReceive = page.locator('#lde-receive [role=radio]').filter({ hasText: '口座' });
  await editReceive.click();
  await expect(editReceive).toHaveAttribute('aria-checked', 'true');
  await closeSheet(page, '#ldg-edit-mbg');

  // 記録する: 支出・収入の切り替え、カテゴリ、支払い、毎月くり返す
  await page.locator('#ldg-add-expense').click();
  await expect(page.locator('#ldg-mbg')).toBeVisible();
  await expect(page.locator('#ldg-mbg-title')).toHaveText('支出を記録');
  await page.locator('#ldg-mbg [data-ledger-action="type-income"]').click();
  await expect(page.locator('#ldg-mbg-title')).toHaveText('収入を記録');
  const receive = page.locator('#ldg-receive [role=radio]').filter({ hasText: '口座' });
  await receive.click();
  await expect(receive).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('#ldg-pay-hint')).toContainText('口座の残高に足します');
  await page.locator('#ldg-mbg [data-ledger-action="type-expense"]').click();
  const lastCat = page.locator('#ldg-cats [role=radio]').last();
  await lastCat.click();
  await expect(lastCat).toHaveAttribute('aria-checked', 'true');
  const bank = page.locator('#ldg-pay [role=radio]').nth(1);
  await bank.click();
  await expect(bank).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('#ldg-pay-hint')).toContainText('口座の残高から引きます');
  // 数字キーのほか、キーボードの数字と Backspace でも入れられる
  await page.keyboard.type('450');
  await page.keyboard.press('Backspace');
  await expect(page.locator('#ldg-amount')).toHaveText('45');
  await page.locator('#ldg-repeat').click();
  await expect(page.locator('#ldg-repeat')).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('#ldg-repeat-hint')).toBeVisible();
  await expect(page.locator('#ldg-cats')).toHaveCount(0); // くり返すときは、カテゴリは残らないので出さない
  await expect(page.locator('#ldg-mbg-title')).toHaveText('毎月のお金を追加');
  await closeSheet(page, '#ldg-mbg');

  // 金額が 0 の間は、記録するボタンを押せない
  await page.locator('#ldg-add-expense').click();
  await expect(page.locator('#ldg-mbg [data-ledger-action="save-add"]')).toBeDisabled();
  await typeAmount(page, '#ldg-mbg', '123');
  await page.locator('#ldg-mbg [aria-controls="ldg-fields"]').click();
  await page.locator('#ldg-name').fill('イベント登録の家計簿確認');
  await page.locator('#ldg-mbg [data-ledger-action="save-add"]').click();
  await expect(page.locator('#ldg-mbg')).toHaveCount(0);
  // 今日のまとまりに入る。行を押して直すシートから消すと、数秒「元に戻す」が出る
  const row = () => page.locator('#ldg-list .ldg-row').filter({ hasText: 'イベント登録の家計簿確認' });
  await expect(page.locator('#ldg-list .ldg-day').filter({ hasText: '今日' })).toContainText('イベント登録の家計簿確認');
  await row().click();
  await page.locator('#ldg-edit-mbg [data-ledger-action="delete-edit"]').click();
  await expect(page.locator('#ldg-list')).not.toContainText('イベント登録の家計簿確認');
  await page.getByRole('button', { name: '元に戻す' }).click();
  await expect(row()).toHaveCount(1);
  await row().click();
  await page.locator('#ldg-edit-mbg [data-ledger-action="delete-edit"]').click();
  await expect(page.locator('#ldg-list')).not.toContainText('イベント登録の家計簿確認');

  // 毎月のお金: 追加は「毎月くり返す」を選んだ状態で開く。名前がないと入れられない
  await tab(page, 2).click();
  await page.locator('#ldg-monthly-add').click();
  await expect(page.locator('#ldg-repeat')).toHaveAttribute('aria-checked', 'true');
  await typeAmount(page, '#ldg-mbg', '500');
  await page.locator('#ldg-mbg [data-ledger-action="save-add"]').click();
  await expect(page.locator('#ldg-name-err')).toBeVisible();
  await closeSheet(page, '#ldg-mbg');
  // 1つを押すとシート。金額を変える画面は、金額が空の間は押せない。戻るで元の画面に戻る
  await page.locator('#monthly-list .monthly-row').first().click();
  await expect(page.locator('#monthly-sheet')).toBeVisible();
  await page.locator('#monthly-change').click();
  await expect(page.locator('#monthly-sheet [data-monthly-action="change-amount"]')).toBeDisabled();
  await page.locator('#monthly-amount-back').click();
  await expect(page.locator('#monthly-change')).toBeVisible();
  await closeSheet(page, '#monthly-sheet');
  // 設定から「毎月のお金」を開ける
  await tab(page, 0).click();
  await page.locator('#settings-btn').click();
  await page.locator('#settings-open-monthly').click();
  await expect(page.locator('#ldg-monthly-sec')).toBeVisible();
  expect(await page.evaluate(() => 'selLdgType' in window || 'stopMonthly' in window)).toBe(false);
});

test('家計簿をカード払いで追加し、編集して口座払いにして保存し、消す（D47 の手順3）', async ({ page }) => {
  await openLedger(page);
  await page.locator('#ldg-add-expense').click();
  await typeAmount(page, '#ldg-mbg', '2400');
  await page.locator('#ldg-mbg [aria-controls="ldg-fields"]').click();
  await page.locator('#ldg-name').fill('行の保存の確認');
  const cat = page.locator('#ldg-cats [role=radio]').nth(1);
  const catName = (await cat.textContent()).trim();
  await cat.click();
  const card = page.locator('#ldg-pay [role=radio]').nth(2); // 現金・口座のあとの、最初のカード
  const cardName = (await card.textContent()).trim();
  await card.click();
  await expect(page.locator('#ldg-pay-hint')).toContainText('カードの引き落とし日');
  await page.locator('#ldg-mbg [data-ledger-action="save-add"]').click();
  await expect(page.locator('#ldg-mbg')).toHaveCount(0);

  const item = () => page.locator('#ldg-list .ldg-row').filter({ hasText: '行の保存の確認' });
  await expect(item()).toContainText(catName);
  await expect(item()).toContainText(cardName);
  await expect(item()).toContainText('2,400');

  await item().click();
  await expect(page.locator('#ldg-edit-mbg')).toBeVisible();
  await expect(page.locator('#lde-pay [aria-checked=true]')).toHaveText(cardName);
  await expect(page.locator('#lde-amount')).toHaveText('2,400');
  await typeAmount(page, '#ldg-edit-mbg', ['del', 'del', 'del', 'del', '2', '5', '0', '0']);
  await page.locator('#lde-pay [role=radio]').nth(1).click(); // 口座
  await page.locator('#ldg-edit-mbg [data-ledger-action="save-edit"]').click();
  await expect(page.locator('#ldg-edit-mbg')).toHaveCount(0);
  await expect(item()).toContainText('口座');
  await expect(item()).toContainText('2,500');
  await expect(item()).toContainText(catName);

  await item().click();
  await page.locator('#ldg-edit-mbg [data-ledger-action="delete-edit"]').click();
  await expect(page.locator('#ldg-list')).not.toContainText('行の保存の確認');
});

test('入力画面（写し）', async ({ page }) => {
  await openLedger(page);
  // [名前, 画面の操作, 写す要素, 写真も撮るか]
  const modals = [
    ['ledger-add', async () => { await tab(page, 0).click(); await page.locator('#ldg-add-expense').click(); }, '#ldg-mbg', true],
    ['ledger-edit', async () => { await tab(page, 0).click(); await page.locator('#ldg-list .ldg-row').first().click(); }, '#ldg-edit-mbg', false],
    ['monthly-edit', async () => { await tab(page, 2).click(); await page.locator('#monthly-list .monthly-row').first().click(); }, '#monthly-sheet', false],
  ];
  for (const [name, openIt, selector, withShot] of modals) {
    await openIt();
    await expect(page.locator(selector)).toBeVisible();
    await settle(page);
    expect.soft(await dom(page, selector)).toMatchSnapshot(`modal-${name}.html`);
    if (withShot) await shot(page, `modal-${name}.png`, { fullPage: false });
    await closeSheet(page, selector);
  }
});
