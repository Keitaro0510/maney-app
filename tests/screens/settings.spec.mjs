// 画面比較（D20 の 0・D51）: 設定（一覧と、押した先のページ: カテゴリ・カード・ATM・共有・通知・書き出しと読み込み）
// 共通の手順（ログイン・待つ・写し）は helpers.mjs。このファイルの最初に、テスト用のユーザーのデータを入れ直す（ほかのファイルの操作に左右されない）
// 写しのテストは、データを変えるテストより前に置く（足したカードなどが写らないように）
import { test, expect } from '@playwright/test';
import { open, settle, closeAll, dom, shot, reseed } from './helpers.mjs';
import { EMAIL, DEFAULT_EMAIL } from './constants.mjs';

test.beforeAll(reseed);

/** 設定を開く */
const openSettings = async page => {
  await page.locator('#settings-btn').click();
  await expect(page.locator('.app')).toHaveClass(/pushed/);
};
/** 設定の一覧の行を押して、押した先のページを開く */
const openPage = async (page, key) => {
  await page.locator(`#set-go-${key}`).click();
  await expect(page.locator(`#set-${key}`)).toHaveClass(/open/);
};
/** シートが開き終わるまで待つ（開く動きの間は data-starting-style が付いている） */
const sheetOpened = async (page, selector) => {
  await expect(page.locator(selector)).toBeVisible();
  await expect(page.locator(selector)).not.toHaveAttribute('data-starting-style');
  await settle(page);
};
/** 開いているシート（Base UI の Drawer）を Esc で閉じる */
const closeSheet = async page => {
  await page.keyboard.press('Escape');
  await expect(page.locator('.sheet-viewport')).toHaveCount(0);
};
/** ホームの「くわしく」を閉じる（Esc。シートの形が変わっても使えるように） */
const closeHomeMore = async page => {
  await page.keyboard.press('Escape');
  await expect(page.locator('#h-budlbl')).not.toBeVisible();
};
/**
 * DOM の写し（共有のコードと行の id は dom がそろえる）。ほかに、環境で変わるものをそろえる:
 * ログイン中のメール（SCREENS_EMAIL で変えられる）・Base UI が作る id（描く順で変わる）・シートの高さ（字の形で変わる。Linux の CI と違う）
 */
