// 画面比較（D20 の 0・D51）: カレンダー・予定の入力・相手のカレンダー・予定の準備のタスク
// 共通の手順（ログイン・待つ・写し）は helpers.mjs。このファイルの最初に、テスト用のユーザーのデータを入れ直す（ほかのファイルの操作に左右されない）
import { test, expect } from '@playwright/test';
import { open, settle, closeAll, dom, shot, reseed } from './helpers.mjs';
import { ID_HEAD } from './constants.mjs';

test.beforeAll(reseed);

// 下に浮かぶシート（Base UI の Drawer）は、closeAll では閉じないので、Esc で閉じる
async function closeSheets(page) {
  await closeAll(page);
  const open = page.locator('.sheet[data-open]');
  if (await open.count()) {
    await page.keyboard.press('Escape');
    await expect(open).toHaveCount(0);
  }
}

// カレンダーを開く
async function openCal(page) {
  await open(page);
  await closeAll(page);
  await page.locator('#nav-cal').click();
  await settle(page);
}

// DOM の写し。Base UI が React の useId で付ける id（base-ui-_r_4_ など）は、ほかの画面の部品の数で変わるので、決まった文字に置き換えて比べる
const domOf = dom; // Base UI の id は helpers の dom() が置き換える

const day = (page, ds) => page.locator(`#cal-body .cal-d[data-day="${ds}"]`);
const heading = page => page.locator('#day-detail .p-h h2');

test('カレンダー（月と、選んだ日の中身）', async ({ page }) => {
  await openCal(page);
  // はじめは今日を選んでいて、下に今日の中身が出る。タスクは日付の右上の印と件数（予定の点とは形を分ける。#138）
  const today = day(page, '2026-11-12');
  await expect(today).toHaveAttribute('aria-pressed', 'true');
  await expect(today.locator('.task-mark')).toHaveText('1');
  await expect(today).toHaveAttribute('aria-label', /今日.*予定.*未完了のタスク1件/);
  await expect(heading(page)).toHaveText('11月12日（木）・今日');
  await expect(page.locator('#day-detail .task-ri-title')).toHaveText('家賃の振込');
  expect.soft(await domOf(page, '#sec-cal')).toMatchSnapshot('cal-month.html');
  // 写真は画面の大きさだけ（ページ全体だと、ほかの画面の閉じた入力画面まで写る）
  await shot(page, 'cal-month.png', { fullPage: false });

  // ほかの日を押すと、その日の中身になる（祝日は赤い帯の行）
  await day(page, '2026-11-23').click();
  await expect(day(page, '2026-11-23')).toHaveAttribute('aria-pressed', 'true');
  await expect(today).toHaveAttribute('aria-pressed', 'false');
  await expect(heading(page)).toHaveText('11月23日（月）');
  await expect(page.locator('#day-detail-content')).toContainText('勤労感謝の日');
  await expect(page.locator('#day-detail-content')).toContainText('旅行');
  // 中身が下のほうなら日を押すとページが送られる（#71）。どこまで下かは字の形（OS）で変わるので、写しの前に上へ戻す
  await page.locator('#sec-cal .scroll').evaluate(e => e.scrollTo({ top: 0, behavior: 'instant' }));
  await expect(page.locator('#sec-cal .nav')).not.toHaveClass(/\bon\b/);
  expect.soft(await domOf(page, '#sec-cal')).toMatchSnapshot('cal-day-detail.html');

  // 次の月は1日を選ぶ。前の月に戻ると、今日を選ぶ
  await page.locator('#cal-next').click();
  await expect(page.locator('#cal-title')).toHaveText('12月2026年');
  await expect(heading(page)).toHaveText('12月1日（火）');
  await expect(page.locator('#day-detail-content')).toContainText('新しい予定');
  await page.locator('#cal-prev').click();
  await expect(page.locator('#cal-title')).toHaveText('11月2026年');
  await expect(heading(page)).toHaveText('11月12日（木）・今日');
  // 「今日」で、今日の月と今日に戻る
  await page.locator('#cal-next').click();
  await page.locator('#cal-next').click();
  await expect(page.locator('#cal-title')).toHaveText('1月2027年');
  await page.locator('#cal-today').click();
  await expect(page.locator('#cal-title')).toHaveText('11月2026年');
  await expect(heading(page)).toHaveText('11月12日（木）・今日');

  // 月の表を横に払うと、月が変わる（左へ払うと次の月）
  const box = await page.locator('#cal-body').boundingBox();
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + box.width * 0.8, y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.2, y + 6, { steps: 5 });
  await page.mouse.up();
  await expect(page.locator('#cal-title')).toHaveText('12月2026年');
  await page.mouse.move(box.x + box.width * 0.2, y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.8, y, { steps: 5 });
  await page.mouse.up();
  await expect(page.locator('#cal-title')).toHaveText('11月2026年');
});

