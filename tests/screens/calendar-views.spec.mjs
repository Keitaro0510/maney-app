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

// ---------- 長押しで動かす・長さを変える・払う ----------
const toastBox = page => page.locator('#ui-toast');
const PLAN_ID = n => `${ID_HEAD}-0000-4000-8000-0000000003b${n}`;
/** 11/12 に予定を1つ足す（時刻は 'HH:MM'） */
const addPlan = (n, title, from, to) => runSql(`insert into public.plans (id, user_id, title, start_date, end_date, start_time, end_time, budget, done, memo, color, card_id, legacy_id, position)
  values ('${PLAN_ID(n)}', :'uid', '${title}', '2026-11-12', '2026-11-12', '${from}', '${to}', 0, false, '', 'blue', null, null, 9);`, uid);
/** マウスで、押す → hold ミリ秒待つ → 少しずつ動かす → 離す。まえに el の上の端から top px の所をつかむ */
async function drag(page, el, dx, dy, { hold = 450, top = 12, steps = 10, release = true } = {}) {
  const b = await el.boundingBox(), x = b.x + b.width / 2, y = b.y + Math.min(top, b.height / 2);
  await page.mouse.move(x, y); await page.mouse.down();
  if (hold) await page.waitForTimeout(hold);
  for (let i = 1; i <= steps; i++) await page.mouse.move(x + (dx * i) / steps, y + (dy * i) / steps);
  if (release) await page.mouse.up();
}

test('動かす: 「飲み会」を長押しで1時間下へ動かすと知らせが出て、読み込み直しても動いたまま', async ({ page }) => {
  await openCal(page);
  await oneDay(page);
  await scrollTo(page, 18);
  await drag(page, block(page, 'plan', '飲み会'), 0, 52);
  await expect(toastBox(page)).toContainText('11/12(木) 20:00〜22:30 に動かしました');
  await expect(block(page, 'plan', '飲み会')).toHaveAttribute('aria-label', /20:00〜22:30/);
  await expect(page.locator('#plan-sheet')).toBeHidden(); // 動かしたあとは、直すシートを開かない
  await page.reload(); await settle(page); await closeAll(page); await page.locator('#nav-cal').click(); await settle(page);
  await expect(block(page, 'plan', '飲み会')).toHaveAttribute('aria-label', /20:00〜22:30/);
  await view(page, '一覧').click();
  await expect(content(page)).toContainText('20:00〜22:30');
});

test('動かす: 「元に戻す」で前の時刻に戻る', async ({ page }) => {
  await openCal(page);
  await oneDay(page);
  await scrollTo(page, 18);
  await drag(page, block(page, 'plan', '飲み会'), 0, 52);
  await toastBox(page).getByRole('button', { name: '元に戻す' }).click();
  await expect(block(page, 'plan', '飲み会')).toHaveAttribute('aria-label', /19:00〜21:30/);
});

test('動かす: 長押しせずに縦へ送っただけでは、時刻は変わらず、直すシートも開かない', async ({ page }) => {
  await openCal(page);
  await oneDay(page);
  await scrollTo(page, 18);
  await drag(page, block(page, 'plan', '飲み会'), 0, 60, { hold: 0 });
  await page.waitForTimeout(500);
  await expect(block(page, 'plan', '飲み会')).toHaveAttribute('aria-label', /19:00〜21:30/);
  await expect(toastBox(page)).toHaveCount(0);
  await expect(page.locator('#plan-sheet')).toBeHidden();
});

test('長さ: 長押しで選んだ「飲み会」の丸を30分ぶん下へ引くと、終わりだけ変わる', async ({ page }) => {
  await openCal(page);
  await oneDay(page);
  await scrollTo(page, 18);
  await drag(page, block(page, 'plan', '飲み会'), 0, 0); // 長押しして、動かさずに離す → 選んだまま
  await expect(block(page, 'plan', '飲み会')).toHaveClass(/\bsel\b/);
  await expect(page.locator('#plan-sheet')).toBeHidden();
  const hdl = grid(page).locator('.cal-hdl');
  const hb = await hdl.boundingBox();
  expect(hb.width).toBeGreaterThanOrEqual(44);
  expect(hb.height).toBeGreaterThanOrEqual(22);
  await drag(page, hdl, 0, 26, { hold: 0 });
  await expect(toastBox(page)).toContainText('11/12(木) 19:00〜22:00 にしました');
  // ほかを押すと外れる
  await page.mouse.click((await colOf(page, '2026-11-12').boundingBox()).x + 30, (await grid(page).locator('.cal-tg-b').boundingBox()).y + 20);
  await expect(grid(page).locator('.cal-ev.sel')).toHaveCount(0);
});

