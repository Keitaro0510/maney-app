// 画面比較（D20 の 0・D51）: カレンダー・予定の入力・相手のカレンダー・予定の準備のタスク
// 共通の手順（ログイン・待つ・写し）は helpers.mjs。このファイルの最初に、テスト用のユーザーのデータを入れ直す（ほかのファイルの操作に左右されない）
import { test, expect } from '@playwright/test';
import { open, settle, closeAll, dom, shot, reseed, ID_HEAD } from './helpers.mjs';
import { EMAIL, PASSWORD, NOW } from './constants.mjs';

test.beforeAll(reseed);

test('カレンダー（月と日の詳細）', async ({ page }) => {
  await open(page);
  await closeAll(page);
  await page.locator('#nav-cal').click();
  await settle(page);
  const taskDay = page.locator('#cal-body .cday[data-day="2026-11-12"]');
  await expect(taskDay.locator('.task-mark')).toHaveText('1');
  await expect(page.locator('#cal-body .pill.task')).toHaveCount(0);
  expect.soft(await dom(page, '#sec-cal')).toMatchSnapshot('cal-month.html');
  await shot(page, 'cal-month.png');

  await taskDay.click();
  await settle(page);
  await expect(page.locator('#day-detail .task-ri-title')).toBeVisible();
  expect.soft(await dom(page, '#sec-cal')).toMatchSnapshot('cal-day-detail.html');

  await page.locator('.cal-nav button').last().click();
  await expect(page.locator('#cal-title')).toHaveText('2026年12月');
  await expect(page.locator('#day-detail')).not.toBeVisible();
  await page.locator('.cal-nav button').first().click();
  await expect(page.locator('#cal-title')).toHaveText('2026年11月');
});

test('カレンダーの描画後に作るボタンとキーボード操作', async ({ page }) => {
  await open(page);
  await closeAll(page);
  await page.locator('#nav-cal').click();
  const cell = page.locator('#cal-body .cday[data-day="2026-11-12"]');
  await cell.focus();
  await cell.press('Enter');
  await expect(page.locator('#day-detail')).toBeVisible();
  await page.locator('#day-detail [data-cal-action="close-detail"]').click();
  await expect(page.locator('#day-detail')).not.toBeVisible();
  await cell.focus();
  await cell.press('Space');
  await expect(page.locator('#day-detail')).toBeVisible();

  // 消すボタンは、描いたときの記録の id で消す（React。D50）。ボタンの data-id は、画面比較のための印で、押したときには読まない
  await expect(page.locator('#day-detail [data-cal-action="delete-plan"]')).toHaveAttribute('data-id', new RegExp(`^${ID_HEAD}-`));

  await page.locator('#day-detail [data-cal-action="edit-plan"]').click();
  await expect(page.locator('#plan-mbg')).toHaveClass(/open/);
  await closeAll(page);
  await page.locator('#day-detail [data-cal-action="edit-ledger"]').click();
  await expect(page.locator('#ldg-edit-mbg')).toHaveClass(/open/);
  await closeAll(page);

  const done = page.locator('#day-detail input[data-cal-action="toggle-plan"]');
  const wasDone = await done.isChecked();
  await done.click();
  await expect(done).toBeChecked({ checked: !wasDone });
  await done.click();
  await expect(done).toBeChecked({ checked: wasDone });

  await page.locator('#day-detail [data-cal-action="add-plan"]').click();
  await expect(page.locator('#plan-date')).toHaveValue('2026-11-12');
  await closeAll(page);
  await page.locator('#day-detail [data-cal-action="add-ledger"]').click();
  await expect(page.locator('#ldg-date')).toHaveValue('2026-11-12');
  await closeAll(page);
  expect(await page.evaluate(() => 'dayCellClick' in window || 'sameRecord' in window)).toBe(false);
});

