// 画面比較（D20 の 0・D51）: 設定（カード・カテゴリ・予算・共有・通知・読み込み）
// 共通の手順（ログイン・待つ・写し）は helpers.mjs。このファイルの最初に、テスト用のユーザーのデータを入れ直す（ほかのファイルの操作に左右されない）
import { test, expect } from '@playwright/test';
import { open, settle, closeAll, dom, shot, reseed, ID_HEAD } from './helpers.mjs';
import { EMAIL, PASSWORD, NOW } from './constants.mjs';

test.beforeAll(reseed);

test('書き出したファイルを読み込みの確認画面で開いて閉じる', async ({ page }) => {
  await open(page);
  await closeAll(page);
  await page.locator('#settings-btn').click();
  const downloadPromise = page.waitForEvent('download');
  await page.locator('#backup-export-btn').click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/^maney-export-\d{4}-\d{2}-\d{2}\.json$/);
  const filePath = await download.path();
  const chooseExport = async () => {
    const chooserPromise = page.waitForEvent('filechooser');
    await page.locator('#backup-import-btn').click();
    await (await chooserPromise).setFiles(filePath);
  };
  await chooseExport();
  await expect(page.locator('#import-sheet')).toBeVisible();
  await expect(page.locator('#import-file')).toContainText('書き出したファイル');
  await page.locator('#import-cancel').click();
  await expect(page.locator('#import-sheet')).not.toBeVisible();
  await chooseExport();
  await expect(page.locator('#import-sheet')).toBeVisible();
  await page.locator('#import-close').click();
  await expect(page.locator('#import-sheet')).not.toBeVisible();
  expect(await page.evaluate(() => 'exportBackup' in window)).toBe(false);
});

test('設定の予算を変えると保存され、ホームの「くわしく」の予算に出る。元に戻せる（D47 の手順6）', async ({ page }) => {
  await open(page);
  await closeAll(page);
  await page.locator('#settings-btn').click();
  const bud = page.locator('#set-bud');
  const original = await bud.inputValue();
  await bud.fill('54321');
  await bud.dispatchEvent('change');
  await expect(page.locator('#ui-toast')).toContainText('設定を保存しました');
  await page.locator('#nav-home').click();
  await page.locator('#home-more-btn').click();
  await expect(page.locator('#h-budlbl')).toContainText('¥54,321');
  await page.locator('#home-more-close').click();
  // 元に戻す（あとのテストの画面を変えないように）
  await page.locator('#settings-btn').click();
  await expect(bud).toHaveValue('54321'); // 開き直すと、保存した設定の行から読む
  await bud.fill(original);
  await bud.dispatchEvent('change');
  await page.locator('#nav-home').click();
  await page.locator('#home-more-btn').click();
  await expect(page.locator('#h-budlbl')).toContainText(`¥${Number(original || 0).toLocaleString()}`);
  await page.locator('#home-more-close').click();
});

test('設定のカテゴリとカードを実際の操作で追加・編集・削除する', async ({ page }) => {
  await open(page);
  await closeAll(page);
  await page.locator('#settings-btn').click();
  await page.locator('#new-cat-exp').fill('操作テストのカテゴリ');
  await page.locator('#add-cat-exp').click();
  const category = page.locator('#cat-exp-tags .cat-tag').filter({ hasText: '操作テストのカテゴリ' });
  await expect(category).toBeVisible();
  await category.locator('button').click();
  await expect(category).toHaveCount(0);

  await page.locator('#cn-name').fill('操作テストのカード');
  await page.locator('#cn-close-eom').check();
  await expect(page.locator('#cn-close')).toBeDisabled();
  await page.locator('#cn-bill').fill('27');
  await page.locator('#add-card').click();
  const card = page.locator('#card-list-sec > div').filter({ hasText: '操作テストのカード' });
  await expect(card).toBeVisible();
  // 使っているカードと同じ名前は、DB が受け付けないので、保存する前に知らせる（D47 の手順5）
  await page.locator('#cn-name').fill('操作テストのカード');
  await page.locator('#cn-close').fill('15');
  await page.locator('#cn-bill').fill('10');
  await page.locator('#add-card').click();
  await expect(page.locator('#ui-toast')).toContainText('「操作テストのカード」はもうあります');
  await expect(card).toHaveCount(1);
  await page.locator('#cn-name').fill('');
  await card.locator('[data-card-action="edit"]').click();
  await expect(page.locator('#card-edit-mbg')).toHaveClass(/open/);
  await page.locator('#ce-name').fill('操作テストのカード編集');
  await page.locator('#card-edit-mbg [data-card-action="save-edit"]').click();
  await expect(page.locator('#card-edit-mbg')).not.toHaveClass(/open/);
  const edited = page.locator('#card-list-sec > div').filter({ hasText: '操作テストのカード編集' });
  await expect(edited).toBeVisible();
  await edited.locator('[data-card-action="bill-change"]').first().fill('1234');
  await edited.locator('[data-card-action="bill-change"]').first().dispatchEvent('change');
  await expect(edited.locator('[data-card-action="bill-change"]').first()).toHaveValue('1234');
  await edited.locator('[data-card-action="delete"]').click();
  await expect(edited).toHaveCount(0);
  expect(await page.evaluate(() => 'addCatExp' in window || 'addCard' in window)).toBe(false);
});