test('動かす: 3日でカフェのシフトを右へ1列動かすと、次の日のシフトになる', async ({ page }) => {
  await openCal(page);
  await view(page, '3日').click();
  await day(page, '2026-11-13').click();
  await expect(grid(page)).toContainText('11月13日〜15日');
  await scrollTo(page, 9);
  const w = (await colOf(page, '2026-11-14').boundingBox()).width;
  await drag(page, block(page, 'shift', 'カフェ'), w, 0);
  await expect(toastBox(page)).toContainText('11/15(日) 9:00〜13:00 に動かしました');
  await expect(block(page, 'shift', 'カフェ')).toHaveAttribute('aria-label', /11月15日 9:00〜13:00/);
});

test('動かす: 隠した会社のカレンダーとの重なりも知らせる', async ({ page }) => {
  addPlan(1, '打ち合わせ', '11:00', '12:00');
  await openCal(page);
  await openShow(page);
  await showRow(page, `[data-calendar-id="${A}"] [role="switch"]`).click();
  await expect(showRow(page, `[data-calendar-id="${A}"] [role="switch"]`)).toHaveAttribute('aria-checked', 'false');
  await closeShow(page);
  await oneDay(page);
  await scrollTo(page, 10.5);
  await expect(block(page, 'copy', '進みぐあいの共有')).toHaveCount(0);
  await drag(page, block(page, 'plan', '打ち合わせ'), 0, 104);
  await expect(toastBox(page)).toContainText('11/12(木) 13:00〜14:00 に動かしました。仕事A の進みぐあいの共有と重なっています');
});

test('動かす: 会社の予定は長押ししても動かず、見るだけと知らせる', async ({ page }) => {
  await openCal(page);
  await oneDay(page, '2026-11-14');
  await scrollTo(page, 9);
  await drag(page, block(page, 'copy', '定例'), 0, 52);
  await expect(toastBox(page)).toContainText('会社の予定は、ここでは動かせません（見るだけ）');
  await expect(page.locator('#cal-peek')).toBeHidden();
  await expect(block(page, 'copy', '定例')).toHaveAttribute('aria-label', /10:00〜11:00/);
});

test('動かす: 10:10〜11:10 の予定は、動かした量だけ（15分）動く', async ({ page }) => {
  addPlan(2, '面談', '10:10', '11:10');
  await openCal(page);
  await oneDay(page);
  await scrollTo(page, 9.5);
  await drag(page, block(page, 'plan', '面談'), 0, 13);
  await expect(toastBox(page)).toContainText('11/12(木) 10:25〜11:25 に動かしました');
});

test('払う: 時間の枠を左へ払うと次の日、右へ払うと前の日', async ({ page }) => {
  await openCal(page);
  await oneDay(page);
  await scrollTo(page, 15);
  const body = await grid(page).locator('.cal-tg-b').boundingBox();
  const y = body.y + body.height / 2, x = body.x + body.width - 40;
  await page.mouse.move(x, y); await page.mouse.down();
  for (let i = 1; i <= 8; i++) await page.mouse.move(x - i * 25, y);
  await page.mouse.up();
  await expect(picked(page)).toHaveAttribute('data-day', '2026-11-13');
  await expect(grid(page)).toContainText('11月13日（金）');
  await expect(grid(page).locator('.cal-slot')).toHaveCount(0); // 払ったあとは、空いた所の枠を出さない
  await page.mouse.move(body.x + 40, y); await page.mouse.down();
  for (let i = 1; i <= 8; i++) await page.mouse.move(body.x + 40 + i * 25, y);
  await page.mouse.up();
  await expect(picked(page)).toHaveAttribute('data-day', '2026-11-12');
});

