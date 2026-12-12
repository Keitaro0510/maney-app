// 画面比較（D20 の 0・D51）: シフト・バイト先・給料の実績
// 共通の手順（ログイン・待つ・写し）は helpers.mjs。このファイルの最初に、テスト用のユーザーのデータを入れ直す（ほかのファイルの操作に左右されない）
// 入力はどれも下に浮かぶシート（Base UI の Drawer）。helpers.mjs の closeAll では閉じないので、Esc で閉じる
import { test, expect } from '@playwright/test';
import { open, settle, closeAll, dom, shot, reseed } from './helpers.mjs';

test.beforeAll(reseed);

/** 給料のカードを指で横に払う（マウスで引く）。dx が負なら左へ（次の月）。hold は、止めてから離すまでの時間（ms） */
async function swipe(page, dx, hold = 0) {
  const box = await page.locator('#shift-cards').boundingBox();
  const y = box.y + box.height / 2, x0 = box.x + box.width / 2 - dx / 2;
  await page.mouse.move(x0, y);
  await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(x0 + dx * i / 10, y);
  if (hold) await page.waitForTimeout(hold);
  await page.mouse.up();
}

test('シフトとバイト先の操作をボタンから行う', async ({ page }) => {
  await open(page);
  await closeAll(page);
  await page.locator('#nav-shift').click();
  // いちばん上の給料のカードは、横に払って月を変える（矢印は置かない）。動きを減らす設定でも、払えば切り替わる。キーボードは左右の矢印
  const month = page.locator('#shift-list-month-label');
  await expect(month).toHaveText('11月のシフト');
  await swipe(page, -200);
  await expect(month).toHaveText('12月のシフト');
  await swipe(page, 200);
  await expect(month).toHaveText('11月のシフト');
  await page.locator('#shift-cards').focus();
  await page.keyboard.press('ArrowLeft');
  await expect(month).toHaveText('10月のシフト');
  await page.keyboard.press('ArrowRight');
  await expect(month).toHaveText('11月のシフト');
  // 少し引いただけ（止めてから離す）なら、月は変わらない
  await swipe(page, -30, 250);
  await expect(month).toHaveText('11月のシフト');

  // バイト先を足す（シート）
  await page.locator('#job-add-btn').click();
  const jobSheet = page.locator('#job-sheet');
  await expect(jobSheet).toBeVisible();
  await expect(page.locator('#job-ok')).toBeDisabled();
  await page.locator('#job-name').fill('操作テストのバイト先');
  await page.locator('#job-wage').fill('1200');
  await page.locator('#job-transport').fill('300');
  await page.locator('#job-colors [role="radio"]').nth(1).click();
  await expect(page.locator('#job-colors [role="radio"]').nth(1)).toHaveAttribute('aria-checked', 'true');
  await page.locator('#job-ok').click();
  await expect(jobSheet).toBeHidden();
  const job = page.locator('#job-list .job-row').filter({ hasText: '操作テストのバイト先' });
  await expect(job).toBeVisible();
  // 使っているバイト先と同じ名前は、DB が受け付けないので、保存する前に知らせる（D47 の手順4）
  await page.locator('#job-add-btn').click();
  await page.locator('#job-name').fill('操作テストのバイト先');
  await page.locator('#job-wage').fill('1300');
  await page.locator('#job-ok').click();
  await expect(page.locator('#ui-toast')).toContainText('「操作テストのバイト先」はもうあります');
  await expect(jobSheet).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(jobSheet).toBeHidden();
  await expect(job).toHaveCount(1);
  // バイト先を直す（行を押す）
  await job.click();
  await expect(page.locator('#job-name')).toHaveValue('操作テストのバイト先');
  await page.locator('#job-name').fill('操作テストのバイト先編集');
  await page.locator('#job-colors [role="radio"]').nth(2).click();
  await page.locator('#job-ok').click();
  await expect(jobSheet).toBeHidden();
  const edited = page.locator('#job-list .job-row').filter({ hasText: '操作テストのバイト先編集' });
  await expect(edited).toBeVisible();

  // シフトを足す（日付をいくつでも選んで、まとめて入れる）
  await page.locator('#shift-add-btn').click();
  const sheet = page.locator('#shift-sheet');
  await expect(sheet).toBeVisible();
  await expect(page.locator('#sf-ok')).toBeDisabled();
  await page.locator('#sf-job').selectOption({ label: '操作テストのバイト先編集' });
  // 交通費（D51）: バイト先に交通費があれば、足すかのスイッチ（新しく入れるときは足す）。在宅などの交通費の出ない日は切る
  const commute = sheet.getByRole('switch', { name: '交通費を足す' });
  await expect(commute).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('#sf-transport')).toHaveText('¥600（往復）');
  await commute.click();
  await expect(commute).toHaveAttribute('aria-checked', 'false');
  await page.locator('#sf-rest [role="radio"]', { hasText: '60分' }).click();
  await expect(page.locator('#sf-rest [role="radio"]', { hasText: '60分' })).toHaveAttribute('aria-checked', 'true');
  // 休憩の「ほか」は、分を入れる欄を出す
  await page.locator('#sf-rest [role="radio"]', { hasText: 'ほか' }).click();
  await page.locator('#sf-rest-min').fill('45');
  await expect(page.locator('#sf-rest [role="radio"]', { hasText: 'ほか' })).toHaveAttribute('aria-checked', 'true');
  // もう入っている日には点（11/7・11/14）
  await expect(sheet.locator('[data-k="2026-11-07"]')).toHaveAttribute('aria-label', '11月7日（シフトあり）');
  await sheet.getByRole('button', { name: '次の月' }).click();
  await expect(sheet.locator('.dp-h b')).toHaveText('12月');
  await sheet.getByRole('button', { name: '前の月' }).click();
  await sheet.locator('[data-k="2026-11-17"]').click();
  await sheet.locator('[data-k="2026-11-18"]').click();
  await expect(page.locator('#sf-days')).toHaveText('選んだ日 2日（11/17・11/18）');
  await sheet.locator('[data-k="2026-11-18"]').click();
  await expect(page.locator('#sf-days')).toHaveText('選んだ日 1日（11/17）');
  await expect(page.locator('#sf-note')).toContainText('交通費 ¥0 を含む');
  // 終わりが始まりより前なら、知らせて入れない
  await page.locator('#sf-b').fill('08:00');
  await expect(page.locator('#sf-time-err')).toBeVisible();
  await expect(page.locator('#sf-ok')).toBeDisabled();
  await page.locator('#sf-b').fill('17:00');
  await expect(page.locator('#sf-time-err')).toBeHidden();
  await page.locator('#sf-ok').click();
  await expect(sheet).toBeHidden();
  const shift = page.locator('#shift-list .shift-row').filter({ hasText: '操作テストのバイト先編集' });
  await expect(shift).toBeVisible();
  await expect(shift).toContainText('休憩45分');
  await expect(shift).not.toContainText('交通費');

  // 給料の実績（押した先のページ）。書き終えたときに保存し、空にすると消す
  await page.locator('#salary-open').click();
  await expect(page.locator('#salary-page')).toHaveClass(/open/);
  const salary = page.getByLabel('12月払いの実績額（操作テストのバイト先編集）');
  await salary.fill('1234');
  await salary.dispatchEvent('change');
  await expect(salary).toHaveValue('1,234');
  await expect(page.locator('#salary-page .sal-row').filter({ has: salary })).toContainText('入力済み');
  await salary.fill('');
  await salary.dispatchEvent('change');
  await expect(salary).toHaveValue('');
  await page.locator('#salary-page-back').click();
  await expect(page.locator('#salary-page')).not.toHaveClass(/open/);

  // シフトを直す（行を押す）。交通費の出ない日は、ほかを直しても出ない日のまま
  await shift.click();
  await expect(page.locator('#shift-edit-sheet')).toBeVisible();
  const seCommute = page.locator('#shift-edit-sheet').getByRole('switch', { name: '交通費を足す' });
  await expect(seCommute).toHaveAttribute('aria-checked', 'false');
  await page.locator('#se-b').fill('16:00');
  await page.locator('#se-ok').click();
  await expect(page.locator('#shift-edit-sheet')).toBeHidden();
  await expect(shift).toContainText('09:00〜16:00');
  await expect(shift).not.toContainText('交通費');
  // 消したあと「元に戻す」で戻せる（D45 の追記）。交通費の出ない日のまま戻る
  await shift.click();
  await page.locator('#se-del').click();
  await expect(shift).toHaveCount(0);
  await page.locator('#ui-toast button', { hasText: '元に戻す' }).click();
  await expect(shift).toHaveCount(1);
  await expect(shift).not.toContainText('交通費');
  // 交通費を足すように直す。戻したあと、もう一度消す
  await shift.click();
  await expect(seCommute).toHaveAttribute('aria-checked', 'false');
  await seCommute.click();
  await expect(seCommute).toHaveAttribute('aria-checked', 'true');
  await page.locator('#se-ok').click();
  await expect(page.locator('#shift-edit-sheet')).toBeHidden();
  await expect(shift).toContainText('交通費 ¥600');
  await shift.click();
  await page.locator('#se-del').click();
  await expect(shift).toHaveCount(0);
  // バイト先を消す（行は残し、削除済みにする）
  await edited.click();
  await page.locator('#job-del').click();
  await expect(edited).toHaveCount(0);
  expect(await page.evaluate(() => 'openShiftModal' in window && 'saveShift' in window)).toBe(false);
});