test('カレンダーのボタンとキーボード操作', async ({ page }) => {
  await openCal(page);
  // 日はボタン。Enter・Space で選べる
  const other = day(page, '2026-11-14');
  await other.focus();
  await other.press('Enter');
  await expect(other).toHaveAttribute('aria-pressed', 'true');
  await expect(heading(page)).toHaveText('11月14日（土）');
  const cell = day(page, '2026-11-12');
  await cell.focus();
  await cell.press('Space');
  await expect(heading(page)).toHaveText('11月12日（木）・今日');

  // 直すボタンは、描いたときの記録の id で開く（React。D50）。ボタンの data-id は、画面比較のための印で、押したときには読まない
  const detail = page.locator('#day-detail');
  await expect(detail.locator('[data-cal-action="edit-plan"]')).toHaveAttribute('data-id', new RegExp(`^${ID_HEAD}-`));

  // 予定を押すと、直すシート。× で閉じる
  await detail.locator('[data-cal-action="edit-plan"]').click();
  const sheet = page.locator('#plan-sheet');
  await expect(sheet).toBeVisible();
  await expect(sheet.locator('h2')).toHaveText('予定を直す');
  await sheet.getByRole('button', { name: '閉じる' }).click();
  await expect(sheet).toBeHidden();
  // 家計簿の記録を押すと、記録を直す画面
  await detail.locator('[data-cal-action="edit-ledger"]').click();
  await expect(page.locator('#ldg-edit-mbg')).toHaveAttribute('data-open', '');
  await closeSheets(page);

  // 予定の「済み」（D2）
  const done = detail.locator('[data-cal-action="toggle-plan"]');
  const wasDone = await done.isChecked();
  await done.click();
  await expect(done).toBeChecked({ checked: !wasDone });
  await done.click();
  await expect(done).toBeChecked({ checked: wasDone });

  // 足すボタンは、選んだ日に足す
  await page.locator('#cal-add-plan').click();
  await expect(sheet.locator('.dp-d[data-k="2026-11-12"]')).toHaveAttribute('aria-pressed', 'true');
  await closeSheets(page);
  await page.locator('#cal-add-ledger').click();
  await expect(page.locator('#ldg-date')).toHaveValue('2026-11-12');
  await closeSheets(page);
  expect(await page.evaluate(() => 'dayCellClick' in window || 'sameRecord' in window)).toBe(false);
});

test('予定の入力シートで日付（複数）・時刻・色・支払いを選ぶ', async ({ page }) => {
  await openCal(page);
  await page.locator('#cal-add-plan').click();
  const sheet = page.locator('#plan-sheet');
  await expect(sheet).toBeVisible();
  await expect(sheet.locator('h2')).toHaveText('予定を追加');
  // 新しい予定は、シフトと同じく日付をいくつでも選ぶ（D40）。はじめは選んだ日（今日）だけ。タイトルがないと ✓ は押せない
  const foot = page.locator('#plan-days-foot');
  await expect(foot).toHaveText('選んだ日 1日（11/12）');
  await expect(page.locator('#plan-save')).toBeDisabled();
  await page.locator('#plan-title').fill('映画');
  await expect(page.locator('#plan-save')).toBeEnabled();
  await sheet.locator('.dp-d[data-k="2026-11-20"]').click();
  await expect(foot).toContainText('選んだ日 2日（11/12・11/20）');
  await sheet.locator('.dp-d[data-k="2026-11-20"]').click(); // もう一度押すと外れる
  await expect(foot).toContainText('選んだ日 1日');
  await sheet.getByRole('button', { name: '次の月' }).click();
  await expect(sheet.locator('.dp-h')).toContainText('12月');
  // 終日を外すと、始まりと終わりの時刻
  await expect(page.locator('#plan-time-start')).toHaveCount(0);
  await sheet.getByRole('switch', { name: '終日' }).click();
  await expect(page.locator('#plan-time-start')).toBeVisible();
  await expect(page.locator('#plan-time-end')).toBeVisible();
  // 色
  const color = page.locator('#plan-colors [data-plan-action="color"]');
  await expect(color.first()).toHaveAttribute('aria-checked', 'true');
  await color.nth(1).click();
  await expect(color.nth(1)).toHaveAttribute('aria-checked', 'true');
  await expect(color.first()).toHaveAttribute('aria-checked', 'false');
  // 支払い（現金・口座か、カード）
  const pay = page.locator('#plan-pay [data-plan-action="pay"]');
  await expect(pay).toHaveText(['現金・口座', 'Aカード', 'Bカード']);
  await pay.nth(1).click();
  await expect(pay.nth(1)).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('#plan-pay-hint')).toContainText('Aカード払い');
  await sheet.getByRole('button', { name: '閉じる' }).click();
  await expect(sheet).toBeHidden();
  expect(await page.evaluate(() => 'setDateMode' in window || 'savePlan' in window)).toBe(false);
});