test('写真: 持ち上げている途中', async ({ page }) => {
  await openCal(page);
  await oneDay(page);
  await scrollTo(page, 18);
  await drag(page, block(page, 'plan', '飲み会'), 0, 30, { release: false });
  await page.waitForTimeout(300);
  await shot(page, 'cal-drag.png');
  await page.mouse.up();
});

// ---------- 相手のカレンダー（見るだけ） ----------
test('相手のカレンダー: 週で見られる。押すと見るだけのシート、長押しは知らせ。月をまたぐ週は次の月の予定も出る', async ({ page }) => {
  const owner = 'a0000000-0000-4000-8000-0000000000aa';
  await page.route('**/rest/v1/rpc/list_calendar_shares', route => route.fulfill({ json: [
    { id: 'b0000000-0000-4000-8000-0000000000b1', direction: 'viewing', status: 'approved', nickname: '彼女', other_name: '', owner_id: owner },
  ] }));
  // 頼まれた範囲の予定だけを返す（本物と同じ）
  const plans = [
    { id: 'p1', title: '映画', start_date: '2026-11-14', end_date: '2026-11-14', start_time: '18:00:00', end_time: '20:00:00', color: 'pink' },
    { id: 'p2', title: '買い物', start_date: '2026-12-01', end_date: '2026-12-01', start_time: '11:00:00', end_time: '12:00:00', color: 'blue' },
  ];
  await page.route('**/rest/v1/rpc/shared_calendar', route => {
    const { p_from, p_to } = route.request().postDataJSON();
    route.fulfill({ json: { plans: plans.filter(p => p.start_date >= p_from && p.start_date <= p_to), shifts: [] } });
  });
  await openCal(page);
  await page.locator('#cal-who [role="radio"]', { hasText: '彼女' }).click();
  await settle(page);
  await expect(page.locator('#cal-show')).toHaveCount(0); // 相手を見ているときは、目のボタンを出さない
  await day(page, '2026-11-14').click();
  await view(page, '週').click();
  await expect(page.locator('#cal-grid-add')).toHaveCount(0);
  await scrollTo(page, 17);
  await expect(block(page, 'plan', '映画')).toHaveAttribute('aria-label', /相手の予定・映画・11月14日 18:00〜20:00。見るだけです/);
  await block(page, 'plan', '映画').click();
  await expect(page.locator('#cal-peek')).toContainText('映画');
  await expect(page.locator('#cal-peek')).toContainText('18:00〜20:00');
  await page.keyboard.press('Escape');
  await expect(page.locator('#cal-peek')).toBeHidden();
  await drag(page, block(page, 'plan', '映画'), 0, 40);
  await expect(toastBox(page)).toContainText('相手の予定は見るだけです');
  await expect(block(page, 'plan', '映画')).toHaveAttribute('aria-label', /18:00〜20:00/);

  // 11/30 を選ぶと、週は 11/29〜12/5。12/1 の相手の予定も読む
  await view(page, '一覧').click();
  await day(page, '2026-11-30').click();
  await view(page, '週').click();
  await expect(grid(page)).toContainText('11月29日〜12月5日');
  await scrollTo(page, 10);
  await expect(block(page, 'plan', '買い物')).toHaveAttribute('aria-label', /12月1日 11:00〜12:00/);
});

// ---------- 最後の点検で見つかったこと ----------
test('点検: 枠の上の端の近くの四角を長押しして離すだけでは、時刻は変わらない（選ぶだけ）', async ({ page }) => {
  addPlan(3, '朝会', '08:00', '09:00');
  await openCal(page);
  await oneDay(page); // はじめは 7:30 が上なので、8:00 の四角は上の端の近く
  await drag(page, block(page, 'plan', '朝会'), 0, 0, { hold: 900 });
  await page.waitForTimeout(500);
  await expect(block(page, 'plan', '朝会')).toHaveAttribute('aria-label', /8:00〜9:00/);
  await expect(block(page, 'plan', '朝会')).toHaveClass(/\bsel\b/);
  await expect(toastBox(page)).toHaveCount(0);
});

test('点検: 長押しのあと指が少し（8px 未満）ずれて離しても、時刻は変わらない', async ({ page }) => {
  await openCal(page);
  await oneDay(page);
  await scrollTo(page, 18);
  await drag(page, block(page, 'plan', '飲み会'), 0, 7, { steps: 7 });
  await page.waitForTimeout(500);
  await expect(block(page, 'plan', '飲み会')).toHaveAttribute('aria-label', /19:00〜21:30/);
  await expect(toastBox(page)).toHaveCount(0);
});