const setDom = async (page, selector) => (await dom(page, selector)).replaceAll(EMAIL, DEFAULT_EMAIL)
  .replace(/(?<=[" ])base-ui-[\w-]+/g, 'base-ui-id')
  .replace(/ style="--drawer-[^"]*"/g, '');

test('設定（写し）', async ({ page }) => {
  await open(page);
  await closeAll(page);
  await openSettings(page);
  await settle(page);
  await expect(page.locator('#set-go-share')).toContainText('まだ'); // 共有の状態を読み終えるまで待つ（D39）
  await expect(page.locator('#set-go-push')).toContainText('使えません');
  expect.soft(await setDom(page, '#sec-set')).toMatchSnapshot('set.html');
  await shot(page, 'set.png', { mask: [page.locator('canvas'), page.locator('#account-email')] });
});

test('押した先のページ（写し）', async ({ page }) => {
  await open(page);
  await closeAll(page);
  await openSettings(page);
  // [ページ, 写真も撮るか]
  for (const [key, withShot] of [['cats', false], ['cards', true], ['atm', false], ['share', false], ['push', false], ['data', false]]) {
    await openPage(page, key);
    await settle(page);
    if (key === 'share') await expect(page.locator('#share-code')).toHaveText(/^[0-9a-f]{4}-/); // 共有コードを読み終えるまで待つ
    expect.soft(await setDom(page, `#set-${key}`)).toMatchSnapshot(`set-${key}.html`);
    if (withShot) await shot(page, `set-${key}.png`, { fullPage: false });
    await page.locator(`#set-${key}-back`).click();
    await expect(page.locator(`#set-${key}`)).not.toHaveClass(/open/);
  }
});

test('シート（写し）: カードの編集・カテゴリを足す・ATM で引き出す', async ({ page }) => {
  await open(page);
  await closeAll(page);
  await openSettings(page);
  await openPage(page, 'cards');
  await page.getByRole('button', { name: '「Aカード」を編集' }).click();
  await sheetOpened(page, '#card-sheet');
  expect.soft(await setDom(page, '#card-sheet')).toMatchSnapshot('modal-card-edit.html');
  await closeSheet(page);
  await page.locator('#set-cards-back').click();

  await openPage(page, 'cats');
  await page.locator('#cat-add').click();
  await sheetOpened(page, '#cat-sheet');
  expect.soft(await setDom(page, '#cat-sheet')).toMatchSnapshot('set-cat-add.html');
  await closeSheet(page);
  await page.locator('#set-cats-back').click();

  await openPage(page, 'atm');
  await page.locator('#wd-open').click();
  await sheetOpened(page, '#wd-sheet');
  expect.soft(await setDom(page, '#wd-sheet')).toMatchSnapshot('set-atm-sheet.html');
  await shot(page, 'set-atm-sheet.png', { fullPage: false });
  await closeSheet(page);
});

test('押した先のページは、戻る・Esc で一覧に戻り、押した行にフォーカスが戻る。設定を開き直すと一覧から', async ({ page }) => {
  await open(page);
  await closeAll(page);
  await openSettings(page);
  await openPage(page, 'cards');
  await expect(page.locator('#set-cards-back')).toBeFocused();
  // 後ろの一覧は、触れない・読み上げない
  expect(await page.locator('#sec-set > .scroll').evaluate(e => e.inert)).toBe(true);
  await page.keyboard.press('Escape');
  await expect(page.locator('#set-cards')).not.toHaveClass(/open/);
  await expect(page.locator('#set-go-cards')).toBeFocused();
  expect(await page.locator('#sec-set > .scroll').evaluate(e => e.inert)).toBe(false);
  // 一覧で Esc を押すと、設定を閉じる
  await page.keyboard.press('Escape');
  await expect(page.locator('.app')).not.toHaveClass(/pushed/);
  // 押した先を開いたまま、ほかのタブへ移って設定を開き直すと、一覧から見せる
  await openSettings(page);
  await openPage(page, 'atm');
  await page.locator('#nav-cal').click();
  await expect(page.locator('#sec-cal')).toHaveClass(/active/);
  await openSettings(page);
  await expect(page.locator('#set-atm')).not.toHaveClass(/open/);
  // Claude の提案: 押すと提案のシートを開く（D51）
  await expect(page.locator('#set-proposals')).toContainText('なし');
  await page.locator('#set-proposals').click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('.app')).toHaveClass(/pushed/); // 提案のシートを閉じる Esc では、設定は閉じない
});

test('書き出したファイルを読み込みの確認画面で開いて閉じる', async ({ page }) => {
  await open(page);
  await closeAll(page);
  await openSettings(page);
  await openPage(page, 'data');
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
  await expect(page.locator('#import-counts')).toContainText('家計簿');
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
  await openSettings(page);
  const bud = page.locator('#set-bud'), pay = page.locator('#set-pay');
  const original = (await bud.inputValue()).replace(/\D/g, ''), originalPay = await pay.inputValue();
  await bud.fill('54321');
  await bud.dispatchEvent('change');
  await expect(page.locator('#ui-toast')).toContainText('設定を保存しました');
  await pay.selectOption('25'); // 選ぶ欄は、選んだときに保存する
  await page.locator('#nav-home').click();
  await page.locator('#home-more-btn').click();
  await expect(page.locator('#h-budlbl')).toContainText('¥54,321');
  await closeHomeMore(page);
  // 元に戻す（あとのテストの画面を変えないように）
  await openSettings(page);
  await expect(bud).toHaveValue('54,321'); // 開き直すと、保存した設定の行から読む（3けたごとに区切って出す）
  await expect(pay).toHaveValue('25');
  await bud.fill(original);
  await bud.dispatchEvent('change');
  await pay.selectOption(originalPay);
  await page.locator('#nav-home').click();
  await page.locator('#home-more-btn').click();
  await expect(page.locator('#h-budlbl')).toContainText(`¥${Number(original || 0).toLocaleString()}`);
  await closeHomeMore(page);
  await openSettings(page);
  await expect(pay).toHaveValue(originalPay);
});

test('設定のカテゴリとカードを実際の操作で追加・編集・削除する', async ({ page }) => {
  await open(page);
  await closeAll(page);
  await openSettings(page);
  await openPage(page, 'cats');
  await page.locator('#cat-add').click();
  const catSheet = page.locator('#cat-sheet');
  await expect(catSheet).toBeVisible();
  await expect(page.locator('#cat-save')).toBeDisabled();
  // 使っているカテゴリと同じ名前は足せない
  await page.locator('#new-cat-name').fill('食費');
  await expect(catSheet).toContainText('「食費」はもうあります');
  await expect(page.locator('#cat-save')).toBeDisabled();
  await page.locator('#new-cat-name').fill('操作テストのカテゴリ');
  await page.locator('#cat-save').click();
  await expect(catSheet).not.toBeVisible();
  const category = page.locator('#cat-exp .row').filter({ hasText: '操作テストのカテゴリ' });
  await expect(category).toBeVisible();
  // 消すボタンは、編集の間だけ出る
  await expect(category.getByRole('button')).toHaveCount(0);
  await page.locator('#cat-edit').click();
  await category.getByRole('button', { name: '「操作テストのカテゴリ」を消す' }).click();
  await expect(category).toHaveCount(0);
  await page.locator('#cat-edit').click();
  await page.locator('#set-cats-back').click();

  await openPage(page, 'cards');
  const cardSheet = page.locator('#card-sheet');
  await page.locator('#card-add').click();
  await expect(cardSheet).toBeVisible();
  await expect(page.locator('#card-save')).toBeDisabled(); // 名前・締め日・引き落とし日がそろうまで足せない
  await page.locator('#ce-name').fill('操作テストのカード');
  await page.locator('#ce-close').selectOption('31');
  await page.locator('#ce-bill').selectOption('27');
  await page.locator('#card-save').click();
  await expect(cardSheet).not.toBeVisible();
  const card = page.locator('#card-list-sec > div').filter({ hasText: '操作テストのカード' });
  await expect(card).toBeVisible();
  await expect(card).toContainText('月末・翌月27日');
  // 使っているカードと同じ名前は、DB が受け付けないので、保存する前に知らせる（D47 の手順5）
  await page.locator('#card-add').click();
  await page.locator('#ce-name').fill('操作テストのカード');
  await page.locator('#ce-close').selectOption('15');
  await page.locator('#ce-bill').selectOption('10');
  await page.locator('#card-save').click();
  await expect(page.locator('#ui-toast')).toContainText('「操作テストのカード」はもうあります');
  await expect(card).toHaveCount(1);
  await closeSheet(page);
  await card.getByRole('button', { name: '「操作テストのカード」を編集' }).click();
  await expect(cardSheet).toBeVisible();
  await expect(page.locator('#ce-close')).toHaveValue('31');
  await page.locator('#ce-name').fill('操作テストのカード編集');
  await page.locator('#card-save').click();
  await expect(cardSheet).not.toBeVisible();
  const edited = page.locator('#card-list-sec > div').filter({ hasText: '操作テストのカード編集' });
  await expect(edited).toBeVisible();
  await edited.locator('[data-card-action="bill-change"]').first().fill('1234');
  await edited.locator('[data-card-action="bill-change"]').first().dispatchEvent('change');
  await expect(edited.locator('[data-card-action="bill-change"]').first()).toHaveValue('1,234');
  await expect(edited).toContainText('入力済み');
  // 消すのは、編集のシートで2回押す
  await edited.getByRole('button', { name: '「操作テストのカード編集」を編集' }).click();
  await page.locator('#card-delete').click();
  await expect(page.locator('#card-delete')).toHaveText('もう一度押すと消す');
  await expect(edited).toHaveCount(1);
  await page.locator('#card-delete').click();
  await expect(cardSheet).not.toBeVisible();
  await expect(edited).toHaveCount(0);
  expect(await page.evaluate(() => 'addCatExp' in window || 'addCard' in window)).toBe(false);
});

test('HTML 特殊文字を含むカード名を文字として表示する', async ({ page }) => {
  await open(page);
  await closeAll(page);
  await openSettings(page);
  await openPage(page, 'cards');
  const name = '試験 <img src=x onerror=alert(1)> & "カード"';
  await page.locator('#card-add').click();
  await page.locator('#ce-name').fill(name);
  await page.locator('#ce-close').selectOption('15');
  await page.locator('#ce-bill').selectOption('27');
  await page.locator('#card-save').click();
  const list = page.locator('#card-list-sec');
  await expect(list.getByText(name, { exact: true })).toBeVisible();
  await expect(list.locator('img')).toHaveCount(0);
});

// ATM（D51 で、ホームから設定の「ATM で引き出した記録」に移した）。シートは数字キー（キーボードを出さない）
test('ATM の数字キーと引き出し履歴の削除', async ({ page }) => {
  await open(page);
  await closeAll(page);
  await openSettings(page);
  await openPage(page, 'atm');
  const sheet = page.locator('#wd-sheet');
  await page.locator('#wd-open').click();
  await expect(sheet).toBeVisible();
  await expect(page.locator('#wd-go')).toBeDisabled();
  await sheet.locator('[data-key="1"]').click();
  await expect(page.locator('#wd-display')).toHaveText('1');
  await sheet.locator('[data-preset="20000"]').click(); // よく使う額
  await expect(page.locator('#wd-display')).toHaveText('20,000');
  await sheet.getByRole('button', { name: '閉じる' }).click();
  await expect(sheet).not.toBeVisible();
  // 開き直すと 0 から。キーボードの数字と Backspace でも入れられる
  await page.locator('#wd-open').click();
  await expect(page.locator('#wd-display')).toHaveText('0');
  await page.keyboard.press('7');
  await expect(page.locator('#wd-display')).toHaveText('7');
  await page.keyboard.press('Backspace');
  await expect(page.locator('#wd-display')).toHaveText('0');
  for (const key of ['1', '2', '3', 'del', '00', '0']) await sheet.locator(`[data-key="${key}"]`).click();
  await expect(page.locator('#wd-display')).toHaveText('12,000');
  await page.locator('#wd-go').click();
  await expect(sheet).not.toBeVisible();
  const first = page.locator('#wd-hist .wd-hist-item').first();
  await expect(first).toContainText('¥12,000');
  await expect(page.locator('#set-atm-back')).toBeVisible(); // シートを閉じても、ページはそのまま
  // 消すボタンは、編集の間だけ出る
  await expect(first.locator('[data-atm-id]')).toHaveCount(0);
  await page.locator('#wd-edit').click();
  await first.locator('[data-atm-id]').click();
  await expect(page.locator('#wd-hist .wd-hist-item').first()).not.toContainText('¥12,000');
  expect(await page.evaluate(() => 'nk' in window || 'delWd' in window)).toBe(false);
});

// カレンダーの共有（D39）。サーバーの共有用の関数は、DB のテスト（supabase/tests/database/14_calendar_share.test.sql）で確かめた。
// ここでは、画面（切り替え・見るだけ・自分の分と混ざらない）を、関数の答えを固定して確かめる

test('設定の共有: コードが出て、知らないコードの申請はエラーになる', async ({ page }) => {
  await open(page);
  await closeAll(page);
  await openSettings(page);
  await openPage(page, 'share');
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
  await openSettings(page);
  await openPage(page, 'share');
  await expect(page.locator('#share-name')).toHaveValue('テスト太郎');
});

// 通知（Issue #189・D36）。手元の開発サーバーには Service Worker がないので、「使えません」の案内が出て、スイッチは出ない。
// 実際に届くことは、実機（iPhone）で確かめる

test('設定の通知: Service Worker のない環境では、案内だけが出る', async ({ page }) => {
  await open(page);
  await closeAll(page);
  await openSettings(page);
  await expect(page.locator('#set-go-push')).toContainText('使えません');
  await openPage(page, 'push');
  await settle(page);
  await expect(page.locator('#push-status')).toContainText('この環境では通知を使えません');
  await expect(page.locator('#push-actions')).toBeHidden();
});
