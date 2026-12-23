// 予定表の日・週の画面（D55 の3つ目）: 表示のオン・オフ・一覧と時間の枠の切り替え・月の表のたたみ・時間の枠・長押しで動かす
// 会社のカレンダーの種は、このファイルで持つ（ほかのファイルの種データ seed.sql には入れない）
import { test, expect } from '@playwright/test';
import { open, settle, closeAll, reseed, runSql, shot, ID_HEAD } from './helpers.mjs';

const CAFE = `${ID_HEAD}-0000-4000-8000-0000000000b1`, A = `${ID_HEAD}-0000-4000-8000-000000000b01`, B = `${ID_HEAD}-0000-4000-8000-000000000b02`;
// 11/12 は「飲み会」19:00〜21:30（seed.sql）。11/14 はカフェのシフト 9〜13時と、仕事A の定例 10〜11時・仕事B 12〜13時。仕事B は 11/2〜11/15 まで入っている
const SEED = `insert into public.calendars (id, user_id, name, color, store_level, ai_level, job_id, position, covered) values
  ('${A}', :'uid', '仕事A', 'green', 'title', 'title', null, 0, '{}'), ('${B}', :'uid', '仕事B', 'purple', 'busy', 'busy', null, 1, '{[2026-11-02,2026-11-16)}');
insert into public.calendar_events (user_id, calendar_id, date, start_time, end_time, title) values
  (:'uid', '${A}', '2026-11-12', '13:00', '14:00', '進みぐあいの共有'), (:'uid', '${A}', '2026-11-14', '10:00', '11:00', '定例'),
  (:'uid', '${B}', '2026-11-14', '12:00', '13:00', null);`;
let uid;
test.beforeEach(async () => { uid = await reseed(); runSql(SEED, uid); });

const day = (page, ds) => page.locator(`#cal-body .cal-d[data-day="${ds}"]`);
const content = page => page.locator('#day-detail-content');
const openCal = async page => { await open(page); await closeAll(page); await page.locator('#nav-cal').click(); await settle(page); };
const showRow = (page, sel) => page.locator(`#cal-show-sheet ${sel}`);
const openShow = async page => {
  await page.locator('#cal-show').click();
  await expect(page.locator('#cal-show-sheet')).toBeVisible();
  await expect(page.locator('#cal-show-sheet')).not.toHaveAttribute('data-starting-style');
};
const closeShow = async page => { await page.locator('#cal-show-done').click(); await expect(page.locator('#cal-show-sheet')).toBeHidden(); };

test('表示のオン・オフ: シートに、自分のものと会社のカレンダーが並ぶ', async ({ page }) => {
  await openCal(page);
  await openShow(page);
  for (const k of ['plan', 'shift', 'money', 'task']) await expect(showRow(page, `[data-show="${k}"] [role="switch"]`)).toHaveAttribute('aria-checked', 'true');
  await expect(showRow(page, `[data-calendar-id="${A}"]`)).toContainText('仕事A');
  await expect(showRow(page, `[data-calendar-id="${B}"]`)).toContainText('仕事B');
  await expect(page.locator('#cal-show-sheet')).toContainText('重なりの知らせには入ります');
});

test('表示のオン・オフ: 予定を切ると、月の表の点と一覧から消え、読み込み直しても切れたまま', async ({ page }) => {
  await openCal(page);
  await day(page, '2026-11-12').click();
  await expect(content(page)).toContainText('飲み会');
  const dots = day(page, '2026-11-12').locator('.cal-dots i');
  const before = await dots.count();
  await openShow(page);
  await showRow(page, '[data-show="plan"] [role="switch"]').click();
  await closeShow(page);
  await expect(content(page)).not.toContainText('飲み会');
  await expect(dots).toHaveCount(before - 1);
  await expect(page.locator('.cal-legend')).not.toContainText('予定');
  await page.reload(); await settle(page); await closeAll(page); await page.locator('#nav-cal').click(); await settle(page);
  await day(page, '2026-11-12').click();
  await expect(content(page)).not.toContainText('飲み会');
  await openShow(page);
  await showRow(page, '[data-show="plan"] [role="switch"]').click();
  await closeShow(page);
  await expect(content(page)).toContainText('飲み会');
});