test('HTML 特殊文字を含むカード名を文字として表示する', async ({ page }) => {
  await open(page);
  await closeAll(page);
  await page.locator('#settings-btn').click();
  const name = '試験 <img src=x onerror=alert(1)> & "カード"';
  await page.locator('#cn-name').fill(name);
  await page.locator('#cn-close').fill('15');
  await page.locator('#cn-bill').fill('27');
  await page.locator('#add-card').click();
  const list = page.locator('#card-list-sec');
  await expect(list.getByText(name, { exact: true })).toBeVisible();
  await expect(list.locator('img')).toHaveCount(0);
});

// カレンダーの共有（D39）。サーバーの共有用の関数は、DB のテスト（supabase/tests/database/14_calendar_share.test.sql）で確かめた。
// ここでは、画面（切り替え・見るだけ・自分の分と混ざらない）を、関数の答えを固定して確かめる

test('設定の共有: コードが出て、知らないコードの申請はエラーになる', async ({ page }) => {
  await open(page);
  await closeAll(page);
  await page.locator('#settings-btn').click();
  await settle(page);
  await expect(page.locator('#share-code')).toHaveText(/^[0-9a-f]{4}(-[0-9a-f]{4}){3}$/);
  await expect(page.locator('#share-list')).toContainText('まだ誰ともつながっていません');
  await page.locator('#share-code-input').fill('0000-0000-0000-0000');
  await page.locator('#share-request').click();
  await expect(page.locator('#share-msg')).toContainText('コードが見つかりません');
  // 名前を保存できる（申請を受けた人には、この名前だけが見える）。空では保存できない
  await page.locator('#share-name').fill('  ');
  await page.locator('#share-name-save').click();
  await expect(page.locator('#share-msg')).toContainText('名前を入れてください');
  await page.locator('#share-name').fill('テスト太郎');
  await page.locator('#share-name-save').click();
  await expect(page.locator('#share-msg')).toBeHidden();
  // 入力欄を空にして、別のタブから設定に戻ると、サーバーに保存した名前が戻る
  await page.locator('#share-name').fill('');
  await page.locator('#nav-cal').click();
  await page.locator('#settings-btn').click();
  await expect(page.locator('#share-name')).toHaveValue('テスト太郎');
});

// 通知（Issue #189・D36）。手元の開発サーバーには Service Worker がないので、「使えません」の案内が出て、ボタンは出ない。
// 実際に届くことは、実機（iPhone）で確かめる

test('設定の通知: Service Worker のない環境では、案内だけが出る', async ({ page }) => {
  await open(page);
  await closeAll(page);
  await page.locator('#settings-btn').click();
  await settle(page);
  await expect(page.locator('#push-status')).toContainText('この環境では通知を使えません');
  await expect(page.locator('#push-actions')).toBeHidden();
});

// 通知を押してアプリが開いたとき（?tab=〇〇）、その画面を開く（D36）。開いたら URL から消す。知らない名前は無視する

test('設定（写し）', async ({ page }) => {
  await open(page);
  await closeAll(page);
  await page.locator('#settings-btn').click();
  await settle(page);
  await expect(page.locator('#share-code')).toHaveText(/^[0-9a-f]{4}-/); // 共有コードを読み終えるまで待つ（D39）
  expect.soft(await dom(page, '#sec-set')).toMatchSnapshot('set.html');
  await shot(page, 'set.png', { mask: [page.locator('canvas'), page.locator('#share-code')] });
});

test('入力画面（写し）', async ({ page }) => {
  await open(page);
  await closeAll(page);
  // [名前, 画面の操作, 写す要素, 写真も撮るか]
  const modals = [
    ['card-edit', async () => { await page.locator('#settings-btn').click(); await page.locator('#card-list-sec [data-card-action="edit"]').first().click(); }, '#card-edit-mbg', false],
  ];
  for (const [name, openIt, selector, withShot] of modals) {
    await openIt();
    await settle(page);
    expect.soft(await dom(page, selector)).toMatchSnapshot(`modal-${name}.html`);
    if (withShot) await shot(page, `modal-${name}.png`, { fullPage: false });
    await closeAll(page);
  }
});