test('予定を直して保存し、カード払いを選ぶと、開き直してもそのカードになっている（D47 の手順2）', async ({ page }) => {
  await openCal(page);
  await day(page, '2026-11-12').click();
  const detail = page.locator('#day-detail');
  const sheet = page.locator('#plan-sheet');
  const picked = page.locator('#plan-pay [aria-checked="true"]');
  await detail.locator('[data-cal-action="edit-plan"]', { hasText: '飲み会' }).click();
  await expect(sheet).toBeVisible();
  await expect(page.locator('#plan-title')).toHaveValue('飲み会');
  await page.locator('#plan-title').fill('送別会');
  const card = page.locator('#plan-pay [data-plan-action="pay"]').nth(1);
  const cardName = (await card.textContent()).trim();
  await card.click();
  await expect(page.locator('#plan-pay-hint')).toContainText(`${cardName}払い`);
  await page.locator('#plan-save').click();
  await expect(sheet).toBeHidden();
  await expect(detail).toContainText('送別会');
  await expect(detail).not.toContainText('飲み会');
  await detail.locator('[data-cal-action="edit-plan"]', { hasText: '送別会' }).click();
  await expect(page.locator('#plan-title')).toHaveValue('送別会');
  await expect(picked).toHaveText(cardName);
  // 元に戻す（現金・口座に戻せることも確かめる）。あとのテストの画面（写真）を変えないように
  await page.locator('#plan-title').fill('飲み会');
  await page.locator('#plan-pay [data-plan-action="pay"]').first().click();
  await expect(page.locator('#plan-pay-hint')).toContainText('現金・口座払い');
  await page.locator('#plan-save').click();
  await expect(sheet).toBeHidden();
  await expect(detail).toContainText('飲み会');
  await detail.locator('[data-cal-action="edit-plan"]', { hasText: '飲み会' }).click();
  await expect(picked).toHaveText('現金・口座');
  await closeSheets(page);
});