test('シフトタブ: 今年の収入の数字が重ならない', async ({ page }) => {
  await open(page);
  await closeAll(page);
  await page.locator('#nav-shift').click();
  await settle(page);
  // 今年の収入（D38）は、確定申告用の3つの数字だけ。年の数字は、この1か所だけに出す
  const income = page.locator('#income-content');
  await expect(income).toContainText('2026年の収入（確定申告用）');
  await expect(income).toContainText('受け取った');
  await expect(income).toContainText('これから受け取る');
  await expect(page.locator('#sec-shift')).not.toContainText('今年の確定収入');
  await expect(page.locator('#sec-shift')).not.toContainText('今年のシフト予想');
  const total = (await page.locator('#income-total').innerText()).trim();
  const text = await page.locator('#sec-shift').innerText();
  expect(text.split(total).length - 1).toBe(1);
  // 今月の給料の見込み（交通費を含む）と交通費は、いちばん上のカードに出す
  const card = page.locator('#shift-cards [aria-label="2026年11月の給料"]');
  await expect(card).toBeVisible();
  await expect(card).toContainText('11月の給料（見込み）');
  await expect(card).toContainText('交通費');
});

test('シフト（写し）', async ({ page }) => {
  await open(page);
  await closeAll(page);
  await page.locator('#nav-shift').click();
  await settle(page);
  expect.soft(await dom(page, '#sec-shift')).toMatchSnapshot('shift.html');
  // アプリは画面に固定で、中身は .scroll の中でスクロールする。ページ全体を撮ると、ほかの画面の閉じた入力画面まで写るので、見えている所だけ撮る
  await shot(page, 'shift.png', { fullPage: false });
});