test('表示のオン・オフ: お金を切っても、家計簿の記録は一覧に残る。タスクを切ると印が消える', async ({ page }) => {
  await openCal(page);
  await day(page, '2026-11-12').click();
  await expect(content(page)).toContainText('コンビニ');
  await expect(day(page, '2026-11-12').locator('.cal-tk')).toHaveCount(1);
  await openShow(page);
  await showRow(page, '[data-show="money"] [role="switch"]').click();
  await showRow(page, '[data-show="task"] [role="switch"]').click();
  await closeShow(page);
  await expect(content(page)).toContainText('コンビニ');
  await expect(content(page)).not.toContainText('家賃の振込');
  await expect(day(page, '2026-11-12').locator('.cal-tk')).toHaveCount(0);
});

test('表示のオン・オフ: 会社のカレンダーを切ると、凡例と一覧から消え、設定でも出さないになる', async ({ page }) => {
  await openCal(page);
  await day(page, '2026-11-12').click();
  await expect(content(page)).toContainText('進みぐあいの共有');
  await openShow(page);
  await showRow(page, `[data-calendar-id="${A}"] [role="switch"]`).click();
  await expect(showRow(page, `[data-calendar-id="${A}"] [role="switch"]`)).toHaveAttribute('aria-checked', 'false');
  await closeShow(page);
  await expect(content(page)).not.toContainText('進みぐあいの共有');
  await expect(page.locator('.cal-legend')).not.toContainText('仕事A');
  await page.locator('#settings-btn').click();
  await page.locator('#set-go-work').click();
  await expect(page.locator(`#set-work [data-calendar-id="${A}"]`)).toContainText('非表示');
});

test('表示のオン・オフ: 会社のカレンダーを切れなかったら、知らせてスイッチを戻す', async ({ page }) => {
  await openCal(page);
  await page.route('**/rest/v1/calendars**', r => (r.request().method() === 'GET' ? r.continue() : r.abort()));
  await openShow(page);
  await showRow(page, `[data-calendar-id="${A}"] [role="switch"]`).click();
  await expect(page.locator('#ui-toast')).toContainText('保存できませんでした');
  await expect(showRow(page, `[data-calendar-id="${A}"] [role="switch"]`)).toHaveAttribute('aria-checked', 'true');
});

// ---------- 一覧と時間の枠の切り替え・月の表のたたみ・前へ次へ ----------
const view = (page, label) => page.locator('#cal-view').getByRole('radio', { name: label });
const foldH = async page => (await page.locator('.cal-fold').boundingBox()).height;
const picked = page => page.locator('#cal-body .cal-d[aria-pressed="true"]');

test('切り替え: はじめは一覧（今までと同じ）。1日にすると月の表がたたまれ、読み込み直しても1日のまま', async ({ page }) => {
  await openCal(page);
  await expect(view(page, '一覧')).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('#cal-add-row')).toBeVisible();
  await expect(page.locator('#day-detail')).toBeVisible();
  await expect.poll(() => foldH(page)).toBeGreaterThan(200);
  await view(page, '1日').click();
  await expect(page.locator('#cal-add-row')).toHaveCount(0);
  await expect(page.locator('#day-detail')).toHaveCount(0);
  await expect(page.locator('#cal-grid')).toBeVisible();
  await expect.poll(() => foldH(page)).toBeLessThan(70);
  await expect(page.locator('#cal-fold')).toHaveAttribute('aria-label', '月の表を広げる');
  await page.reload(); await settle(page); await closeAll(page); await page.locator('#nav-cal').click(); await settle(page);
  await expect(view(page, '1日')).toHaveAttribute('aria-checked', 'true');
  await expect.poll(() => foldH(page)).toBeLessThan(70);
});

test('たたみ: つまみを押すと広がる。一覧に戻すと広がり、1日に戻すとたたまれる', async ({ page }) => {
  await openCal(page);
  await view(page, '1日').click();
  await expect.poll(() => foldH(page)).toBeLessThan(70);
  await page.locator('#cal-fold').click();
  await expect.poll(() => foldH(page)).toBeGreaterThan(200);
  await expect(page.locator('#cal-fold')).toHaveAttribute('aria-label', '月の表をたたむ');
  await view(page, '週').click();
  await expect.poll(() => foldH(page)).toBeLessThan(70);
  await view(page, '一覧').click();
  await expect.poll(() => foldH(page)).toBeGreaterThan(200);
});

test('たたみ: つまみを上に引くとたたまれ、下に引くと広がる', async ({ page }) => {
  await openCal(page);
  const grab = await page.locator('#cal-fold').boundingBox();
  const x = grab.x + grab.width / 2, y = grab.y + grab.height / 2;
  await page.mouse.move(x, y); await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(x, y - i * 25);
  await page.mouse.up();
  await expect.poll(() => foldH(page)).toBeLessThan(70);
  const g2 = await page.locator('#cal-fold').boundingBox();
  await page.mouse.move(g2.x + g2.width / 2, g2.y + 10); await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(g2.x + g2.width / 2, g2.y + 10 + i * 25);
  await page.mouse.up();
  await expect.poll(() => foldH(page)).toBeGreaterThan(200);
});