test('点検: 終わりのない予定の長さを変えて「元に戻す」と、終わりは空に戻る', async ({ page }) => {
  runSql(`insert into public.plans (id, user_id, title, start_date, end_date, start_time, end_time, budget, done, memo, color, card_id, legacy_id, position)
    values ('${PLAN_ID(4)}', :'uid', '散歩', '2026-11-12', '2026-11-12', '15:00', null, 0, false, '', 'green', null, null, 9);`, uid);
  await openCal(page);
  await oneDay(page);
  await scrollTo(page, 14);
  await drag(page, block(page, 'plan', '散歩'), 0, 0);
  await drag(page, grid(page).locator('.cal-hdl'), 0, 26, { hold: 0 });
  await expect(toastBox(page)).toContainText('11/12(木) 15:00〜16:30 にしました');
  await expect(block(page, 'plan', '散歩')).not.toHaveClass(/\bopen\b/);
  await toastBox(page).getByRole('button', { name: '元に戻す' }).click();
  await expect(block(page, 'plan', '散歩')).toHaveClass(/\bopen\b/);
  await expect(block(page, 'plan', '散歩')).toHaveAttribute('aria-label', /15:00〜。/);
});

test('点検: 時間の枠で月をまたぐ日を選ぶ・払うと、題とたたんだ月の表もその月になる', async ({ page }) => {
  await openCal(page);
  await day(page, '2026-11-30').click();
  await view(page, '週').click();
  await grid(page).locator('.cal-dl[data-day="2026-12-04"]').click();
  await expect(page.locator('#cal-title')).toContainText('12月');
  await expect(picked(page)).toHaveAttribute('data-day', '2026-12-04');
  await expect(day(page, '2026-12-04')).toBeInViewport();
  // 1日で 12/31 から左へ払うと、2027年1月
  await view(page, '1日').click();
  await page.locator('#cal-next').click(); await page.locator('#cal-next').click(); // 12/6
  for (let i = 0; i < 25; i++) await page.locator('#cal-next').click(); // 12/31
  await expect(grid(page)).toContainText('12月31日');
  const body = await grid(page).locator('.cal-tg-b').boundingBox();
  const y = body.y + body.height / 2, x = body.x + body.width - 40;
  await page.mouse.move(x, y); await page.mouse.down();
  for (let i = 1; i <= 8; i++) await page.mouse.move(x - i * 25, y);
  await page.mouse.up();
  await expect(picked(page)).toHaveAttribute('data-day', '2027-01-01');
  await expect(page.locator('#cal-title')).toContainText('1月');
  await expect(page.locator('#cal-title')).toContainText('2027年');
});

test('CI: 幅 375px（小さめの iPhone）でも、見出しの行は1行に収まる（年と「今日」が折れない）', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await openCal(page);
  const t = await page.locator('#cal-title').boundingBox(), b = await page.locator('#cal-today').boundingBox();
  expect(b.height).toBeLessThanOrEqual(40); // 「今日」が2行にならない
  expect(t.height).toBeLessThanOrEqual(48); // 「2026年」が下の行に落ちない
  expect(t.x + t.width).toBeLessThanOrEqual(b.x); // ボタンに重ならない
});

// ---------- 後回しにした軽い指摘（PR #293 の Deferred minors） ----------
/** 週の時間の枠（1時間 46px）を、その時刻が見える所まで送る */
const scrollWeek = (page, hour) => grid(page).locator('.cal-tg-b').evaluate((el, h) => { el.scrollTop = h * 46 - 40; }, hour);
/** 指を離したことが届かなかったときのように、pointerdown だけを送る */
const lostDown = (page, el) => el.evaluate(node => {
  const r = node.getBoundingClientRect();
  node.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 99, isPrimary: true, button: 0, clientX: r.x + r.width / 2, clientY: r.y + 8 }));
});