test('予定を、選んだ日ごとに1日の予定として入れる（予算は最初の日だけ）', async ({ page }) => {
  await openCal(page);
  await page.locator('#cal-add-plan').click();
  const sheet = page.locator('#plan-sheet');
  await page.locator('#plan-title').fill('お休み');
  await sheet.locator('.dp-d[data-k="2026-11-18"]').click();
  await sheet.locator('.dp-d[data-k="2026-11-25"]').click();
  await expect(page.locator('#plan-days-foot')).toContainText('選んだ日 3日（11/12・11/18・11/25）'); // 今日（11/12）と、18日・25日
  await page.locator('#plan-budget').fill('3000');
  await expect(page.locator('#plan-days-foot')).toContainText('最初の日 11/12 だけ');
  await page.locator('#plan-save').click();
  await expect(sheet).toBeHidden();
  // 月の表: 選んだ日に予定の点が付く
  for (const d of ['2026-11-18', '2026-11-25']) await expect(day(page, d)).toHaveAttribute('aria-label', /予定/);
  await expect(day(page, '2026-11-19')).not.toHaveAttribute('aria-label', /予定/);
  // 日ごとに別々の予定なので、1日だけ消せる。予算は最初の日だけに入っている
  const content = page.locator('#day-detail-content');
  for (const d of ['2026-11-12', '2026-11-18', '2026-11-25']) {
    await day(page, d).click();
    await expect(content).toContainText('お休み');
  }
  await day(page, '2026-11-18').click();
  await expect(content).not.toContainText('3,000');
  await day(page, '2026-11-19').click();
  await expect(content).not.toContainText('お休み');
  await day(page, '2026-11-12').click();
  await expect(content).toContainText('予算 ¥3,000');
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
  await openCal(page);

  // はじめは自分のカレンダー。切り替えは「自分」と「彼女」
  const who = page.locator('#cal-who [role="radio"]');
  await expect(who).toHaveText(['自分', '彼女']);
  await expect(who.first()).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('#cal-add-row')).toBeVisible();
  const d14 = day(page, '2026-11-14');
  await d14.click();
  await expect(page.locator('#day-detail-content')).not.toContainText('映画');

  await who.filter({ hasText: '彼女' }).click();
  await settle(page);
  await expect(d14).toHaveAttribute('aria-label', /予定とシフトあり/);
  await expect(page.locator('#cal-who-note')).toContainText('見るだけ');
  await expect(page.locator('#cal-add-row')).toHaveCount(0); // 足すボタンは出さない
  // 自分のタスク・お金は出ない（11/12 は自分にはタスクの印が付く日）
  await expect(page.locator('#cal-body .task-mark')).toHaveCount(0);
  await expect(day(page, '2026-11-12')).not.toHaveAttribute('aria-label', /お金|タスク/);

  await d14.click();
  const content = page.locator('#day-detail-content');
  await expect(content).toContainText('映画');
  await expect(content).toContainText('18:00〜20:00');
  await expect(content).toContainText('ドーナツ屋');
  await expect(content).toContainText('10:00〜15:00');
  await expect(content.locator('button')).toHaveCount(0); // 直す・済み・準備のタスクのボタンはない

  // 自分に戻すと、自分のカレンダーに戻る
  await who.filter({ hasText: '自分' }).click();
  await settle(page);
  await expect(page.locator('#cal-body .task-mark').first()).toBeVisible();
  await expect(content).not.toContainText('映画');
  await expect(page.locator('#cal-add-row')).toBeVisible();
});