test('前へ・次へ: 一覧は1か月、1日は1日、週は7日。月をまたいだら題も変わる', async ({ page }) => {
  await openCal(page);
  await view(page, '1日').click();
  await expect(page.locator('#cal-next')).toHaveAttribute('aria-label', '次の日');
  await page.locator('#cal-next').click();
  await expect(picked(page)).toHaveAttribute('data-day', '2026-11-13');
  await view(page, '3日').click();
  await expect(page.locator('#cal-prev')).toHaveAttribute('aria-label', '前の3日');
  await page.locator('#cal-prev').click();
  await expect(picked(page)).toHaveAttribute('data-day', '2026-11-10');
  await view(page, '週').click();
  await expect(page.locator('#cal-next')).toHaveAttribute('aria-label', '次の週');
  await page.locator('#cal-next').click();
  await expect(picked(page)).toHaveAttribute('data-day', '2026-11-17');
  await page.locator('#cal-next').click(); await page.locator('#cal-next').click();
  await expect(picked(page)).toHaveAttribute('data-day', '2026-12-01');
  await expect(page.locator('#cal-title')).toContainText('12月');
  await view(page, '一覧').click();
  await expect(page.locator('#cal-next')).toHaveAttribute('aria-label', '次の月');
  await page.locator('#cal-next').click();
  await expect(page.locator('#cal-title')).toContainText('1月');
});

test('たたんだ月の表を横に払うと、選んだ日が7日動く', async ({ page }) => {
  await openCal(page);
  await view(page, '1日').click();
  await expect.poll(() => foldH(page)).toBeLessThan(70);
  const box = await page.locator('.cal-fold').boundingBox(); // たたんだ表は、見えている1行の所を払う
  const y = box.y + 25;
  await page.mouse.move(box.x + box.width - 30, y); await page.mouse.down();
  for (let i = 1; i <= 8; i++) await page.mouse.move(box.x + box.width - 30 - i * 25, y);
  await page.mouse.up();
  await expect(picked(page)).toHaveAttribute('data-day', '2026-11-19');
});

// ---------- 時間の枠（見る・押す） ----------
const grid = page => page.locator('#cal-grid');
const block = (page, kind, text) => grid(page).locator(`[data-block="${kind}"]`, { hasText: text });
const inner = page => grid(page).locator('.cal-tg-in');
const colOf = (page, ds) => grid(page).locator(`.cal-col[data-day="${ds}"]`);
const oneDay = async (page, ds) => {
  await view(page, '1日').click();
  if (ds) await day(page, ds).click();
  await expect(grid(page)).toBeVisible();
};
/** 時間の枠の中を、その時刻が見える所まで送る */
const scrollTo = (page, hour) => grid(page).locator('.cal-tg-b').evaluate((el, h) => { el.scrollTop = h * 52 - 40; }, hour);

test('時間の枠: 1日は「飲み会」の四角が19時の所にあり、終日の段にタスクが出る', async ({ page }) => {
  await openCal(page);
  await oneDay(page);
  await expect(grid(page)).toContainText('11月12日（木）・今日');
  const b = await block(page, 'plan', '飲み会').boundingBox(), top = (await inner(page).boundingBox()).y;
  expect(Math.abs(b.y - top - 19 * 52)).toBeLessThan(3);
  await expect(block(page, 'plan', '飲み会')).toHaveAttribute('aria-label', /予定・飲み会・11月12日 19:00〜21:30。長押しで動かせます/);
  await expect(grid(page).locator('[data-chip]', { hasText: '家賃の振込' })).toBeVisible();
  // 一覧に戻せる
  await view(page, '一覧').click();
  await expect(content(page)).toContainText('飲み会');
});

test('時間の枠: 11/14 は会社の予定とカフェのシフトが横に並ぶ。押すと、直すシート・見るだけのシートが開く', async ({ page }) => {
  await openCal(page);
  await oneDay(page, '2026-11-14');
  const col = (await colOf(page, '2026-11-14').boundingBox()).width;
  const cafe = await block(page, 'shift', 'カフェ').boundingBox(), teirei = await block(page, 'copy', '定例').boundingBox();
  expect(teirei.width).toBeLessThan(col * 0.6);
  expect(Math.abs(cafe.x - teirei.x)).toBeGreaterThan(20);
  await expect(block(page, 'copy', '予定あり')).toBeVisible();
  await expect(grid(page).locator('[data-band]')).toHaveCount(0);

  await block(page, 'copy', '定例').click();
  await expect(page.locator('#cal-peek')).toBeVisible();
  await expect(page.locator('#cal-peek')).toContainText('定例');
  await expect(page.locator('#cal-peek')).toContainText('10:00〜11:00');
  await expect(page.locator('#cal-peek')).toContainText('仕事A');
  await page.keyboard.press('Escape');
  await expect(page.locator('#cal-peek')).toBeHidden();

  await block(page, 'shift', 'カフェ').click();
  await expect(page.locator('#shift-edit-sheet')).toBeVisible();
  await expect(page.locator('#se-date')).toHaveValue('2026-11-14');
});