test('軽い指摘: 動かした予定の時刻は、シフトと同じく秒まで付けて送る', async ({ page }) => {
  await openCal(page);
  await oneDay(page);
  await scrollTo(page, 18);
  const sent = page.waitForRequest(r => r.url().includes('/rpc/apply_op') && (r.postData() ?? '').includes('飲み会'));
  await drag(page, block(page, 'plan', '飲み会'), 0, 52);
  const body = (await sent).postData();
  expect(body).toContain('"start_time":"20:00:00"');
  expect(body).toContain('"end_time":"22:30:00"');
});

test('軽い指摘: 週で選んだ30分の予定は、丸が四角の下にはみ出して44px の幅で押せ、上のほうを引くと動く', async ({ page }) => {
  addPlan(5, '電話', '16:00', '16:30');
  await openCal(page);
  await view(page, '週').click();
  await scrollWeek(page, 14.5);
  await drag(page, block(page, 'plan', '電話'), 0, 0); // 長押しして離す → 選んだまま
  await expect(block(page, 'plan', '電話')).toHaveClass(/\bsel\b/);
  const b = await block(page, 'plan', '電話').boundingBox(), y = b.y + b.height + 6, cx = b.x + b.width / 2;
  for (const dx of [-20, 0, 20]) {
    expect(await page.evaluate(([x, yy]) => !!document.elementFromPoint(x, yy)?.closest('[data-hdl]'), [cx + dx, y])).toBe(true);
  }
  await drag(page, block(page, 'plan', '電話'), 0, 46, { hold: 0, top: 3 }); // 上のほうをつかむと、長さでなく時刻が変わる
  await expect(toastBox(page)).toContainText('11/12(木) 17:00〜17:30 に動かしました');
});

test('軽い指摘: 選んだ四角を押しただけでは、影の四角を出さずに直すシートを開く', async ({ page }) => {
  await openCal(page);
  await oneDay(page);
  await scrollTo(page, 18);
  await drag(page, block(page, 'plan', '飲み会'), 0, 0);
  await expect(block(page, 'plan', '飲み会')).toHaveClass(/\bsel\b/);
  await page.evaluate(() => {
    window.__ghost = false;
    new MutationObserver(() => { if (document.querySelector('.cal-ghost')) window.__ghost = true; }).observe(document.body, { subtree: true, childList: true });
  });
  await block(page, 'plan', '飲み会').click();
  await expect(page.locator('#plan-sheet')).toBeVisible();
  expect(await page.evaluate(() => window.__ghost)).toBe(false);
});

test('軽い指摘: 週で日付の列を押すと、選んだ四角が外れる', async ({ page }) => {
  await openCal(page);
  await view(page, '週').click();
  await scrollWeek(page, 18);
  await drag(page, block(page, 'plan', '飲み会'), 0, 0);
  await expect(block(page, 'plan', '飲み会')).toHaveClass(/\bsel\b/);
  await grid(page).locator('.cal-dl[data-day="2026-11-13"]').click();
  await expect(picked(page)).toHaveAttribute('data-day', '2026-11-13');
  await expect(grid(page).locator('.cal-ev.sel')).toHaveCount(0);
});

test('軽い指摘: たたんだ月の表の隠れた行には、Tab や読み上げで入れない', async ({ page }) => {
  await openCal(page);
  await oneDay(page);
  await expect.poll(() => foldH(page)).toBeLessThan(70);
  const inert = ds => day(page, ds).evaluate(el => !!el.closest('[inert]'));
  expect(await inert('2026-11-12')).toBe(false);
  expect(await inert('2026-11-26')).toBe(true);
  expect(await inert('2026-11-01')).toBe(true);
  await page.locator('#cal-fold').click();
  await expect.poll(() => foldH(page)).toBeGreaterThan(200);
  expect(await inert('2026-11-26')).toBe(false);
});

test('軽い指摘: 止まってから速く払っても、次の日へ進む', async ({ page }) => {
  await openCal(page);
  await oneDay(page);
  await scrollTo(page, 15);
  const body = await grid(page).locator('.cal-tg-b').boundingBox();
  const y = body.y + body.height / 2, x = body.x + body.width - 60;
  await page.mouse.move(x, y); await page.mouse.down();
  await page.waitForTimeout(700); // 押したまま止まる（空いた所なので持ち上がらない）
  for (let i = 1; i <= 3; i++) await page.mouse.move(x - i * 20, y); // 60px を速く
  await page.mouse.up();
  await expect(picked(page)).toHaveAttribute('data-day', '2026-11-13');
});