test('予定の入力画面で日付（複数）・時刻・色・支払いを選ぶ', async ({ page }) => {
  await open(page);
  await closeAll(page);
  await page.locator('#home-add-plan').click();
  await expect(page.locator('#plan-mbg')).toHaveClass(/open/);
  // 新しい予定は、シフトと同じく日付を複数選ぶ（D40）。はじめは今日だけが選ばれている。「1日／期間」のタブはない
  await expect(page.locator('#date-multi-wrap')).toBeVisible();
  await expect(page.locator('#plan-sel-count')).toHaveText('1日');
  await expect(page.locator('#plan-mbg [data-plan-action="date-range"]')).toHaveCount(0);
  await page.locator('#plan-cal-grid [data-date="2026-11-20"]').click();
  await expect(page.locator('#plan-sel-count')).toHaveText('2日');
  await page.locator('#plan-cal-grid [data-date="2026-11-20"]').click(); // もう一度押すと外れる
  await expect(page.locator('#plan-sel-count')).toHaveText('1日');
  await page.locator('#plan-mbg [data-plan-action="cal-next"]').click();
  await expect(page.locator('#plan-cal-lbl')).toHaveText('2026年12月');
  await page.locator('#plan-mbg [data-plan-action="timed"]').click();
  await expect(page.locator('#plan-time-wrap')).not.toHaveClass(/is-all-day/);
  await page.locator('#plan-color-swatches [data-plan-action="color"]').nth(1).click();
  await expect(page.locator('#plan-color-swatches [data-plan-action="color"]').nth(1)).toHaveClass(/sel/);
  await page.locator('#plan-pay-chips [data-plan-action="pay"]').nth(1).click();
  await expect(page.locator('#plan-pay-chips [data-plan-action="pay"]').nth(1)).toHaveClass(/sel/);
  await page.locator('#plan-mbg [data-plan-action="close"]').click();
  await expect(page.locator('#plan-mbg')).not.toHaveClass(/open/);
  expect(await page.evaluate(() => 'setDateMode' in window || 'savePlan' in window)).toBe(false);
});

test('予定を編集して保存し、カード払いを選ぶと、開き直してもそのカードになっている（D47 の手順2）', async ({ page }) => {
  await open(page);
  await closeAll(page);
  await page.locator('#nav-cal').click();
  await settle(page);
  await page.locator('#cal-body .cday[data-day="2026-11-12"]').click();
  const detail = page.locator('#day-detail');
  const edit = detail.locator('.plan-ri', { hasText: '飲み会' }).locator('[data-cal-action="edit-plan"]');
  await edit.click();
  await expect(page.locator('#plan-mbg')).toHaveClass(/open/);
  await page.locator('#plan-title').fill('送別会');
  const card = page.locator('#plan-pay-chips .pay-chip').nth(1);
  const cardName = (await card.textContent()).trim();
  await card.click();
  await expect(page.locator('#plan-pay-hint')).toContainText(`${cardName}払い`);
  await page.locator('#plan-mbg [data-plan-action="save"]').click();
  await expect(page.locator('#plan-mbg')).not.toHaveClass(/open/);
  await expect(detail).toContainText('送別会');
  await expect(detail).not.toContainText('飲み会');
  await detail.locator('.plan-ri', { hasText: '送別会' }).locator('[data-cal-action="edit-plan"]').click();
  await expect(page.locator('#plan-title')).toHaveValue('送別会');
  await expect(page.locator('#plan-pay-chips .pay-chip.sel')).toHaveText(cardName);
  // 元に戻す（現金に戻せることも確かめる）。あとのテストの画面（月の表の高さ・写真）を変えないように
  await page.locator('#plan-title').fill('飲み会');
  await page.locator('#plan-pay-chips .pay-chip').first().click();
  await expect(page.locator('#plan-pay-hint')).toContainText('現金・口座払い');
  await page.locator('#plan-mbg [data-plan-action="save"]').click();
  await expect(detail).toContainText('飲み会');
  await detail.locator('.plan-ri', { hasText: '飲み会' }).locator('[data-cal-action="edit-plan"]').click();
  await expect(page.locator('#plan-pay-chips .pay-chip.sel')).toHaveText('現金');
  await closeAll(page);
});