test('時間の枠: カフェに結び付けた仕事A では、シフトは後ろの帯になり、会議は押しのけられない', async ({ page }) => {
  runSql(`update public.calendars set job_id = '${CAFE}' where id = '${A}';`, uid);
  await openCal(page);
  await oneDay(page, '2026-11-14');
  const col = (await colOf(page, '2026-11-14').boundingBox()).width;
  await expect(grid(page).locator('[data-band]')).toHaveCount(1);
  await expect(grid(page).locator('[data-block="shift"]')).toHaveCount(0);
  expect((await block(page, 'copy', '定例').boundingBox()).width).toBeGreaterThan(col * 0.8);
  await grid(page).locator('[data-band]').click();
  await expect(page.locator('#shift-edit-sheet')).toBeVisible();
});

test('時間の枠: 予定を押すと直すシート。空いた所は1回目で枠、2回目でその時刻の予定のシート', async ({ page }) => {
  await openCal(page);
  await oneDay(page);
  await block(page, 'plan', '飲み会').click();
  await expect(page.locator('#plan-sheet')).toBeVisible();
  await expect(page.locator('#plan-sheet')).toContainText('予定を直す');
  await page.keyboard.press('Escape');
  await expect(page.locator('#plan-sheet')).toBeHidden();

  await scrollTo(page, 15);
  const c = await colOf(page, '2026-11-12').boundingBox(), top = (await inner(page).boundingBox()).y;
  await page.mouse.click(c.x + c.width / 2, top + 15 * 52 + 20);
  await expect(grid(page).locator('.cal-slot')).toContainText('新しい予定');
  await expect(grid(page).locator('.cal-slot')).toContainText('15:00〜16:00');
  await grid(page).locator('.cal-slot').click();
  await expect(page.locator('#plan-sheet')).toBeVisible();
  await expect(page.locator('#plan-sheet')).toContainText('予定を追加');
  await expect(page.locator('#plan-time-start')).toHaveValue('15:00');
  await expect(page.locator('#plan-time-end')).toHaveValue('16:00');
  await expect(page.locator('#plan-sheet')).toContainText('11/12');
});

test('時間の枠: 見出しの「＋」から、予定・シフト・支出を足せる', async ({ page }) => {
  await openCal(page);
  await oneDay(page);
  await page.locator('#cal-grid-add').click();
  await expect(page.locator('#cal-add-sheet')).toBeVisible();
  await expect(page.locator('#cal-add-sheet button[data-add]')).toHaveCount(3);
  await page.locator('#cal-add-sheet [data-add="shift"]').click();
  await expect(page.locator('#cal-add-sheet')).toBeHidden();
  await expect(page.locator('#shift-sheet')).toBeVisible();
  await expect(page.locator('#shift-sheet')).toContainText('11/12');
});

test('時間の枠: 週は7列と日付の列。貼っていない日がある週は知らせる', async ({ page }) => {
  await openCal(page);
  await view(page, '週').click();
  await expect(grid(page)).toContainText('11月8日〜14日');
  await expect(grid(page).locator('.cal-col')).toHaveCount(7);
  await expect(grid(page).locator('.cal-dl')).toHaveCount(7);
  await expect(grid(page)).not.toContainText('まだ入っていません');
  await grid(page).locator('.cal-dl[data-day="2026-11-10"]').click();
  await expect(picked(page)).toHaveAttribute('data-day', '2026-11-10');
  await page.locator('#cal-next').click();
  await expect(grid(page)).toContainText('11月15日〜21日');
  await expect(grid(page)).toContainText('仕事B は 11/16 から先が、まだ入っていません');
});

test('写真: 時間の枠（1日・週）', async ({ page }) => {
  await openCal(page);
  await oneDay(page);
  await scrollTo(page, 9);
  await shot(page, 'cal-day.png');
  await view(page, '週').click();
  await scrollTo(page, 9);
  await shot(page, 'cal-week.png');
});