test('軽い指摘: 動きを減らす設定では、届かなかった払いも動かずに戻る', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openCal(page);
  await oneDay(page);
  await scrollTo(page, 15);
  const body = await grid(page).locator('.cal-tg-b').boundingBox();
  const y = body.y + body.height / 2, x = body.x + body.width - 60;
  await page.mouse.move(x, y); await page.mouse.down();
  for (let i = 1; i <= 5; i++) await page.mouse.move(x - i * 5, y); // 25px だけ（届かない）
  await page.mouse.up();
  await expect(picked(page)).toHaveAttribute('data-day', '2026-11-12');
  expect(await grid(page).locator('.cal-tg-grid').evaluate(el => el.style.transition)).toBe('none');
});

test('軽い指摘: 指を離したことが届かなくても、次に押せば動かせる。アプリを隠すと持ち上げをやめる', async ({ page }) => {
  await openCal(page);
  await oneDay(page);
  await scrollTo(page, 18);
  await lostDown(page, block(page, 'plan', '飲み会'));
  await expect(grid(page).locator('.cal-ghost')).toHaveCount(1); // 長押しになって持ち上がったまま
  await drag(page, block(page, 'plan', '飲み会'), 0, 52);
  await expect(toastBox(page)).toContainText('11/12(木) 20:00〜22:30 に動かしました');
  await expect(grid(page).locator('.cal-ghost')).toHaveCount(0);

  // 選んだままだと押してすぐ持ち上がり、影は指が動くまで出ないので、いったん選ぶのをやめる
  await page.mouse.click((await colOf(page, '2026-11-12').boundingBox()).x + 30, (await grid(page).locator('.cal-tg-b').boundingBox()).y + 20);
  await expect(grid(page).locator('.cal-ev.sel')).toHaveCount(0);
  await lostDown(page, block(page, 'plan', '飲み会'));
  await expect(grid(page).locator('.cal-ghost')).toHaveCount(1);
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(grid(page).locator('.cal-ghost')).toHaveCount(0);
});

test('軽い指摘: シフトを動かしたときも、隠した会社のカレンダーとの重なりを知らせる', async ({ page }) => {
  await openCal(page);
  await openShow(page);
  await showRow(page, `[data-calendar-id="${A}"] [role="switch"]`).click();
  await expect(showRow(page, `[data-calendar-id="${A}"] [role="switch"]`)).toHaveAttribute('aria-checked', 'false');
  await closeShow(page);
  await view(page, '3日').click();
  await expect(grid(page)).toContainText('11月12日〜14日');
  await scrollTo(page, 9);
  const w = (await colOf(page, '2026-11-14').boundingBox()).width;
  await drag(page, block(page, 'shift', 'カフェ'), -2 * w, 52); // 11/14 9〜13時 → 11/12 10〜14時（隠した仕事A の 13〜14時と重なる）
  await expect(toastBox(page)).toContainText('11/12(木) 10:00〜14:00 に動かしました。仕事A の進みぐあいの共有と重なっています');
});

// ---------- 軽い指摘の直しの点検で見つかったこと ----------
/** その日に予定を1つ足す（時刻は 'HH:MM'） */
const addPlanOn = (n, title, ds, from, to) => runSql(`insert into public.plans (id, user_id, title, start_date, end_date, start_time, end_time, budget, done, memo, color, card_id, legacy_id, position)
  values ('${PLAN_ID(n)}', :'uid', '${title}', '${ds}', '${ds}', '${from}', '${to}', 0, false, '', 'blue', null, null, 9);`, uid);

test('点検2: 丸を引いている間も、触りはじめた丸は画面から外さない（隠すだけ）', async ({ page }) => {
  await openCal(page);
  await oneDay(page);
  await scrollTo(page, 18);
  await drag(page, block(page, 'plan', '飲み会'), 0, 0);
  const h = await grid(page).locator('[data-hdl]').elementHandle();
  await drag(page, grid(page).locator('[data-hdl]'), 0, 30, { hold: 0, release: false });
  expect(await h.evaluate(el => el.isConnected)).toBe(true);
  await expect(grid(page).locator('[data-hdl]')).toBeHidden();
  await page.mouse.up();
  await expect(toastBox(page)).toContainText('にしました');
});