test('予定を、選んだ日ごとに1日の予定として入れる（予算は最初の日だけ）', async ({ page }) => {
  await open(page);
  await closeAll(page);
  await page.locator('#nav-cal').click();
  await settle(page);
  await page.locator('#cal-add-row [data-cal-action="add-plan"]').click();
  await page.locator('#plan-title').fill('お休み');
  await page.locator('#plan-cal-grid [data-date="2026-11-18"]').click();
  await page.locator('#plan-cal-grid [data-date="2026-11-25"]').click();
  await expect(page.locator('#plan-sel-count')).toHaveText('3日'); // 今日（11/12）と、18日・25日
  await page.locator('#plan-budget').fill('3000');
  await expect(page.locator('#plan-multi-hint')).toContainText('最初の日 11/12 だけ');
  await page.locator('#plan-mbg [data-plan-action="save"]').click();
  await expect(page.locator('#plan-mbg')).not.toHaveClass(/open/);
  for (const d of ['2026-11-12', '2026-11-18', '2026-11-25']) {
    await expect(page.locator(`#cal-body .cday[data-day="${d}"]`)).toContainText('お休み');
  }
  await expect(page.locator('#cal-body .cday[data-day="2026-11-19"]')).not.toContainText('お休み');
  // 日ごとに別々の予定なので、1日だけ消せる。予算は最初の日だけに入っている
  await page.locator('#cal-body .cday[data-day="2026-11-18"]').click();
  await expect(page.locator('#day-detail-content')).toContainText('お休み');
  await expect(page.locator('#day-detail-content')).not.toContainText('3,000');
  await page.locator('#cal-body .cday[data-day="2026-11-12"]').click();
  await expect(page.locator('#day-detail-content')).toContainText('3,000');
});

test('相手のカレンダー（見るだけ。自分のとは混ぜない）', async ({ page }) => {
  const owner = 'a0000000-0000-4000-8000-0000000000aa';
  await page.route('**/rest/v1/rpc/list_calendar_shares', route => route.fulfill({ json: [
    { id: 'b0000000-0000-4000-8000-0000000000b1', direction: 'viewing', status: 'approved', nickname: '彼女', other_name: '', owner_id: owner },
  ] }));
  await page.route('**/rest/v1/rpc/shared_calendar', route => route.fulfill({ json: {
    plans: [{ id: 'p1', title: '映画', start_date: '2026-11-14', end_date: '2026-11-14', start_time: '18:00:00', end_time: '20:00:00', color: 'pink' }],
    shifts: [{ id: 's1', date: '2026-11-14', start_time: '10:00:00', end_time: '15:00:00', job: 'ドーナツ屋' }],
  } }));
  await open(page);
  await closeAll(page);
  await page.locator('#nav-cal').click();
  await settle(page);

  // はじめは自分のカレンダー。切り替えは「自分」と「彼女」
  await expect(page.locator('#cal-who .cal-who-btn')).toHaveText(['自分', '彼女']);
  await expect(page.locator('#cal-add-row')).toBeVisible();
  await expect(page.locator('#cal-body')).not.toContainText('映画');

  await page.locator('#cal-who [data-cal-who]', { hasText: '彼女' }).click();
  await settle(page);
  const day = page.locator('#cal-body .cday[data-day="2026-11-14"]');
  await expect(day).toContainText('18:00 映画');
  await expect(day).toContainText('10:00');
  await expect(page.locator('#cal-who-note')).toContainText('見るだけ');
  await expect(page.locator('#cal-add-row')).toBeHidden(); // 追加のボタンは出さない
  // 自分のタスク・お金は出ない（11/12 は自分にはタスクの印が付く日）
  await expect(page.locator('#cal-body .task-mark')).toHaveCount(0);

  await day.click();
  await expect(page.locator('#day-detail-content')).toContainText('映画');
  await expect(page.locator('#day-detail-content')).toContainText('ドーナツ屋');
  await expect(page.locator('#day-detail-content')).toContainText('10:00〜15:00');
  await expect(page.locator('#day-detail-content button.edit, #day-detail-content button.del')).toHaveCount(0); // 編集・削除なし
  await expect(page.locator('#cal-day-add')).toBeHidden();

  // 自分に戻すと、自分のカレンダーに戻る
  await page.locator('#cal-who [data-cal-who="me"]').click();
  await settle(page);
  await expect(page.locator('#cal-body .task-mark').first()).toBeVisible();
  await expect(page.locator('#cal-body')).not.toContainText('映画');
  await expect(page.locator('#cal-add-row')).toBeVisible();
});