test('予定の準備のタスク: 直すシートから足す・何日もある予定は初日にひもづく・済みで知らせる・消す前に聞く（D44）', async ({ page }) => {
  test.slow(); // 足す・広げる・済みにする・消すを1本で通すので、ふつうの30秒では足りない
  await openCal(page);
  const sheet = page.locator('#plan-sheet');
  // 3日続けて「合宿」を入れる（D40: 日ごとの予定が3件できる）
  await page.locator('#cal-add-plan').click();
  await page.locator('#plan-title').fill('合宿');
  await sheet.locator('.dp-d[data-k="2026-11-12"]').click(); // 今日の選択を外す
  for (const d of ['2026-11-26', '2026-11-27', '2026-11-28']) await sheet.locator(`.dp-d[data-k="${d}"]`).click();
  await page.locator('#plan-save').click();
  await expect(sheet).toBeHidden();

  // 準備のタスクがない予定には、日の中身に何も出さない（#241 の案C）。足すのは、予定を直すシートから
  await day(page, '2026-11-27').click();
  const detail = page.locator('#day-detail-content');
  const planItem = detail.locator('.ag-plan').filter({ hasText: '合宿' });
  await expect(detail.locator('[data-cal-action="edit-plan"]')).toHaveCount(1);
  await expect(planItem.locator('.prep')).toHaveCount(0);
  await expect(detail.locator('[data-cal-action="add-prep"]')).toHaveCount(0);
  // 2日目の予定を直すシートから足しても、初日の予定にひもづく
  const addFromSheet = async () => {
    await detail.locator('[data-cal-action="edit-plan"]', { hasText: '合宿' }).click();
    await sheet.locator('[data-plan-action="add-prep"]').click();
    await expect(sheet).toBeHidden();
    await expect(page.locator('#task-sheet')).toBeVisible();
  };
  await addFromSheet();
  await expect(page.locator('#task-sheet-title')).toHaveText('準備のタスクを足す');
  await expect(page.locator('#task-sheet [data-task-action="delete"]')).toBeHidden();
  await expect(page.locator('#task-plan option:checked')).toHaveText('11/26（木）〜11/28 合宿');
  await page.locator('#task-title').fill('しおりを読む');
  await page.locator('#task-sheet-ok').click();
  await expect(page.locator('#task-sheet')).not.toBeVisible();

  // 準備のタスクは1行にたたむ（「準備 0/1」と、次にやるタスク）
  const sum = planItem.locator('[data-cal-action="toggle-prep"]');
  await expect(sum).toHaveText('準備 0/1・しおりを読む');
  await expect(sum).toHaveAttribute('aria-expanded', 'false');
  // 広げると、中のいちばん下から、この予定の準備のタスクを足せる
  await sum.click();
  await expect(sum).toHaveAttribute('aria-expanded', 'true');
  await planItem.locator('[data-cal-action="add-prep"]').click();
  await expect(page.locator('#task-sheet-title')).toHaveText('準備のタスクを足す');
  await expect(page.locator('#task-plan option:checked')).toHaveText('11/26（木）〜11/28 合宿');
  await page.locator('#task-title').fill('寝袋を借りる');
  await page.locator('#task-due-chips [data-due="pick"]').click();
  await page.locator('#task-due').fill('2026-11-20');
  await page.locator('#task-sheet-ok').click();
  await expect(page.locator('#task-sheet')).not.toBeVisible();
  // 期限の近いものが先。たたんだ行には、次にやるタスクと期限
  await expect(sum).toHaveText('準備 0/2・寝袋を借りる 11/20まで');
  await expect(sum).toHaveAttribute('aria-expanded', 'true'); // 足しても、広げたまま
  await expect(planItem.locator('.prep-t')).toHaveText([/寝袋を借りる/, /しおりを読む/]);

  // 写真は予定の1件だけ（ほかのテストが足すカードなどが同じ日に出ても、変わらないように）。
  // 下のタブバーに隠れないように、画面のまん中まで動かしてから撮る。広げた形と、たたんだ形
  await planItem.evaluate(e => e.scrollIntoView({ block: 'center' }));
  await settle(page);
  await expect.soft(planItem).toHaveScreenshot('cal-plan-prep-open.png'); // soft: 違っても先へ進み、2枚とも撮る（CI の Linux の写真を1回で取り寄せるため）
  await sum.click();
  await expect(sum).toHaveAttribute('aria-expanded', 'false');
  await settle(page);
  await expect.soft(planItem).toHaveScreenshot('cal-plan-prep.png'); // soft: 違っても先へ進み、2枚とも撮る（CI の Linux の写真を1回で取り寄せるため）
  // たたんでいる間は、中のボタンに届かない
  await expect(planItem.locator('.prep-fold')).toHaveAttribute('inert', '');

  // まとまりのどの日にも出る（最後の日）。日を変えると、たたんだ形から
  await sum.click();
  await day(page, '2026-11-28').click();
  const lastItem = detail.locator('.ag-plan').filter({ hasText: '合宿' });
  const lastSum = lastItem.locator('[data-cal-action="toggle-prep"]');
  await expect(lastSum).toHaveText('準備 0/2・寝袋を借りる 11/20まで');
  await expect(lastSum).toHaveAttribute('aria-expanded', 'false');
  await lastSum.click();
  // 名前を押すと、そのタスクの直す画面
  await lastItem.locator('.prep-t').filter({ hasText: 'しおりを読む' }).locator('[data-cal-action="open-task"]').click();
  await expect(page.locator('#task-sheet-title')).toHaveText('タスクを直す');
  await expect(page.locator('#task-title')).toHaveValue('しおりを読む');
  await expect(page.locator('#task-plan option:checked')).toHaveText('11/26（木）〜11/28 合宿');
  await page.keyboard.press('Escape'); // タスクのシートは Esc で閉じる（タスクの画面の作り直しで、閉じるボタンの形が変わっても動くように）
  await expect(page.locator('#task-sheet')).not.toBeVisible();

  // 丸を押すと済みになる（D10 を変えた。#241）。もう一度押すと戻る
  const shiori = lastItem.locator('.prep-t').filter({ hasText: 'しおりを読む' });
  await shiori.locator('[data-cal-action="done-task"]').click();
  await expect(shiori.locator('[data-cal-action="done-task"]')).toHaveAttribute('aria-checked', 'true');
  await expect(shiori).toHaveClass(/done/);
  await expect(lastSum).toHaveText('準備 1/2・寝袋を借りる 11/20まで');
  const nebukuro = lastItem.locator('.prep-t').filter({ hasText: '寝袋を借りる' });
  await nebukuro.locator('[data-cal-action="done-task"]').click();
  await expect(lastSum).toHaveText('準備 2/2・すべて済み');
  await page.locator('#nav-task').click();
  await expect(page.locator('#task-list .task-row.done').filter({ hasText: 'しおりを読む' })).toHaveCount(1);
  await page.locator('#nav-cal').click();
  await day(page, '2026-11-28').click();
  await expect(lastSum).toHaveAttribute('aria-expanded', 'true'); // ほかのタブから同じ日に戻っても、広げたまま（日を変えるまで覚える）
  await shiori.locator('[data-cal-action="done-task"]').click();
  await nebukuro.locator('[data-cal-action="done-task"]').click();
  await expect(lastSum).toHaveText('準備 0/2・寝袋を借りる 11/20まで');

  // 予定を済みにすると、終わっていない準備のタスクを知らせる
  await day(page, '2026-11-26').click();
  await expect(detail.locator('.prep-t')).toHaveCount(2);
  await detail.locator('[data-cal-action="toggle-plan"]').click();
  await expect(page.locator('#ui-toast')).toContainText('「合宿」の準備のタスクが、まだ 2 件終わっていません');
  await detail.locator('[data-cal-action="toggle-plan"]').click();

  // タスクのタブにも、どの予定の準備かが出る
  await page.locator('#nav-task').click();
  await expect(page.locator('#task-list .task-row').filter({ hasText: 'しおりを読む' }).locator('.task-plan-link')).toHaveText('11/26「合宿」の準備');
  await page.locator('#nav-cal').click();
  await day(page, '2026-11-26').click();

  // 初日の予定を消す（直すシートの下の「この予定を消す」）: 消す前に聞く。キャンセルでは何も消さない
  const delSheet = page.locator('#plan-delete-sheet');
  const removeFromSheet = async () => {
    await detail.locator('[data-cal-action="edit-plan"]', { hasText: '合宿' }).click();
    await sheet.locator('[data-plan-action="delete"]').click();
    await expect(delSheet).toBeVisible();
  };
  await removeFromSheet();
  await expect(page.locator('#plan-delete-desc')).toHaveText('「合宿」には、準備のタスクが 2 件あります。一緒に消しますか？');
  await expect(page.locator('#plan-delete-tasks li')).toHaveCount(2);
  await delSheet.locator('[data-plan-delete="cancel"]').click();
  await expect(delSheet).toBeHidden();
  await expect(detail).toContainText('合宿');
  // タスクは残す（ひもづけだけ外す）
  await removeFromSheet();
  await delSheet.locator('[data-plan-delete="keep"]').click();
  await expect(delSheet).toBeHidden();
  await expect(detail).not.toContainText('合宿');
  await page.locator('#nav-task').click();
  const kept = page.locator('#task-list .task-row').filter({ hasText: 'しおりを読む' });
  await expect(kept).toBeVisible();
  await expect(kept.locator('.task-plan-link')).toHaveCount(0);

  // 残った2日目にひもづけて、一緒に消す
  await page.locator('#nav-cal').click();
  await day(page, '2026-11-27').click();
  await addFromSheet();
  await expect(page.locator('#task-plan option:checked')).toHaveText('11/27（金）〜11/28 合宿');
  await page.locator('#task-title').fill('集合場所を確かめる');
  await page.locator('#task-sheet-ok').click();
  await removeFromSheet();
  await expect(page.locator('#plan-delete-desc')).toContainText('準備のタスクが 1 件');
  await delSheet.locator('[data-plan-delete="all"]').click();
  await expect(page.locator('#ui-toast')).toContainText('予定と、準備のタスク 1 件を消しました');
  await page.locator('#nav-task').click();
  await expect(page.locator('#task-list')).not.toContainText('集合場所を確かめる');
  await expect(page.locator('#task-list')).toContainText('しおりを読む');
});