test('点検2: 丸を押しただけ（動かさない）では、直すシートを開かず、選ぶのをやめるだけ', async ({ page }) => {
  await openCal(page);
  await oneDay(page);
  await scrollTo(page, 18);
  await drag(page, block(page, 'plan', '飲み会'), 0, 0);
  const b = await block(page, 'plan', '飲み会').boundingBox();
  await page.mouse.click(b.x + b.width / 2, b.y + b.height + 6); // 四角の下にはみ出した丸の所
  await expect(grid(page).locator('.cal-ev.sel')).toHaveCount(0);
  await page.waitForTimeout(400);
  await expect(page.locator('#plan-sheet')).toBeHidden();
});

test('点検2: 1回の動きで速く払っても、次の日へ進む', async ({ page }) => {
  await openCal(page);
  await oneDay(page);
  await scrollTo(page, 15);
  const body = await grid(page).locator('.cal-tg-b').boundingBox();
  const y = body.y + body.height / 2, x = body.x + body.width - 60;
  await page.mouse.move(x, y); await page.mouse.down();
  await page.mouse.move(x - 60, y); // 1コマで 60px
  await page.mouse.up();
  await expect(picked(page)).toHaveAttribute('data-day', '2026-11-13');
});

test('点検2: 取り残された持ち上げは、枠の外を押しても片付く', async ({ page }) => {
  await openCal(page);
  await oneDay(page);
  await scrollTo(page, 18);
  await lostDown(page, block(page, 'plan', '飲み会'));
  await expect(grid(page).locator('.cal-ghost')).toHaveCount(1);
  await page.locator('#cal-title').click(); // 枠の外
  await expect(grid(page).locator('.cal-ghost')).toHaveCount(0);
});

test('点検2: 動かして並びが変わっても、四角は作り直されない', async ({ page }) => {
  addPlan(6, '打ち合わせ', '11:00', '12:00');
  await openCal(page);
  await oneDay(page);
  await scrollTo(page, 10);
  const el = await block(page, 'plan', '打ち合わせ').elementHandle();
  await drag(page, block(page, 'plan', '打ち合わせ'), 0, 52 * 4); // 11時 → 15時（13時の「進みぐあいの共有」を追い越し、並びが変わる）
  await expect(toastBox(page)).toContainText('15:00〜16:00 に動かしました');
  expect(await el.evaluate(n => n.isConnected && n.textContent.includes('打ち合わせ'))).toBe(true);
});

test('点検2: 丸は時間の枠の外へはみ出さない（右の端の列・24時の近く）', async ({ page }) => {
  addPlanOn(7, '電話A', '2026-11-14', '09:30', '10:00'); // 11/14（土・右の端の列）で、カフェのシフトの右に並ぶ
  addPlanOn(8, '夜更かし', '2026-11-12', '23:30', '23:59');
  await openCal(page);
  await view(page, '週').click();
  await scrollWeek(page, 9);
  await drag(page, block(page, 'plan', '電話A'), 0, 0);
  await expect(block(page, 'plan', '電話A')).toHaveClass(/\bsel\b/);
  const g = await grid(page).locator('.cal-tg-grid').boundingBox(), h = await grid(page).locator('[data-hdl]').boundingBox();
  expect(h.x + h.width).toBeLessThanOrEqual(g.x + g.width + 0.5);
  await view(page, '1日').click();
  await grid(page).locator('.cal-tg-b').evaluate(el => { el.scrollTop = el.scrollHeight; });
  await drag(page, block(page, 'plan', '夜更かし'), 0, 0);
  const inner2 = await inner(page).boundingBox(), h2 = await grid(page).locator('[data-hdl]').boundingBox();
  expect(h2.y + h2.height).toBeLessThanOrEqual(inner2.y + inner2.height + 0.5);
});

test('点検2: 丸の上でも、右クリックや長押しのメニューを出さない', async ({ page }) => {
  await openCal(page);
  await oneDay(page);
  await scrollTo(page, 18);
  await drag(page, block(page, 'plan', '飲み会'), 0, 0);
  const prevented = await grid(page).locator('[data-hdl]').evaluate(el => {
    const e = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    el.dispatchEvent(e);
    return e.defaultPrevented;
  });
  expect(prevented).toBe(true);
});