test('入力のシートと給料の実績（写し）', async ({ page }) => {
  await open(page);
  await closeAll(page);
  await page.locator('#nav-shift').click();
  // [名前, 開く操作, 写す要素]
  const sheets = [
    ['modal-shift-add', () => page.locator('#shift-add-btn').click(), '#shift-sheet'],
    ['modal-shift-edit', () => page.locator('#shift-list .shift-row').first().click(), '#shift-edit-sheet'],
    ['modal-job-edit', () => page.locator('#job-list .job-row').first().click(), '#job-sheet'],
  ];
  for (const [name, openIt, selector] of sheets) {
    await openIt();
    await expect(page.locator(selector)).toBeVisible();
    // 開く動き（Drawer の data-starting-style）が終わってから写す
    await expect(page.locator(selector)).not.toHaveAttribute('data-starting-style');
    await settle(page);
    expect.soft(await dom(page, selector)).toMatchSnapshot(`${name}.html`);
    await page.keyboard.press('Escape');
    await expect(page.locator(selector)).toBeHidden();
  }
  await page.locator('#salary-open').click();
  await expect(page.locator('#salary-page')).toHaveClass(/open/);
  await settle(page);
  expect.soft(await dom(page, '#salary-page')).toMatchSnapshot('shift-salary.html');
});