test('予定を直すシートの「準備のタスクを足す」: 直した中身を保存してから開く。タイトルが空なら押せない', async ({ page }) => {
  await openCal(page);
  const sheet = page.locator('#plan-sheet');
  await page.locator('#cal-add-plan').click();
  await page.locator('#plan-title').fill('メモを足す予定');
  await page.locator('#plan-save').click();
  await expect(sheet).toBeHidden();
  const detail = page.locator('#day-detail-content');
  // 新しい予定を足すシートには出さない
  await page.locator('#cal-add-plan').click();
  await expect(sheet.locator('[data-plan-action="add-prep"]')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();

  await detail.locator('[data-cal-action="edit-plan"]', { hasText: 'メモを足す予定' }).click();
  const add = sheet.locator('[data-plan-action="add-prep"]');
  await page.locator('#plan-title').fill('');
  await expect(add).toBeDisabled();
  await page.locator('#plan-title').fill('メモを足す予定');
  await page.locator('#plan-memo').fill('持ち物を書く');
  await add.click();
  await expect(page.locator('#task-sheet-title')).toHaveText('準備のタスクを足す');
  await expect(page.locator('#task-plan option:checked')).toHaveText(/メモを足す予定/);
  await page.keyboard.press('Escape');
  await expect(page.locator('#task-sheet')).not.toBeVisible();
  // シートで直したメモは、保存されている
  await expect(detail.locator('[data-cal-action="edit-plan"]', { hasText: 'メモを足す予定' })).toContainText('持ち物を書く');
  // 片付け
  await detail.locator('[data-cal-action="edit-plan"]', { hasText: 'メモを足す予定' }).click();
  await sheet.locator('[data-plan-action="delete"]').click();
  await expect(detail).not.toContainText('メモを足す予定');
});

test('日の中身のタスクは、丸を押すと済みになる（D10 を変えた。#241）', async ({ page }) => {
  await openCal(page);
  const detail = page.locator('#day-detail-content');
  const row = detail.locator('.ag-task').first();
  const circle = row.locator('[data-cal-action="done-task"]');
  await expect(circle).toHaveAttribute('aria-checked', 'false');
  await expect(circle).toHaveAttribute('aria-label', /を済みにする/);
  await circle.click();
  await expect(circle).toHaveAttribute('aria-checked', 'true');
  await expect(row).toHaveClass(/done/);
  await expect(row).toContainText('タスク・済み');
  await expect(day(page, '2026-11-12').locator('.task-mark')).toHaveText('✓'); // 終えていないタスクは、もうない
  await circle.click();
  await expect(circle).toHaveAttribute('aria-checked', 'false');
  await expect(day(page, '2026-11-12').locator('.task-mark')).toHaveText('1');
});

test('準備のタスクがない予定は、直すシートの「この予定を消す」ですぐ消える', async ({ page }) => {
  await openCal(page);
  const sheet = page.locator('#plan-sheet');
  await page.locator('#cal-add-plan').click();
  await page.locator('#plan-title').fill('すぐ消す予定');
  await page.locator('#plan-save').click();
  await expect(sheet).toBeHidden();
  const detail = page.locator('#day-detail-content');
  await detail.locator('[data-cal-action="edit-plan"]', { hasText: 'すぐ消す予定' }).click();
  await sheet.locator('[data-plan-action="delete"]').click();
  await expect(sheet).toBeHidden();
  await expect(page.locator('#plan-delete-sheet')).toHaveCount(0);
  await expect(detail).not.toContainText('すぐ消す予定');
});

test('入力画面（写し）', async ({ page }) => {
  await openCal(page);
  // [名前, 画面の操作, 写す要素, 写真も撮るか]
  const sheets = [
    ['plan-add', async () => { await page.locator('#cal-add-plan').click(); }, '#plan-sheet', true],
  ];
  for (const [name, openIt, selector, withShot] of sheets) {
    await openIt();
    await expect(page.locator(selector)).toBeVisible();
    await settle(page);
    expect.soft(await domOf(page, selector)).toMatchSnapshot(`modal-${name}.html`);
    if (withShot) await shot(page, `modal-${name}.png`, { fullPage: false });
    await closeSheets(page);
  }
});