test('予定の準備のタスク: 詳細から足す・何日もある予定は初日にひもづく・済みで知らせる・消す前に聞く（D44）', async ({ page }) => {
  await open(page);
  await closeAll(page);
  await page.locator('#nav-cal').click();
  await settle(page);
  // 3日続けて「合宿」を入れる（D40: 日ごとの予定が3件できる）
  await page.locator('#cal-add-row [data-cal-action="add-plan"]').click();
  await page.locator('#plan-title').fill('合宿');
  await page.locator('#plan-cal-grid [data-date="2026-11-12"]').click(); // 今日の選択を外す
  for (const d of ['2026-11-26', '2026-11-27', '2026-11-28']) await page.locator(`#plan-cal-grid [data-date="${d}"]`).click();
  await page.locator('#plan-mbg [data-plan-action="save"]').click();
  await expect(page.locator('#plan-mbg')).not.toHaveClass(/open/);

  // 2日目の詳細から足しても、初日の予定にひもづく
  await page.locator('#cal-body .cday[data-day="2026-11-27"]').click();
  const detail = page.locator('#day-detail-content');
  await expect(detail.locator('[data-cal-action="delete-plan"]')).toHaveCount(1);
  await detail.locator('[data-cal-action="add-prep"]').click();
  await expect(page.locator('#task-sheet')).toBeVisible();
  await expect(page.locator('#task-sheet-title')).toHaveText('準備のタスクを足す');
  await expect(page.locator('#task-sheet [data-task-action="delete"]')).toBeHidden();
  await expect(page.locator('#task-plan option:checked')).toHaveText('11/26（木）〜11/28 合宿');
  await page.locator('#task-title').fill('しおりを読む');
  await page.locator('#task-sheet [data-task-action="save"]').click();
  await expect(page.locator('#task-sheet')).not.toBeVisible();
  await detail.locator('[data-cal-action="add-prep"]').click();
  await page.locator('#task-title').fill('寝袋を借りる');
  await page.locator('#task-due').fill('2026-11-20');
  await page.locator('#task-sheet [data-task-action="save"]').click();
  await expect(detail.locator('.plan-prep-task')).toHaveText([/寝袋を借りる/, /しおりを読む/]);
  await expect(detail.locator('.plan-prep-count')).toHaveText('残り 2 件');
  // 写真は予定の1件だけ（ほかのテストが足すカードなどが同じ日に出ても、変わらないように）。
  // 下のナビに隠れないように、画面のまん中まで動かしてから撮る
  const planItem = detail.locator('.plan-ri').filter({ hasText: '合宿' });
  await planItem.evaluate(e => e.scrollIntoView({ block: 'center' }));
  await expect(planItem).toHaveScreenshot('cal-plan-prep.png');

  // まとまりのどの日にも出る（最後の日）。押すと、そのタスクの編集の画面
  await page.locator('#cal-body .cday[data-day="2026-11-28"]').click();
  await expect(detail.locator('.plan-prep-task')).toHaveCount(2);
  await detail.locator('.plan-prep-task').filter({ hasText: 'しおりを読む' }).click();
  await expect(page.locator('#task-sheet-title')).toHaveText('タスクを編集');
  await expect(page.locator('#task-title')).toHaveValue('しおりを読む');
  await expect(page.locator('#task-plan option:checked')).toHaveText('11/26（木）〜11/28 合宿');
  await page.locator('#task-sheet [data-task-action="close"]').first().click();

  // 予定を済みにすると、終わっていない準備のタスクを知らせる
  await page.locator('#cal-body .cday[data-day="2026-11-26"]').click();
  await expect(detail.locator('.plan-prep-task')).toHaveCount(2);
  await detail.locator('input[data-cal-action="toggle-plan"]').click();
  await expect(page.locator('#ui-toast')).toContainText('「合宿」の準備のタスクが、まだ 2 件終わっていません');
  await detail.locator('input[data-cal-action="toggle-plan"]').click();

  // タスクのタブにも、どの予定の準備かが出る
  await page.locator('#nav-task').click();
  await expect(page.locator('#task-list .check-row').filter({ hasText: 'しおりを読む' }).locator('.task-plan-link')).toHaveText('11/26 合宿 の準備');
  await page.locator('#nav-cal').click();
  await page.locator('#cal-body .cday[data-day="2026-11-26"]').click();

  // 初日の予定を消す: 消す前に聞く。キャンセルでは何も消さない
  await detail.locator('[data-cal-action="delete-plan"]').click();
  await expect(page.locator('#plan-delete-sheet')).toBeVisible();
  await expect(page.locator('#plan-delete-desc')).toHaveText('「合宿」には、準備のタスクが 2 件あります。一緒に消しますか？');
  await page.locator('#plan-delete-sheet .plan-delete-actions [data-plan-delete="cancel"]').click();
  await expect(page.locator('#plan-delete-sheet')).not.toBeVisible();
  await expect(detail).toContainText('合宿');
  // タスクは残す（ひもづけだけ外す）
  await detail.locator('[data-cal-action="delete-plan"]').click();
  await page.locator('#plan-delete-sheet [data-plan-delete="keep"]').click();
  await expect(detail).not.toContainText('合宿');
  await page.locator('#nav-task').click();
  const kept = page.locator('#task-list .check-row').filter({ hasText: 'しおりを読む' });
  await expect(kept).toBeVisible();
  await expect(kept.locator('.task-plan-link')).toHaveCount(0);

  // 残った2日目にひもづけて、一緒に消す
  await page.locator('#nav-cal').click();
  await page.locator('#cal-body .cday[data-day="2026-11-27"]').click();
  await detail.locator('[data-cal-action="add-prep"]').click();
  await expect(page.locator('#task-plan option:checked')).toHaveText('11/27（金）〜11/28 合宿');
  await page.locator('#task-title').fill('集合場所を確かめる');
  await page.locator('#task-sheet [data-task-action="save"]').click();
  await detail.locator('[data-cal-action="delete-plan"]').click();
  await expect(page.locator('#plan-delete-desc')).toContainText('準備のタスクが 1 件');
  await page.locator('#plan-delete-sheet [data-plan-delete="all"]').click();
  await expect(page.locator('#ui-toast')).toContainText('予定と、準備のタスク 1 件を消しました');
  await page.locator('#nav-task').click();
  await expect(page.locator('#task-list')).not.toContainText('集合場所を確かめる');
  await expect(page.locator('#task-list')).toContainText('しおりを読む');
});

// Muse などからの提案（D46）: 承認待ちがあるとホームに付箋が出る → シートで中身を見る → 承認で保存・却下で何もしない → 付箋が消える

test('入力画面（写し）', async ({ page }) => {
  await open(page);
  await closeAll(page);
  // [名前, 画面の操作, 写す要素, 写真も撮るか]
  const modals = [
    ['plan-add', async () => { await page.locator('#nav-home').click(); await page.locator('#home-add-plan').click(); }, '#plan-mbg', true],
  ];
  for (const [name, openIt, selector, withShot] of modals) {
    await openIt();
    await settle(page);
    expect.soft(await dom(page, selector)).toMatchSnapshot(`modal-${name}.html`);
    if (withShot) await shot(page, `modal-${name}.png`, { fullPage: false });
    await closeAll(page);
  }
});
